"""Pick tiers, the live ledger round trip and the picks endpoints."""
from datetime import datetime, timedelta, timezone

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app import models as m
from app.db import Base
from app.services import ledger, picks, projections


def test_tier_rules():
    table = {("CBB", "total", "2-5%"): dict(n=166, wins=95, losses=71, roi=0.097),
             ("NBA", "props", "5-10%"): dict(n=2070, wins=1040, losses=1030, roi=-0.061),
             ("NBA", "spread", "2-5%"): dict(n=2, wins=1, losses=1, roi=0.0)}
    assert picks.tier_of("CBB", "total", 0.03, table)[0] == "bet"
    assert picks.tier_of("CBB", "total", -0.01, table)[0] == "pass"
    assert picks.tier_of("NBA", "prop_pts", 0.07, table)[0] == "pass"  # that kind of edge lost money
    assert picks.tier_of("NBA", "spread", 0.03, table)[0] == "lean"  # too little history
    assert picks.tier_of("NBA", "moneyline", 0.05, {})[0] == "lean"
    assert picks.bucket_of(0.0) == "0-2%" and picks.bucket_of(-0.001) == "<0" and picks.bucket_of(0.2) == "10%+"


def test_ledger_round_trip_is_exact_and_idempotent(tmp_path):
    from app.services import seed

    eng = create_engine("sqlite://")
    Base.metadata.create_all(eng)
    db = sessionmaker(bind=eng, expire_on_commit=False)()
    seed.seed_registry(db)
    home, away = db.scalars(select(m.Team).where(m.Team.league == "NBA").limit(2)).all()
    start = datetime(2026, 11, 27, 0, 0, tzinfo=timezone.utc)
    g = m.Game(league="NBA", season="2026-27", start_time=start, home_team_id=home.id, away_team_id=away.id, status="scheduled",
               source="espn", provider_ids={"espn": "401999999"}, is_demo=False, pregame_context={})
    mv = m.ModelVersion(league="NBA", name="game", version="nba-game-test", algorithm="x", data_source="real", is_active=True)
    db.add_all([g, mv])
    db.flush()
    frozen = start - timedelta(hours=3)
    db.add_all([
        m.Prediction(league="NBA", game_id=g.id, model_version_id=mv.id, market="spread", selection="home", line=-4.5, price_american=-110,
                     predicted_prob=0.56, predicted_value=6.1, data_as_of=frozen, created_at=frozen, details={"mode": "live", "p_push": 0.0}),
        m.Prediction(league="NBA", game_id=g.id, model_version_id=mv.id, market="total", selection="under", line=224.5, price_american=-110,
                     predicted_prob=0.51, predicted_value=222.0, data_as_of=frozen, created_at=frozen, details={"mode": "backtest", "p_push": 0.0}),
    ])
    db.commit()
    assert picks.stamp_tiers(db) == 1  # only the live forecast is tiered
    path = tmp_path / "ledger.jsonl.gz"
    out = ledger.export(db, path)
    assert out == dict(rows=1, added=1, graded=0)  # backtests never enter the ledger
    before = [(p.market, p.selection, p.line, p.price_american, p.predicted_prob, p.details["tier"]) for p in db.scalars(select(m.Prediction)) if p.details["mode"] == "live"]
    for p in db.scalars(select(m.Prediction)).all():
        db.delete(p)
    db.commit()
    assert ledger.import_(db, path)["restored"] == 1
    after = [(p.market, p.selection, p.line, p.price_american, p.predicted_prob, p.details["tier"]) for p in db.scalars(select(m.Prediction))]
    assert after == before
    assert ledger.import_(db, path)["restored"] == 0
    # grading reaches the ledger once; frozen fields never change
    p = db.scalars(select(m.Prediction)).one()
    p.result, p.actual_value = "win", 8.0
    db.commit()
    assert ledger.export(db, path)["graded"] == 1
    row = ledger.read(path)[0]
    assert row["result"] == "win" and row["line"] == -4.5 and row["details"]["tier"] in ("bet", "lean", "pass")


def test_worst_price_is_the_last_price_that_keeps_the_same_call():
    table = {("CBB", "total", "2-5%"): dict(n=272, wins=155, losses=117, roi=0.094)}
    # 55.36% at -113 is a bet; it stays one through -118 (EV 2.3%) and stops at -119 (EV 1.9%)
    assert picks.tier_of("CBB", "total", picks.expected_value(0.5536, -118), table)[0] == "bet"
    assert picks.tier_of("CBB", "total", picks.expected_value(0.5536, -119), table)[0] != "bet"
    assert picks.worst_price("CBB", "total", 0.5536, 0.0, -113, "bet", table) == -118


