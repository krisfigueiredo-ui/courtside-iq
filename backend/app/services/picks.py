"""Model picks: what the model would bet, graded honestly.

A pick is the model's official pre-game forecast (the side it favours) with its expected value at
the posted price. The model's own EV is not trusted on its own: each pick is tiered by how past
forecasts of the same league, market group and EV size actually did.

  bet   EV >= 2% and comparable past picks (n >= 50) made money
  lean  EV > 0 but too few comparable past picks to judge (n < 50)
  pass  EV <= 0, or comparable past picks (n >= 50) lost money

Two kinds of pick are always a pass: prices outside -150 to +150 (the page is for near-even bets),
and markets where the fitted weight on the model is under 10%, because the side is then the market
line plus simulation noise.

The tier is stamped on a forecast when it is frozen (before tip-off) and never changed, so the
live record by tier is a forward test. Backtest forecasts (mode "backtest") are evidence only.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from ..ml import metrics as M
from . import market as market_data
from . import projections
from .odds_math import expected_value, implied_prob, profit_units
from .performance import official_predictions

BUCKETS = [-10.0, 0.0, 0.02, 0.05, 0.10, 100.0]
BUCKET_LABELS = ["<0", "0-2%", "2-5%", "5-10%", "10%+"]
MIN_EVIDENCE = 50
BET_EV = 0.02
EVEN_PRICE = 150  # near-even: -150 to +150, i.e. a break-even rate between 40% and 60%
MIN_WEIGHT = 0.10  # below this the model barely moves the market line and simulation noise picks the side
STAKE = {"bet": 1.0, "lean": 0.5, "pass": 0.0}
MARKET_LABEL = {"moneyline": "Moneyline", "spread": "Spread", "total": "Total", "h1_total": "1st-half total", "team_total": "Team total",
                "props": "Player props"}


def group_of(market: str) -> str:
    if market.startswith("prop_"):
        return "props"
    if market.startswith("team_total"):
        return "team_total"
    return market


def bucket_of(ev: float) -> str:
    return BUCKET_LABELS[int(np.searchsorted(BUCKETS, ev, side="right")) - 1]


def _ev_frame(df: pd.DataFrame) -> pd.DataFrame:
    df = df[df["price"].notna()].copy()
    if df.empty:
        return df.assign(ev=[], grp=[], bucket=[])
    df["ev"] = [expected_value(float(p), int(pr), float(pp)) for p, pr, pp in zip(df["predicted_prob"], df["price"], df["p_push"])]
    df["grp"] = df["market"].map(group_of)
    df["bucket"] = df["ev"].map(bucket_of)
    return df


def evidence(db: Session, league: str | None = None) -> dict[tuple, dict]:
    """Graded record of past official forecasts by (league, market group, EV bucket)."""
    df = official_predictions(db, league)
    if df.empty:
        return {}
    df = _ev_frame(df)
    out = {}
    for (lg, grp, b), d in df.groupby(["league", "grp", "bucket"]):
        w, lo = int((d["result"] == "win").sum()), int((d["result"] == "loss").sum())
        units = float(sum(profit_units(r, int(pr)) for r, pr in zip(d["result"], d["price"])))
        ci = M.wilson_interval(w, w + lo)
        out[(lg, grp, b)] = dict(n=len(d), wins=w, losses=lo, pushes=int((d["result"] == "push").sum()), hit=w / max(1, w + lo),
                                 hit_ci=list(ci), units=units, roi=units / len(d) if len(d) else None)
    return out


def near_even(price: int) -> bool:
    return -EVEN_PRICE <= price <= EVEN_PRICE


def weight_in(metrics: dict | None, market: str) -> float | None:
    """Fitted weight on the model against the market line in one version's metrics (None if not blended)."""
    if market.startswith("prop_"):
        return None
    fit = (((metrics or {}).get("market_blend") or {}).get("fit")) or {}
    return fit.get("w_margin" if market in ("moneyline", "spread") else "w_total")


def _weights(db: Session):
    """Lookup of weight_in by (version, league, market), falling back to the league's active game model."""
    by_version, active = {}, {}
    for v in db.scalars(select(m.ModelVersion)):
        by_version[v.version] = v.metrics
        if v.is_active and v.name == "game":
            active[v.league] = v.metrics

    def look(version: str, league: str, market: str) -> float | None:
        w = weight_in(by_version.get(version), market)
        return w if w is not None else weight_in(active.get(league), market)

    return look


