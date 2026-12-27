"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { C, EChart, baseAxis, tooltip } from "@/components/charts/EChart";
import { TeamCrest } from "@/components/identity/identity";
import { Badge, Empty, ErrorState, Panel, ResultBadge, Segmented, Skeleton } from "@/components/ui/primitives";
import { BASE_PATH, REPO_URL, STATIC, useApi } from "@/lib/api";
import { fetchLines } from "@/lib/espn-live";
import { ago, american, cn, dateShort, dayName, num, pct, signed, timeShort } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import { checkLine, isNearEven, isOpen, timeLeft, type LineCheck } from "@/lib/signals";
import { usePrefs } from "@/lib/store";
import type { Game } from "@/lib/types";

/** The side of the line the model's own projection is on, before it is blended with the market. */
interface Projection {
  value: number;
  selection: string;
  line: number | null;
  gap: number;
  pick: string;
  price: number | null;
}
export interface PickRow {
  id: string;
  game: Game;
  league: string;
  market: string;
  group: string;
  selection: string;
  pick: string;
  line: number | null;
  price: number;
  /** Priced between -150 and +150. */
  near_even: boolean;
  projection: Projection | null;
  /** Worst price that still earns the same call; null for a pass. */
  worst_price: number | null;
  model_prob: number;
  breakeven: number;
  ev: number;
  tier: "bet" | "lean" | "pass";
  reason: string;
  stake: number;
  evidence: { n: number; wins: number; losses: number; hit: number; roi: number | null; hit_ci: [number, number] } | null;
  player: string | null;
  model_version: string;
  data_as_of: string;
}
interface Block {
  n: number;
  wins: number;
  losses: number;
  hit: number;
  need: number | null;
  units: number;
}
interface Kind extends Block {
  league: string;
  group: string;
  bets: Block | null;
  liked: Block | null;
  projection: { wins: number; losses: number; hit: number; need: number } | null;
}
interface GradedRow {
  id: string;
  game_id: number;
  date: string;
  league: string;
  market: string;
  matchup: string;
  pick: string;
  price: number;
  tier: string | null;
  result: string;
  actual: number | null;
  margin: number | null;
}
interface ProjectionRow extends GradedRow {
  projection: number;
}
interface LiveRecordData {
  start: string | null;
  by_tier: Record<string, Block>;
  by_kind: Kind[];
  daily: { date: string; units: number; cumulative_units: number }[];
  recent_projections: ProjectionRow[];
  recent_bets: GradedRow[];
  last_bet: string | null;
  pending: number;
}

export function TierTag({ tier }: { tier: string }) {
  if (tier === "bet") return <Badge className="bg-accent text-accent-fg uppercase tracking-wide">Bet</Badge>;
  if (tier === "lean") return <Badge tone="volt" className="uppercase tracking-wide">Lean</Badge>;
  return <Badge className="uppercase tracking-wide">No bet</Badge>;
}

const units = (u: number) => `${signed(u, 1)} units`;
const LEAGUE_LABEL: Record<string, string> = { NBA: "NBA", CBB: "College" };
const KIND_LABEL: Record<string, string> = { moneyline: "winners", spread: "spreads", total: "totals", props: "player props", h1_total: "first-half totals", team_total: "team totals" };
const kindLabel = (league: string, group: string) => `${LEAGUE_LABEL[league] ?? league} ${KIND_LABEL[group] ?? group}`;

/** Current DraftKings line for each open call, refreshed every minute straight from ESPN. */
function useLineChecks(rows: PickRow[]): Map<string, LineCheck> | null {
  const ids = rows.map((r) => r.id).join(",");
  const q = useQuery({
    queryKey: ["lines", ids],
    queryFn: () => fetchLines(rows.map((r) => r.game)),
    enabled: rows.length > 0,
    refetchInterval: 60_000,
  });
  return useMemo(() => (q.data ? new Map(rows.map((r) => [r.id, checkLine(r, q.data[r.game.espn_id ?? ""])])) : null), [q.data, rows]);
}