def test_worst_price_stops_where_a_smaller_edge_has_lost_money():
    table = {("CBB", "total", "5-10%"): dict(n=117, wins=66, losses=51, roi=0.081),
             ("CBB", "total", "2-5%"): dict(n=272, wins=130, losses=142, roi=-0.06)}
    limit = picks.worst_price("CBB", "total", 0.56, 0.0, -111, "bet", table)
    assert picks.expected_value(0.56, limit) >= 0.05 > picks.expected_value(0.56, picks.next_worse_price(limit))


def test_worst_price_crosses_even_money_and_never_beats_the_posted_price():
    assert [picks.next_worse_price(p) for p in (104, 101, 100, -101, -110)] == [103, 100, -101, -102, -111]
    table = {("CBB", "total", "2-5%"): dict(n=272, wins=155, losses=117, roi=0.094)}
    assert picks.worst_price("CBB", "total", 0.521, 0.0, 101, "bet", table) == -104
    # the stamped call no longer holds at the posted price: there is no room below it
    assert picks.worst_price("CBB", "total", 0.521, 0.0, -110, "bet", table) == -110
    assert picks.worst_price("NBA", "prop_pts", 0.58, 0.0, -113, "pass", table) is None


def test_lopsided_prices_and_chance_sides_are_never_calls():
    table = {("CBB", "moneyline", "2-5%"): dict(n=272, wins=155, losses=117, roi=0.094)}
    assert [picks.near_even(p) for p in (-150, -110, 100, 150)] == [True] * 4
    assert [picks.near_even(p) for p in (-4000, -151, 151)] == [False] * 3
    assert picks.tier_of("CBB", "moneyline", 0.03, table, price=-150)[0] == "bet"
    assert picks.tier_of("CBB", "moneyline", 0.03, table, price=-4000)[0] == "pass"
    # a fitted weight of zero means the side is the market line plus simulation noise
    assert picks.tier_of("CBB", "moneyline", 0.03, table, price=-110, weight=0.0)[0] == "pass"
    assert picks.tier_of("NBA", "spread", 0.01, {}, price=-105, weight=0.0)[0] == "pass"
    assert picks.tier_of("NBA", "spread", 0.01, {}, price=-105, weight=0.05)[0] == "pass"
    assert picks.tier_of("NBA", "spread", 0.01, {}, price=-105, weight=0.175)[0] == "lean"
    assert picks.tier_of("NBA", "spread", 0.01, {}, price=-105, weight=None)[0] == "lean"
    # the price limit never goes past the near-even range
    assert picks.worst_price("CBB", "moneyline", 0.62, 0.0, -148, "bet", {("CBB", "moneyline", "2-5%"): table[("CBB", "moneyline", "2-5%")]}) == -150


def test_model_weight_comes_from_the_version_that_made_the_forecast():
    metrics = dict(market_blend=dict(fit=dict(w_margin=0.0, w_total=0.175)))
    assert picks.weight_in(metrics, "spread") == 0.0 and picks.weight_in(metrics, "moneyline") == 0.0
    assert picks.weight_in(metrics, "total") == 0.175
    assert picks.weight_in(metrics, "prop_pts") is None and picks.weight_in({}, "spread") is None


def test_projection_side_is_read_from_the_projection_not_the_archived_pick():
    side = projections.side
    # Miami favoured by 10.5, projected to win by 3.9: the projection is on the visitors
    assert side("spread", "home", -10.5, 3.9) == dict(selection="away", line=10.5, gap=6.6)
    assert side("spread", "away", 10.5, 3.9) == dict(selection="away", line=10.5, gap=6.6)
    assert side("spread", "home", -3.5, 6.0) == dict(selection="home", line=-3.5, gap=2.5)
    assert side("total", "over", 227.5, 224.4) == dict(selection="under", line=227.5, gap=3.1)
    assert side("prop_pts", "under", 20.5, 23.4) == dict(selection="over", line=20.5, gap=2.9)
    assert side("moneyline", "home", None, -2.0) == dict(selection="away", line=None, gap=2.0)
    assert side("total", "over", 220.5, 220.5) is None and side("total", "over", 220.5, None) is None


def test_projection_side_is_graded_on_the_final():
    grade = projections.grade
    assert grade("spread", dict(selection="away", line=10.5, gap=1), 9.0) == "win"
    assert grade("spread", dict(selection="home", line=-10.5, gap=1), 9.0) == "loss"
    assert grade("spread", dict(selection="home", line=-9.0, gap=1), 9.0) == "push"
    assert grade("total", dict(selection="under", line=227.5, gap=1), 221.0) == "win"
    assert grade("prop_reb", dict(selection="over", line=4.5, gap=1), 4.0) == "loss"
    assert grade("moneyline", dict(selection="away", line=None, gap=1), -3.0) == "win"