def tier_of(league: str, market: str, ev: float, table: dict, price: int | None = None, weight: float | None = None) -> tuple[str, dict | None, str]:
    grp = group_of(market)
    ev_b = table.get((league, grp, bucket_of(ev)))
    if price is not None and not near_even(price):
        return "pass", ev_b, f"price is outside -{EVEN_PRICE} to +{EVEN_PRICE}"
    if weight is not None and weight < MIN_WEIGHT:
        return "pass", ev_b, "the model adds nothing to the betting line in this market"
    if ev <= 0:
        return "pass", ev_b, "no positive expected value at this price"
    if ev_b is None or ev_b["n"] < MIN_EVIDENCE:
        return "lean", ev_b, f"positive EV, fewer than {MIN_EVIDENCE} comparable past picks"
    if (ev_b["roi"] or 0) <= 0:
        return "pass", ev_b, "comparable past picks lost money"
    if ev < BET_EV:
        return "lean", ev_b, "comparable past picks made money, but the edge is under 2%"
    return "bet", ev_b, "positive EV and comparable past picks made money"


def next_worse_price(price: int) -> int:
    """The next American price down for the bettor: -110 -> -111, +101 -> +100 -> -101."""
    return -101 if price == 100 else price - 1


def worst_price(league: str, market: str, prob: float, p_push: float, price: int, tier: str, table: dict, weight: float | None = None,
                max_steps: int = 300) -> int | None:
    """The worst price at which this pick would still get the same call (None for a pass).

    Every price on the way down is judged by the full tier rule, so the limit also stops where the
    smaller edge falls into a range whose past picks lost money.
    """
    if tier == "pass":
        return None
    limit = price
    for _ in range(max_steps):
        nxt = next_worse_price(limit)
        if tier_of(league, market, expected_value(prob, nxt, p_push), table, nxt, weight)[0] != tier:
            break
        limit = nxt
    return limit


def stamp_tiers(db: Session, table: dict | None = None) -> int:
    """Stamp the tier on live forecasts that do not have one yet (at freeze time, never later)."""
    rows = db.scalars(select(m.Prediction).where(m.Prediction.result == "pending")).all()
    todo = [p for p in rows if (p.details or {}).get("mode") == "live" and "tier" not in (p.details or {}) and p.price_american is not None]
    if not todo:
        return 0
    table = table if table is not None else evidence(db)
    weights = _weights(db)
    for p in todo:
        ev = expected_value(p.predicted_prob, p.price_american, float((p.details or {}).get("p_push") or 0.0))
        weight = weights(p.model_version.version if p.model_version else "", p.league, p.market)
        tier, ev_b, why = tier_of(p.league, p.market, ev, table, p.price_american, weight)
        p.details = {**(p.details or {}), "tier": tier, "ev": round(ev, 4), "tier_reason": why,
                     "evidence": {k: ev_b[k] for k in ("n", "wins", "losses", "roi")} if ev_b else None}
    db.commit()
    return len(todo)


def _pick_text(r, team_names: dict) -> str:
    mk, sel, line = r["market"], r["selection"], r["line"]
    if mk == "moneyline":
        return f"{r['home'] if sel == 'home' else r['away']} to win"
    if mk == "spread":
        return f"{r['home'] if sel == 'home' else r['away']} {'+' if line > 0 else ''}{line:g}" if line != 0 else f"{r['home'] if sel == 'home' else r['away']} PK"
    stat = {"prop_pts": "points", "prop_reb": "rebounds", "prop_ast": "assists", "prop_fg3m": "threes", "prop_pra": "pts+reb+ast"}.get(mk)
    if stat:
        return f"{r['player']} {sel} {line:g} {stat}"
    what = {"total": "", "h1_total": " 1st half", "team_total_home": f" {r['home']} team total", "team_total_away": f" {r['away']} team total"}.get(mk, "")
    return f"{sel.capitalize()} {line:g}{what}"


def _prices(db: Session, game_id: int) -> dict:
    """Latest posted (line, price) for both sides of each market in a game, keyed (market, selection, player)."""
    c = market_data.consensus(db, game_id) or {}
    out = {}
    for sel in ("home", "away"):
        line = c.get("spread_home")
        out[("moneyline", sel, None)] = (None, c.get(f"ml_{sel}"))
        out[("spread", sel, None)] = (None if line is None else line if sel == "home" else -line, c.get(f"spread_price_{sel}"))
    for sel in ("over", "under"):
        out[("total", sel, None)] = (c.get("total"), c.get(f"total_price_{sel}"))
    for (pid, stat), p in market_data.prop_lines(db, game_id).items():
        for sel in ("over", "under"):
            out[(f"prop_{stat}", sel, pid)] = (p["line"], p[f"{sel}_price"])
    return out