const Section = ({ title, children, right }: { title: string; children?: React.ReactNode; right?: React.ReactNode }) => (
  <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 px-4 pb-3 pt-4 sm:px-5">
    <div className="min-w-0">
      <h2 className="text-[17px] font-semibold leading-6 text-fg">{title}</h2>
      {children && <p className="mt-0.5 max-w-2xl text-[13.5px] leading-5 text-muted">{children}</p>}
    </div>
    {right}
  </header>
);

/** One call: when it closes, what to take, the worst price to accept and what the line is now. */
export function SignalRow({ r, check, now }: { r: PickRow; check?: LineCheck; now: number }) {
  const moved = check?.state === "moved";
  const at = (c: LineCheck) => `${c.line != null && c.line !== r.line ? `${r.market === "spread" && c.line > 0 ? "+" : ""}${c.line} at ` : ""}${american(c.price)}`;
  return (
    <li className="grid gap-x-5 gap-y-2 border-t border-hair px-4 py-4 sm:grid-cols-[176px_minmax(0,1fr)_auto] sm:items-center sm:px-5">
      <div className="flex items-center gap-3 sm:block">
        <div className={cn("text-[15px] font-semibold leading-5", moved ? "text-muted" : r.tier === "bet" ? "text-accent" : "text-fg")}>
          {moved ? "Skip this one" : `${r.tier === "bet" ? "Bet" : "Lean"} before ${timeShort(r.game.start_time)}`}
        </div>
        <div className="text-[13px] leading-5 text-muted">
          {dayName(r.game.start_time, now)} · {timeLeft(r.game.start_time, now)}
        </div>
      </div>
      <Link href={`/games/${r.game.id}`} className="group min-w-0">
        <span className={cn("block text-[17px] font-semibold leading-6 group-hover:underline", moved ? "text-muted line-through" : "text-fg")}>{r.pick}</span>
        <span className="block text-[13px] leading-5 text-muted">
          {r.game.away.name} at {r.game.home.name}. Model {pct(r.model_prob, 0)}, needs {pct(r.breakeven, 0)}.
        </span>
      </Link>
      <div className="sm:text-right">
        <span className={cn("text-[17px] font-semibold leading-6", moved ? "text-muted" : "text-fg")}>{american(r.price)}</span>
        <span className="block text-[13px] leading-5 text-fg-2">{r.worst_price === r.price ? "Skip at any worse price" : `Skip if worse than ${american(r.worst_price)}`}</span>
        <span className={cn("block text-[13px] leading-5", moved ? "text-neg" : check?.state === "good" ? "text-pos" : "text-muted")}>
          {!check ? "Checking the current line" : check.state === "unknown" ? "Live line unavailable, check the price" : `Now ${at(check)}, ${moved ? "too far" : "still good"}`}
        </span>
      </div>
    </li>
  );
}