def test_live_record_separates_bets_from_passes_by_league_and_market():
    from app.services import seed

    eng = create_engine("sqlite://")
    Base.metadata.create_all(eng)
    db = sessionmaker(bind=eng, expire_on_commit=False)()
    seed.seed_registry(db)
    now = datetime.now(timezone.utc)
    seq = [  # league, market, selection, days ago, price, prob, tier, result, home margin or total
        ("CBB", "total", "over", 2, -110, 0.56, "bet", "win", 160.0),
        ("CBB", "total", "over", 20, -110, 0.56, "bet", "loss", 130.0),
        ("NBA", "moneyline", "away", 1, -110, 0.58, "pass", "win", -22.0),
        ("NBA", "moneyline", "home", 12, -110, 0.58, "pass", "loss", -4.0),
        ("NBA", "moneyline", "home", 13, -200, 0.60, "pass", "win", 9.0),  # negative EV: not a pick the model liked
    ]
    mvs = {}
    for lg in ("NBA", "CBB"):
        mvs[lg] = m.ModelVersion(league=lg, name="game", version=f"{lg}-t", algorithm="x", data_source="real", is_active=True)
        db.add(mvs[lg])
    db.flush()
    for i, (lg, mk, sel, ago, price, prob, tier, result, actual) in enumerate(seq):
        home, away = db.scalars(select(m.Team).where(m.Team.league == lg).limit(2)).all()
        st = now - timedelta(days=ago)
        g = m.Game(league=lg, season="2026-27", start_time=st, home_team_id=home.id, away_team_id=away.id, status="final",
                   source="espn", provider_ids={"espn": str(i)}, is_demo=False, pregame_context={})
        db.add(g)
        db.flush()
        db.add(m.Prediction(league=lg, game_id=g.id, model_version_id=mvs[lg].id, market=mk, selection=sel, line=None if mk == "moneyline" else 145.5,
                            price_american=price, predicted_prob=prob, predicted_value=1.0, data_as_of=st - timedelta(hours=3),
                            created_at=st - timedelta(hours=3), result=result, actual_value=actual, details={"mode": "live", "p_push": 0.0, "tier": tier}))
    db.commit()
    rec = picks.live_record(db)
    kinds = {(k["league"], k["group"]): k for k in rec["by_kind"]}
    cbb, nba = kinds[("CBB", "total")], kinds[("NBA", "moneyline")]
    assert (cbb["bets"]["wins"], cbb["bets"]["losses"]) == (1, 1) and cbb["liked"] is None
    assert nba["bets"] is None  # a pass never counts as a bet
    assert (nba["wins"], nba["losses"]) == (2, 1)
    assert (nba["liked"]["wins"], nba["liked"]["losses"]) == (1, 1)
    assert abs(nba["liked"]["need"] - 110 / 210) < 1e-9
    assert (nba["last7"]["wins"], nba["last7"]["losses"]) == (1, 0)
    assert [r["tier"] for r in rec["recent_bets"]] == ["bet", "bet"] and rec["recent_bets"][0]["result"] == "win"
    assert rec["last_bet"] == rec["recent_bets"][0]["date"]
    pr = {(k["league"], k["group"]): k["projection"] for k in rec["by_kind"]}
    assert (pr[("CBB", "total")]["wins"], pr[("CBB", "total")]["losses"]) == (1, 1)  # projected 1.0: under 145.5 twice
    assert {r["pick"].split()[0] for r in rec["recent_projections"] if r["group"] == "total"} == {"Under"}
    ml = next(r for r in rec["recent"] if r["market"] == "moneyline" and r["selection"] == "away")
    assert ml["margin"] == 22.0  # from the picked team's side, not the home team's
    assert picks.live_record(db, "NBA")["recent_bets"] == [] and picks.live_record(db, "NBA")["last_bet"] is None


def test_picks_endpoints(client, trained):
    b = client.get("/api/picks/board?hours=72")
    assert b.status_code == 200 and {"rows", "rules"} <= set(b.json())
    for r in b.json()["rows"][:10]:
        assert r["tier"] in ("bet", "lean", "pass") and 0 < r["breakeven"] < 1 and r["stake"] in (0.0, 0.5, 1.0)
        assert (r["worst_price"] is None) == (r["tier"] == "pass")
        assert r["tier"] == "pass" or r["near_even"]
        if r["projection"]:
            assert r["projection"]["gap"] > 0 and r["projection"]["pick"]
    rec = client.get("/api/picks/record")
    assert rec.status_code == 200 and {"by_tier", "by_kind", "recent_bets", "recent_projections", "last_bet"} <= set(rec.json())