def _projection(r: dict, prices: dict | None = None) -> dict | None:
    """The projection's side of the line, with its posted price when that exact line is still up."""
    value = projections.value_of(r["market"], r["predicted_value"], r["model_only_mean"])
    s = projections.side(r["market"], r["selection"], r["line"], value)
    if s is None:
        return None
    line, price = (prices or {}).get((r["market"], s["selection"], None if pd.isna(r["player_id"]) else int(r["player_id"])), (None, None))
    return dict(value=round(value, 2), **s, pick=_pick_text({**r, **s}, {}), price=int(price) if price is not None and line == s["line"] else None)


def board(db: Session, league: str | None = None, hours: int = 36) -> dict:
    """Current picks for games tipping off within `hours`: the latest pre-game forecast per market."""
    now = datetime.now(timezone.utc)
    df = official_predictions(db, league, include_pending=True)
    out = dict(generated_at=now.isoformat(), rows=[], rules=dict(min_evidence=MIN_EVIDENCE, bet_ev=BET_EV, stake=STAKE))
    if df.empty:
        return out
    df = df[(df["result"] == "pending") & (df["start_time"] > now - timedelta(hours=3)) & (df["start_time"] <= now + timedelta(hours=hours))]
    df = _ev_frame(df)
    if df.empty:
        return out
    table = evidence(db, league)
    games = {g.id: g for g in db.scalars(select(m.Game).where(m.Game.id.in_([int(x) for x in df["game_id"].unique()])))}
    from ..api.common import game_out

    weights = _weights(db)
    prices = {gid: _prices(db, gid) for gid in games}
    for r in df.sort_values("ev", ascending=False).to_dict("records"):
        g = games.get(int(r["game_id"]))
        if g is None or g.status != "scheduled":
            continue
        stamped = r.get("tier")
        weight = weights(r["model_version"], r["league"], r["market"])
        tier, ev_b, why = tier_of(r["league"], r["market"], r["ev"], table, int(r["price"]), weight)
        if near_even(int(r["price"])) and (weight is None or weight >= MIN_WEIGHT):
            tier = stamped or tier  # the ledger keeps every stamp; the page never shows a barred one as a call
        out["rows"].append(dict(
            id=r["id"], game=game_out(db, g), league=r["league"], market=r["market"], group=group_of(r["market"]), selection=r["selection"],
            pick=_pick_text(r, {}), line=r["line"], price=int(r["price"]), model_prob=float(r["predicted_prob"]),
            breakeven=implied_prob(int(r["price"])), ev=float(r["ev"]), tier=tier, reason=why, stake=STAKE[tier],
            worst_price=worst_price(r["league"], r["market"], float(r["predicted_prob"]), float(r["p_push"]), int(r["price"]), tier, table, weight),
            near_even=near_even(int(r["price"])), projection=_projection(r, prices.get(int(r["game_id"]))), evidence=ev_b, player_id=None if pd.isna(r["player_id"]) else int(r["player_id"]), player=r["player"],
            model_version=r["model_version"], data_as_of=pd.Timestamp(r["data_as_of"]).isoformat(), mode=r["mode"],
        ))
    out["counts"] = {t: sum(1 for x in out["rows"] if x["tier"] == t) for t in ("bet", "lean", "pass")}
    return out


def _margin(r: dict) -> float | None:
    """Final margin from the picked team's side (settlement stores the home team's margin)."""
    if r["market"] not in ("moneyline", "spread") or pd.isna(r["actual_value"]):
        return None
    return float(r["actual_value"]) * (1 if r["selection"] == "home" else -1)


def _side_need(r: dict, selection: str) -> float:
    """Break-even rate for a side. Only the archived side's price is stored, so the other side's is
    estimated from it with a typical two-way total of 104.5%."""
    need = implied_prob(int(r["price"]))
    return need if selection == r["selection"] else 1.045 - need


def _graded_row(r: dict) -> dict:
    return dict(id=r["id"], game_id=int(r["game_id"]), date=pd.Timestamp(r["start_time"]).isoformat(), league=r["league"],
                market=r["market"], group=r["grp"], selection=r["selection"], matchup=f"{r['away']} @ {r['home']}", pick=_pick_text(r, {}),
                price=int(r["price"]), model_prob=float(r["predicted_prob"]), ev=float(r["ev"]), tier=r.get("tier"), result=r["result"],
                actual=None if pd.isna(r["actual_value"]) else float(r["actual_value"]), margin=_margin(r),
                frozen_at=pd.Timestamp(r["data_as_of"]).isoformat())