function Signals({ rows, rec, now, generatedAt }: { rows: PickRow[]; rec?: LiveRecordData; now: number; generatedAt?: string }) {
  const calls = useMemo(() => rows.filter((r) => r.tier !== "pass").sort((a, b) => Date.parse(a.game.start_time) - Date.parse(b.game.start_time) || b.ev - a.ev), [rows]);
  const checks = useLineChecks(calls);
  const bets = calls.filter((r) => r.tier === "bet");
  const leans = calls.filter((r) => r.tier === "lean");
  const open = bets.filter((r) => checks?.get(r.id)?.state !== "moved");
  const why = useMemo(() => reasons(rows, rec), [rows, rec]);
  const checked = `${rows.length.toLocaleString()} upcoming lines checked${generatedAt ? ` ${ago(generatedAt)}` : ""}.`;
  return (
    <Panel aria-label="Bet signals">
      <div className="px-4 pb-4 pt-5 sm:px-5">
        <h2 className="text-[22px] font-semibold leading-7 tracking-[-0.01em] text-fg">{open.length ? `${open.length} ${open.length === 1 ? "bet" : "bets"} open` : "No bets right now"}</h2>
        <p className="mt-1 text-[13.5px] leading-5 text-muted">
          {open.length ? `${open.length > 1 ? "The first closes" : "It closes"} ${dayName(open[0].game.start_time, now).replace(/^T/, "t")} at ${timeShort(open[0].game.start_time)}. ` : ""}
          {checked}
          {!open.length && rec?.last_bet ? ` The last bet was ${dateShort(rec.last_bet)}.` : ""}
        </p>
      </div>
      {!!bets.length && <ul>{bets.map((r) => <SignalRow key={r.id} r={r} check={checks?.get(r.id)} now={now} />)}</ul>}
      {!!leans.length && (
        <>
          <p className="border-t border-hair px-4 pb-3 pt-4 text-[13.5px] text-muted sm:px-5">
            <span className="font-semibold text-fg">Leans.</span> The model sees an edge, but there are too few past picks like these to trust it.{rec?.by_tier?.lean ? ` Leans are ${wl(rec.by_tier.lean)} so far, ${units(rec.by_tier.lean.units)}.` : ""}
          </p>
          <ul>{leans.map((r) => <SignalRow key={r.id} r={r} check={checks?.get(r.id)} now={now} />)}</ul>
        </>
      )}
      {!bets.length && !!why.length && (
        <dl>
          {why.map((w) => (
            <div key={w.title} className="grid grid-cols-[56px_minmax(0,1fr)] items-baseline gap-x-3 border-t border-hair px-4 py-3.5 sm:px-5">
              <dt className="text-[19px] font-semibold text-fg">{w.n.toLocaleString()}</dt>
              <dd>
                <span className="block text-[15px] font-medium leading-6 text-fg">{w.title}</span>
                <span className="block text-[13.5px] leading-5 text-muted">{w.text}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
}

/** Why nothing qualifies, in the order most lines were ruled out. */
function reasons(rows: PickRow[], rec?: LiveRecordData): { n: number; title: string; text: string }[] {
  const passes = rows.filter((r) => r.tier === "pass");
  const lost = passes.filter((r) => /lost money/.test(r.reason));
  const liked = (rec?.by_kind ?? []).filter((k) => k.liked && lost.some((r) => r.league === k.league && r.group === k.group)).sort((a, b) => b.liked!.n - a.liked!.n)[0];
  return [
    {
      n: lost.length,
      title: "The model likes them, but its record says no",
      text: liked ? `Mostly ${kindLabel(liked.league, liked.group)}. Picks like these won ${pct(liked.liked!.hit, 1)} and needed ${pct(liked.liked!.need, 1)}.` : "Past picks of the same kind lost money.",
    },
    { n: passes.filter((r) => /adds nothing/.test(r.reason)).length, title: "The model has nothing to add to the line", text: "In these markets its own numbers have not improved on DraftKings, so its side is a guess." },
    { n: passes.filter((r) => /no positive/.test(r.reason)).length, title: "The price is too high", text: "The model gives them no edge at the DraftKings price." },
    { n: passes.filter((r) => /price is outside/.test(r.reason)).length, title: "Too lopsided", text: "Anything beyond −150 or +150 is left out. Only close to even bets count here." },
  ]
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n);
}

const byMargin = (g: Game, homeMargin: number) => (Math.abs(homeMargin) < 0.05 ? "Even" : `${homeMargin > 0 ? g.home.abbr : g.away.abbr} by ${Math.abs(homeMargin).toFixed(1)}`);
const join = (...x: (string | null | undefined | false)[]) => x.filter(Boolean).join(" · ");

function GameCell({ label, main, sub, strong }: { label: string; main?: string; sub?: string; strong?: boolean }) {
  return (
    <div className="min-w-0 self-start lg:self-center">
      <div className="text-xs text-muted lg:hidden">{label}</div>
      <div className={cn("truncate text-[13.5px] leading-5", !main ? "text-muted" : strong ? "font-semibold text-accent" : "text-fg")}>{main ?? "No line"}</div>
      {sub && <div className="text-xs text-muted">{sub}</div>}
    </div>
  );
}

function GameRow({ rows, now }: { rows: PickRow[]; now: number }) {
  const [open, setOpen] = useState(false);
  const g = rows[0].game;
  const props = useMemo(() => propSides(rows), [rows]);
  const best = rows.some((r) => r.tier === "bet") ? "bet" : rows.some((r) => r.tier === "lean") ? "lean" : "pass";
  const of = (group: string) => rows.find((r) => r.group === group);
  const ml = of("moneyline");
  const spread = of("spread");
  const total = of("total");
  // A call shows the side to take; everything else shows where the model's own number sits.
  const shown = (r?: PickRow) => (r && r.tier !== "pass" ? { pick: r.pick, price: r.price } : r?.projection);
  const [w, sp, t] = [shown(ml), shown(spread), shown(total)];
  const price = (x?: { price: number | null } | null) => (isNearEven(x?.price) ? american(x.price) : null); // it can drift out of range after the pick
  return (
    <li className="border-t border-hair">
      <div className={cn("grid grid-cols-3 items-center gap-x-4 gap-y-2.5 px-4 py-3 sm:px-5", GAME_GRID)}>
        <div>
          <div className="text-[13.5px] font-medium leading-5 text-fg">{timeShort(g.start_time)}</div>
          <div className="text-xs text-muted">{timeLeft(g.start_time, now)}</div>
        </div>
        <Link href={`/games/${g.id}`} className="col-span-2 flex min-w-0 items-center gap-2 text-[15px] font-semibold text-fg hover:underline lg:col-auto">
          <TeamCrest team={g.away} size={20} />
          {g.away.abbr}
          <span className="font-normal text-muted">at</span>
          <TeamCrest team={g.home} size={20} />
          {g.home.abbr}
        </Link>
        <GameCell label="Spread" main={sp?.pick} sub={join(spread?.projection && byMargin(g, spread.projection.value), price(sp))} strong={spread?.tier === "bet"} />
        <GameCell label="Total" main={t?.pick} sub={join(total?.projection && num(total.projection.value, 1), price(t))} strong={total?.tier === "bet"} />
        <GameCell label="Winner" main={ml && !ml.near_even ? "Not close" : w?.pick.replace(/ to win$/, "")} sub={(ml?.near_even && price(w)) || undefined} strong={ml?.tier === "bet"} />
        <div className="col-span-3 flex items-center justify-between gap-3 lg:col-auto lg:justify-end">
          <TierTag tier={best} />
          {!!props.length && (
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className="-my-1 inline-flex items-center gap-1 rounded py-1 text-[13px] font-medium text-fg-2 hover:text-fg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
            >
              {props.length} {props.length === 1 ? "prop" : "props"}
              <ChevronDown aria-hidden className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
            </button>
          )}
        </div>
      </div>
      {open && (
        <div className="bg-raised">
          <PropTable rows={props} />
        </div>
      )}
    </li>
  );
}
const GAME_GRID = "lg:grid-cols-[112px_minmax(0,1fr)_132px_120px_96px_148px]";

const sideRecord = (rec: LiveRecordData | undefined, league: string, group: string) => rec?.by_kind?.find((k) => k.league === league && k.group === group)?.projection ?? null;

/** Where the model's own numbers sit against every upcoming line, with their record up front. */
function GamePicks({ league, rows, rec, now }: { league: "NBA" | "CBB"; rows: PickRow[]; rec?: LiveRecordData; now: number }) {
  const [all, setAll] = useState(false);
  const games = useMemo(() => {
    const m = new Map<number, PickRow[]>();
    for (const r of rows) if (r.league === league) m.set(r.game.id, [...(m.get(r.game.id) ?? []), r]);
    return [...m.values()].sort((a, b) => Date.parse(a[0].game.start_time) - Date.parse(b[0].game.start_time));
  }, [rows, league]);
  const parts = (["spread", "total", "moneyline"] as const).flatMap((group) => {
    const r = sideRecord(rec, league, group);
    return r ? [`${r.wins}–${r.losses} on ${group === "moneyline" ? "close winners" : KIND_LABEL[group]}`] : [];
  });
  const lines = games.flat().filter((r) => r.group === "spread" || r.group === "total");
  const barred = lines.length > 0 && lines.every((r) => /adds nothing/.test(r.reason));
  return (
    <Panel aria-label={`${LEAGUE_LABEL[league]} picks`}>
      <Section title={`${LEAGUE_LABEL[league]} spreads, totals and close winners`}>
        The side of the line the model&apos;s own projection is on, with the projection and the price underneath.
        {parts.length ? ` So far that side is ${parts.join(", ")}. Spreads and totals need about 52.4% to break even.` : ""}
        {barred ? ` The model's ${LEAGUE_LABEL[league]} numbers have not beaten the DraftKings line, so none of these is a bet.` : " Follow the Bet tag, not the projection alone."}
      </Section>
      {games.length ? (
        <>
          <div aria-hidden className={cn("hidden gap-x-4 border-t border-hair px-5 py-2 text-xs text-muted lg:grid", GAME_GRID)}>
            <span>Tip-off</span>
            <span>Game</span>
            <span>Spread</span>
            <span>Total</span>
            <span>Winner</span>
            <span />
          </div>
          <ul>
            {(all ? games : games.slice(0, 16)).map((g) => (
              <GameRow key={g[0].game.id} rows={g} now={now} />
            ))}
          </ul>
          {games.length > 16 && <MoreButton open={all} n={games.length} onClick={() => setAll(!all)} />}
        </>
      ) : (
        <Empty title={`No upcoming ${LEAGUE_LABEL[league]} games with lines yet`}>Picks appear once DraftKings posts lines, inside 30 hours of tip-off.</Empty>
      )}
    </Panel>
  );
}

const MoreButton = ({ open, n, onClick }: { open: boolean; n: number; onClick: () => void }) => (
  <button type="button" onClick={onClick} className="w-full border-t border-hair px-4 py-3 text-left text-[13px] font-medium text-fg-2 hover:text-fg sm:px-5">
    {open ? "Show fewer" : `Show all ${n.toLocaleString()}`}
  </button>
);

type PropRow = PickRow & { projection: Projection };
/** Props with a near-even price on the projection's side, widest gap for the size of the line first. */
function propSides(rows: PickRow[]): PropRow[] {
  const size = (r: PropRow) => r.projection.gap / Math.max(1.5, r.line ?? 0);
  return rows.filter((r): r is PropRow => r.group === "props" && isNearEven(r.projection?.price)).sort((a, b) => size(b) - size(a));
}

const PROPS_SHOWN = 12;
function PropTable({ rows, games }: { rows: PropRow[]; games?: boolean }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <table className="w-full text-[13.5px]">
        <thead className="text-xs text-muted">
          <tr className="[&>th]:border-t [&>th]:border-hair [&>th]:px-2 [&>th]:py-2 [&>th]:text-right [&>th]:font-normal">
            <th className="!pl-4 !text-left sm:!pl-5">Prop</th>
            <th>Projection</th>
            <th className="hidden sm:table-cell">Line</th>
            <th className="!pr-4 sm:!pr-5">Price</th>
          </tr>
        </thead>
        <tbody>
          {(all ? rows : rows.slice(0, PROPS_SHOWN)).map((r) => (
            <tr key={r.id} className="[&>td]:border-t [&>td]:border-hair [&>td]:px-2 [&>td]:py-2 [&>td]:text-right">
              <td className="!pl-4 !text-left text-fg sm:!pl-5">
                {r.projection.pick}
                {games && (
                  <span className="block text-xs text-muted">
                    {r.game.away.abbr} at {r.game.home.abbr}, {timeShort(r.game.start_time)}
                  </span>
                )}
              </td>
              <td className="font-medium text-fg">{num(r.projection.value, 1)}</td>
              <td className="hidden text-muted sm:table-cell">{num(r.line, 1)}</td>
              <td className="!pr-4 text-fg-2 sm:!pr-5">{american(r.projection.price)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > PROPS_SHOWN && <MoreButton open={all} n={rows.length} onClick={() => setAll(!all)} />}
    </>
  );
}

const STATS = [
  { value: "all", label: "All" },
  { value: "prop_pts", label: "Points" },
  { value: "prop_reb", label: "Rebounds" },
  { value: "prop_ast", label: "Assists" },
  { value: "prop_fg3m", label: "Threes" },
  { value: "prop_pra", label: "Combined" },
];
function Props({ rows, rec }: { rows: PickRow[]; rec?: LiveRecordData }) {
  const [stat, setStat] = useState("all");
  const sides = useMemo(() => propSides(rows), [rows]);
  const shown = useMemo(() => {
    if (stat !== "all") return sides.filter((r) => r.market === stat);
    const seen = new Set<string | null>(); // one prop per player, so a single player doesn't fill the list
    return sides.filter((r) => !seen.has(r.player) && seen.add(r.player));
  }, [sides, stat]);
  const r = sideRecord(rec, "NBA", "props");
  if (!sides.length) return null;
  return (
    <Panel aria-label="Player props">
      <Section title="Player props against the model's projection" right={<Segmented size="sm" label="Stat" value={stat} onChange={setStat} options={STATS} />}>
        Widest gaps first, near-even prices only.
        {r ? ` The projection's side has won ${pct(r.hit, 1)} of ${(r.wins + r.losses).toLocaleString()} props and needed about ${pct(r.need, 1)}${r.hit < r.need ? ", so a wide gap alone is not a reason to bet" : ""}.` : ""}
      </Section>
      {shown.length ? <PropTable key={stat} rows={shown} games /> : <Empty title="No near-even props for this stat right now" />}
    </Panel>
  );
}

const wl = (b: { wins: number; losses: number } | null) => (b ? `${b.wins.toLocaleString()}–${b.losses.toLocaleString()}` : "–");
const tone = (u: number) => (u>= 0 ? "text-pos" : "text-neg");

function RecordByKind({ rec }: { rec: LiveRecordData }) {
  const [chart, setChart] = useState(false);
  const kinds = [...(rec.by_kind ?? [])].sort((a, b) => (b.bets?.n ?? 0) - (a.bets?.n ?? 0) || b.n - a.n);
  const { bet, lean } = rec.by_tier;
  const line = [bet && `Bets are ${wl(bet)}, ${units(bet.units)}.`, lean && `Leans are ${wl(lean)}, ${units(lean.units)}.`].filter(Boolean).join(" ");
  return (
    <Panel aria-label="Record">
      <Section title={`Record since ${dateShort(rec.start)}`}>{line} Every pick was saved before tip-off. Only prices from −150 to +150 count in the projection columns.</Section>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-[13.5px]">
          <thead className="text-xs text-muted">
            <tr className="[&>th]:border-t [&>th]:border-hair [&>th]:px-3 [&>th]:py-2 [&>th]:text-right [&>th]:font-normal">
              <th className="!pl-4 !text-left sm:!pl-5">Kind of pick</th>
              <th>Called a bet</th>
              <th>Projection&apos;s side</th>
              <th>Won</th>
              <th className="!pr-4 sm:!pr-5">Needed</th>
            </tr>
          </thead>
          <tbody>
            {kinds.map((k) => (
              <tr key={`${k.league}${k.group}`} className="[&>td]:border-t [&>td]:border-hair [&>td]:px-3 [&>td]:py-2.5 [&>td]:text-right">
                <td className="!pl-4 !text-left font-medium text-fg sm:!pl-5">{kindLabel(k.league, k.group)}</td>
                <td>
                  {k.bets ? (
                    <>
                      {wl(k.bets)} <span className={tone(k.bets.units)}>{signed(k.bets.units, 1)}</span>
                    </>
                  ) : (
                    <span className="text-muted">Never</span>
                  )}
                </td>
                <td className="text-fg-2">{wl(k.projection)}</td>
                <td className="text-fg">{pct(k.projection?.hit, 1)}</td>
                <td className="!pr-4 text-muted sm:!pr-5">{pct(k.projection?.need, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-hair px-4 py-3 text-[13px] text-muted sm:px-5">
        {!!rec.daily?.length && (
          <button type="button" aria-expanded={chart} onClick={() => setChart(!chart)} className="font-medium text-fg-2 underline decoration-edge underline-offset-2 hover:text-fg">
            {chart ? "Hide daily results" : "Show daily results"}
          </button>
        )}
        <a className="underline decoration-edge underline-offset-2 hover:text-fg" href={`${REPO_URL}/commits/ledger`} target="_blank" rel="noreferrer">
          Audit trail
        </a>
        {STATIC && (
          <a className="underline decoration-edge underline-offset-2 hover:text-fg" href={`${BASE_PATH}/data/live_predictions.jsonl.gz`} download>
            Download every pick
          </a>
        )}
        <span>{rec.pending.toLocaleString()} waiting on results</span>
      </div>
      {chart && (
        <EChart
          height={200}
          option={{
            grid: { left: 40, right: 16, top: 14, bottom: 24 },
            tooltip: { ...tooltip },
            xAxis: { ...baseAxis, type: "category", data: rec.daily.map((d) => d.date.slice(5)) },
            yAxis: { ...baseAxis, type: "value", name: "units" },
            series: [
              { type: "bar", name: "Day", data: rec.daily.map((d) => ({ value: +d.units.toFixed(2), itemStyle: { color: d.units>= 0 ? C.gain : C.loss } })), barWidth: "40%" },
              { type: "line", name: "Running total", data: rec.daily.map((d) => +d.cumulative_units.toFixed(2)), lineStyle: { color: C.accent, width: 1.75 }, itemStyle: { color: C.accent }, symbolSize: 4 },
            ],
          }}
        />
      )}
    </Panel>
  );
}

const finalText = (r: GradedRow) => (r.margin != null ? (r.margin === 0 ? "Tied" : `${r.margin> 0 ? "Won" : "Lost"} by ${Math.abs(r.margin)}`) : r.actual != null ? `Finished at ${r.actual}` : "–");

function Results({ rec }: { rec: LiveRecordData }) {
  const [show, setShow] = useState<"bets" | "projections">("bets");
  const [all, setAll] = useState(false);
  const rows: (GradedRow & { projection?: number })[] = (show === "bets" ? rec.recent_bets : rec.recent_projections) ?? [];
  return (
    <Panel aria-label="Results">
      <Section
        title="Results"
        right={
          <Segmented
            label="Which results"
            value={show}
            onChange={(v) => {
              setShow(v);
              setAll(false);
            }}
            options={[
              { value: "bets", label: "Bets and leans" },
              { value: "projections", label: "Projections" },
            ]}
          />
        }
     >
        {show === "bets" ? "What the page called a bet or a lean, newest first." : "How the side of the line each projection was on turned out. These are not bets."}
      </Section>
      {rows.length ? (
        <ul>
          {(all ? rows : rows.slice(0, 12)).map((r) => (
            <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-t border-hair px-4 py-2.5 sm:grid-cols-[64px_minmax(0,1fr)_212px_64px_72px] sm:px-5">
              <span className="hidden text-[13px] text-muted sm:block">{dateShort(r.date)}</span>
              <Link href={`/games/${r.game_id}`} className="min-w-0 text-[14px] leading-5 text-fg hover:underline">
                {r.pick} <span className="text-[13px] text-muted">{r.matchup}{r.tier === "lean" ? " · lean" : ""}</span>
              </Link>
              <span className="order-3 text-[13px] text-muted sm:order-none sm:text-right">
                <span className="sm:hidden">{dateShort(r.date)} · </span>
                {finalText(r)}
                {r.projection != null && r.margin == null && `, projected ${num(r.projection, 1)}`}
              </span>
              <span className="hidden text-right text-[13px] text-fg-2 sm:block">{show === "bets" ? american(r.price) : ""}</span>
              <span className="text-right">{show === "bets" ? <ResultBadge result={r.result} /> : <span className="text-[13px] text-muted">{r.result === "win" ? "Right" : r.result === "loss" ? "Wrong" : "Push"}</span>}</span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty title={show === "bets" ? "No graded bets yet" : "No graded picks yet"}>Results appear here after each final.</Empty>
      )}
      {rows.length> 12 && (
        <button type="button" onClick={() => setAll(!all)} className="w-full border-t border-hair px-5 py-3 text-left text-[13px] font-medium text-fg-2 hover:text-fg">
          {all ? "Show fewer" : `Show ${rows.length} latest`}
        </button>
      )}
    </Panel>
  );
}

export function ModelPicksView() {
  const league = usePrefs((s) => s.league);
  const qs = league === "ALL" ? "" : `?league=${league}`;
  const q = useApi<{ rows: PickRow[]; generated_at: string }>(`/api/picks/board${qs}`);
  const record = useApi<LiveRecordData>(`/api/picks/record${qs}`);
  const now = useNow(30_000)?.getTime() ?? Date.now();
  // The site is rebuilt every few hours, so drop games that have tipped off since.
  const rows = useMemo(() => (q.data?.rows ?? []).filter((r) => isOpen(r.game, now)), [q.data, now]);
  const rec = record.data;
  if (q.error) return <ErrorState error={q.error} />;
  if (q.isLoading) return <Skeleton className="h-96" />;
  return (
    <div className="mx-auto max-w-[1080px] space-y-4">
      <Signals rows={rows} rec={rec} now={now} generatedAt={q.data?.generated_at} />
      <GamePicks league={league === "CBB" ? "CBB" : "NBA"} rows={rows} rec={rec} now={now} />
      {league !== "CBB" && <Props rows={rows} rec={rec} />}
      {rec?.start && <RecordByKind rec={rec} />}
      {rec?.start && <Results rec={rec} />}
      <p className="px-1 text-[13px] leading-5 text-muted">
        A bet is priced from −150 to +150, and means the model sees at least 2% expected value and that past picks of the same kind made money over 50 or more games. That is not a guarantee{rec?.by_tier?.bet ? `: bets so far are ${units(rec.by_tier.bet.units)}` : ""}. Never stake money you
        can&apos;t afford to lose. Sports betting is for adults of legal age where it is permitted. If gambling is causing problems, call or text 1-800-GAMBLER.
      </p>
    </div>
  );
}

/** The model's calls for one game, shown under the game header. */
export function GameCalls({ gameId, league }: { gameId: number; league: string }) {
  const q = useApi<{ rows: PickRow[] }>(`/api/picks/board?league=${league}`);
  const rows = (q.data?.rows ?? []).filter((r) => r.game.id === gameId && r.group !== "props" && r.near_even && (r.tier !== "pass" || r.projection));
  if (!rows.length) return null;
  const order = { bet: 0, lean: 1, pass: 2 } as const;
  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-3 py-2">
        <span className="text-xs font-semibold text-fg">Model calls</span>
        {[...rows].sort((a, b) => order[a.tier] - order[b.tier] || b.ev - a.ev).map((r) => (
          <span key={r.id} className="flex items-center gap-1.5 text-sm">
            <TierTag tier={r.tier} />
            <span className={r.tier === "pass" ? "text-muted" : "font-medium text-fg"}>{r.tier === "pass" ? r.projection!.pick : r.pick}</span>
            <span className="text-xs text-muted">
              {r.tier === "pass"
                ? `model ${r.group === "total" ? num(r.projection!.value, 1) : byMargin(r.game, r.projection!.value)}`
                : `${american(r.price)}, ${r.worst_price === r.price ? "skip at any worse price" : `skip if worse than ${american(r.worst_price)}`}`}
            </span>
          </span>
        ))}
        <Link href="/picks" className="ml-auto text-xs text-muted hover:text-fg">
          How calls are made →
        </Link>
      </div>
    </Panel>
  );
}