def live_record(db: Session, league: str | None = None) -> dict:
    """Forward record: official forecasts frozen in real time before tip-off (not backtests).

    `by_kind` splits it by league and market group. In each kind, `bets` counts only forecasts
    stamped "bet", `liked` the passes the model gave a positive edge (its unproven picks), and
    `projection` the side the model's own projection was on, at near-even prices only.
    """
    df = official_predictions(db, league, include_pending=True)
    out = dict(start=None, overall=None, by_tier={}, by_market={}, by_kind=[], daily=[], recent=[], recent_bets=[], recent_projections=[], last_bet=None, pending=0)
    if df.empty:
        return out
    live = df[df["mode"] == "live"]
    if live.empty:
        return out
    out["start"] = pd.Timestamp(live["data_as_of"].min()).isoformat()
    out["pending"] = int((live["result"] == "pending").sum())
    graded = _ev_frame(live[live["result"].isin(["win", "loss", "push"])])
    if graded.empty:
        return out

    def block(d: pd.DataFrame, staked: bool = False) -> dict:
        w, lo, pu = int((d["result"] == "win").sum()), int((d["result"] == "loss").sum()), int((d["result"] == "push").sum())
        stake = d["tier"].map(STAKE).fillna(1.0) if staked else pd.Series(1.0, index=d.index)
        units = float(sum(profit_units(r, int(pr), st) for r, pr, st in zip(d["result"], d["price"], stake)))
        risked = float(stake.sum())
        need = float(np.mean([implied_prob(int(pr)) for pr in d["price"]])) if len(d) else None
        return dict(n=len(d), wins=w, losses=lo, pushes=pu, hit=w / max(1, w + lo), need=need, units=units, roi=units / risked if risked else None)

    proj_rows = []
    for r in graded[graded["price"].map(lambda x: near_even(int(x))) & graded["actual_value"].notna()].to_dict("records"):
        pr = _projection(r)
        if pr:
            proj_rows.append({**_graded_row(r), "pick": pr["pick"], "selection": pr["selection"], "projection": pr["value"], "gap": pr["gap"],
                              "line": pr["line"], "result": projections.grade(r["market"], pr, float(r["actual_value"])),
                              "margin": _margin({**r, "selection": pr["selection"]}), "need": _side_need(r, pr["selection"])})
    proj = pd.DataFrame(proj_rows)

    def sides(d: pd.DataFrame) -> dict | None:
        w, lo = (int((d["result"] == x).sum()) for x in ("win", "loss")) if len(d) else (0, 0)
        return dict(wins=w, losses=lo, hit=w / (w + lo), need=float(d["need"].mean())) if w + lo else None

    week = pd.Timestamp(datetime.now(timezone.utc) - timedelta(days=7))
    for (lg, grp), d in graded.groupby(["league", "grp"]):
        parts = dict(bets=d[d["tier"] == "bet"], liked=d[(d["tier"] == "pass") & (d["ev"] > 0)], last7=d[d["start_time"] >= week])
        out["by_kind"].append(dict(league=lg, group=grp, **block(d), **{k: block(v) if len(v) else None for k, v in parts.items()},
                                   projection=sides(proj[(proj["league"] == lg) & (proj["group"] == grp)]) if len(proj) else None))
    if len(proj):
        out["recent_projections"] = proj.sort_values(["date", "id"], ascending=False).head(150).to_dict("records")
    out["overall"] = block(graded)
    out["by_tier"] = {t: block(d, staked=True) for t, d in graded.groupby(graded["tier"].fillna("untiered"))}
    out["by_market"] = {g: block(d) for g, d in graded.groupby("grp")}
    bets = graded[graded["tier"].isin(["bet", "lean"])].sort_values("start_time")
    daily = []
    cum = 0.0
    for day, d in bets.groupby(bets["start_time"].dt.tz_convert("America/New_York").dt.date):
        b = block(d, staked=True)
        cum += b["units"]
        daily.append(dict(date=str(day), **b, cumulative_units=cum))
    out["daily"] = daily
    order = dict(by=["start_time", "id"], ascending=False)
    out["recent"] = [_graded_row(r) for r in graded.sort_values(**order).head(150).to_dict("records")]
    out["recent_bets"] = [_graded_row(r) for r in bets.sort_values(**order).head(60).to_dict("records")]
    last = graded.loc[graded["tier"] == "bet", "start_time"]
    out["last_bet"] = pd.Timestamp(last.max()).isoformat() if len(last) else None
    return out
