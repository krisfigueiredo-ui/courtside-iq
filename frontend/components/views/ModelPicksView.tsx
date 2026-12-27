"use client";

import { useQuery } from "@tanstack/react-query";
import { createColumnHelper } from "@tanstack/react-table";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { C, EChart, baseAxis, tooltip } from "@/components/charts/EChart";
import { TeamCrest } from "@/components/identity/identity";
import { DataTable } from "@/components/ui/DataTable";
import { Badge, Empty, ErrorState, Panel, ResultBadge, Segmented, Skeleton, Tip } from "@/components/ui/primitives";
import { BASE_PATH, REPO_URL, STATIC, useApi } from "@/lib/api";
import { fetchLines } from "@/lib/espn-live";
import { ago, american, cn, dateShort, dayName, pct, signed, timeShort } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import { checkLine, isOpen, timeLeft, type LineCheck } from "@/lib/signals";
import { usePrefs } from "@/lib/store";
import type { Game } from "@/lib/types";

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
  last7: Block | null;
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
interface LiveRecordData {
  start: string | null;
  by_tier: Record<string, Block>;
  by_kind: Kind[];
  daily: { date: string; units: number; cumulative_units: number }[];
  recent: GradedRow[];
  recent_bets: GradedRow[];
  last_bet: string | null;
  pending: number;
}

const GROUP_LABEL: Record<string, string> = { moneyline: "Moneyline", spread: "Spread", total: "Total", h1_total: "1H total", team_total: "Team total", props: "Player prop" };

export function TierTag({ tier }: { tier: string }) {
  if (tier === "bet") return <Badge className="bg-accent text-accent-fg uppercase tracking-wide">Bet</Badge>;
  if (tier === "lean") return <Badge tone="volt" className="uppercase tracking-wide">Lean</Badge>;
  return <Badge className="uppercase tracking-wide">No bet</Badge>;
}

function Evidence({ e }: { e: PickRow["evidence"] }) {
  if (!e) return <span className="text-subtle">no comparable picks yet</span>;
  return (
    <Tip content={`Past official forecasts in the same league, market and EV range: ${e.wins}-${e.losses}, hit ${pct(e.hit, 1)} (95% CI ${pct(e.hit_ci?.[0], 0)}–${pct(e.hit_ci?.[1], 0)}), flat-stake ROI ${e.roi == null ? "–" : `${(e.roi * 100).toFixed(1)}%`}.`}>
      <span className="num">
        {e.wins}-{e.losses} · <span className={(e.roi ?? 0) > 0 ? "text-pos" : "text-neg"}>{e.roi == null ? "–" : `${e.roi >= 0 ? "+" : ""}${(e.roi * 100).toFixed(1)}%`}</span>
      </span>
    </Tip>
  );
}

const c = createColumnHelper<PickRow>();

/** Today's model picks with stake and the evidence behind each tier. */
export function PicksBoard({ rows, compact }: { rows: PickRow[]; compact?: boolean }) {
  const router = useRouter();
  const cols = [
    c.accessor("tier", { header: "Call", sortingFn: (a, b) => ["pass", "lean", "bet"].indexOf(a.original.tier) - ["pass", "lean", "bet"].indexOf(b.original.tier), cell: ({ getValue }) => <TierTag tier={getValue()} /> }),
    c.accessor("pick", {
      header: "Pick",
      meta: { pin: true },
      cell: ({ row }) => (
        <span className="flex min-w-0 items-center gap-2">
          <TeamCrest team={row.original.game.away} size={16} />
          <span className={cn("truncate", row.original.tier === "pass" ? "text-muted" : "font-medium text-fg")}>{row.original.pick}</span>
        </span>
      ),
    }),
    c.accessor((r) => r.price, { id: "price", header: "Price", meta: { align: "right" }, cell: ({ getValue }) => american(getValue()) }),
    c.accessor((r) => `${r.game.away.abbr} @ ${r.game.home.abbr}`, {
      id: "game",
      header: "Game",
      cell: ({ row }) => (
        <span className="num text-xs text-muted">
          {row.original.game.away.abbr} @ {row.original.game.home.abbr} · {timeShort(row.original.game.start_time)}
        </span>
      ),
    }),
    c.accessor((r) => GROUP_LABEL[r.group] ?? r.group, { id: "market", header: "Market", meta: { filter: "select", label: "markets" } }),
    c.accessor("model_prob", { header: "Model", meta: { align: "right" }, cell: ({ getValue }) => pct(getValue(), 1) }),
    c.accessor("breakeven", { header: "Needs", meta: { align: "right" }, cell: ({ getValue }) => <span className="text-muted">{pct(getValue(), 1)}</span> }),
    c.accessor("ev", { header: "EV", meta: { align: "right" }, cell: ({ getValue }) => <span className={getValue() > 0 ? "text-pos" : "text-muted"}>{signed(getValue() * 100, 1)}%</span> }),
    c.accessor("stake", { header: "Stake", meta: { align: "right" }, cell: ({ getValue }) => (getValue() ? `${getValue()}u` : <span className="text-subtle">–</span>) }),
    ...(compact
      ? []
      : [
          c.accessor((r) => r.evidence?.roi ?? -9, { id: "evidence", header: "Similar past picks", cell: ({ row }) => <Evidence e={row.original.evidence} /> }),
          c.accessor("reason", { header: "Why", enableSorting: false, cell: ({ getValue }) => <span className="text-xs text-muted">{getValue()}</span> }),
        ]),
  ];
  return (
    <DataTable
      data={rows}
      columns={cols as any}
      pageSize={compact ? 8 : 40}
      searchable={!compact}
      initialSort={[{ id: "tier", desc: true }, { id: "ev", desc: true }]}
      onRowClick={(r) => router.push(`/games/${r.game.id}`)}
      minWidth={compact ? 640 : 1080}
      rowClassName={(r) => (r.tier === "bet" ? "bg-accent/[0.04]" : undefined)}
    />
  );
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
  const at = (c: LineCheck) => `${c.line != null && c.line !== r.line ? `${r.market === "spread" && c.line> 0 ? "+" : ""}${c.line} at ` : ""}${american(c.price)}`;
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
  const liked = rows.filter((r) => r.tier === "pass" && r.ev> 0);
  const pricey = rows.filter((r) => r.tier === "pass" && r.ev <= 0);
  const top = useMemo(() => {
    const n = new Map<string, number>();
    for (const r of liked) n.set(`${r.league}:${r.group}`, (n.get(`${r.league}:${r.group}`) ?? 0) + 1);
    const key = [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
    return rec?.by_kind?.find((k) => `${k.league}:${k.group}` === key);
  }, [liked, rec]);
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
      {!bets.length && !!rows.length && (
        <dl>
          {!!liked.length && (
            <Why n={liked.length} title="The model likes them, but its record says no">
              {top?.liked
                ? `Mostly ${kindLabel(top.league, top.group)}. Picks like these won ${pct(top.liked.hit, 1)} and needed ${pct(top.liked.need, 1)} to break even.`
                : "Past picks of the same kind lost money."}
            </Why>
          )}
          {!!pricey.length && (
            <Why n={pricey.length} title="The price is too high">
              The model gives them no edge at the DraftKings price.
            </Why>
          )}
        </dl>
      )}
    </Panel>
  );
}

const Why = ({ n, title, children }: { n: number; title: string; children: React.ReactNode }) => (
  <div className="grid grid-cols-[56px_minmax(0,1fr)] items-baseline gap-x-3 border-t border-hair px-4 py-3.5 sm:px-5">
    <dt className="text-[19px] font-semibold text-fg">{n.toLocaleString()}</dt>
    <dd>
      <span className="block text-[15px] font-medium leading-6 text-fg">{title}</span>
      <span className="block text-[13.5px] leading-5 text-muted">{children}</span>
    </dd>
  </div>
);

const GAME_MARKETS = [
  { group: "moneyline", label: "Winner" },
  { group: "spread", label: "Spread" },
  { group: "total", label: "Total" },
] as const;
const PROPS_SHOWN = 10;

function GameRow({ rows, now }: { rows: PickRow[]; now: number }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const g = rows[0].game;
  const props = useMemo(() => rows.filter((r) => r.group === "props").sort((a, b) => b.model_prob - a.model_prob), [rows]);
  const best = rows.some((r) => r.tier === "bet") ? "bet" : rows.some((r) => r.tier === "lean") ? "lean" : "pass";
  return (
    <li className="border-t border-hair">
      <div className="grid grid-cols-3 items-center gap-x-4 gap-y-2.5 px-4 py-3 sm:px-5 lg:grid-cols-[132px_minmax(0,1fr)_112px_112px_112px_148px]">
        <div className="col-span-1 lg:col-auto">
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
        {GAME_MARKETS.map(({ group, label }) => {
          const r = rows.find((x) => x.group === group);
          return (
            <div key={group} className="min-w-0">
              <div className="text-xs text-muted lg:hidden">{label}</div>
              <div className={cn("truncate text-[13.5px] leading-5", r?.tier === "bet" ? "font-semibold text-accent" : "text-fg")}>{r ? r.pick.replace(/ to win$/, "") : <span className="text-muted">No line</span>}</div>
              {r && (
                <div className="text-xs text-muted">
                  {american(r.price)} · {pct(r.model_prob, 0)}
                </div>
              )}
            </div>
          );
        })}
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
        <div className="bg-raised px-4 py-3 sm:px-5">
          <table className="w-full text-[13.5px]">
            <caption className="sr-only">
              Player prop picks for {g.away.abbr} at {g.home.abbr}, most confident first
            </caption>
            <thead className="text-xs text-muted">
              <tr className="[&>th]:pb-1.5 [&>th]:font-normal">
                <th className="text-left">Pick</th>
                <th className="text-right">Price</th>
                <th className="text-right">Model</th>
                <th className="text-right">Needs</th>
              </tr>
            </thead>
            <tbody>
              {(all ? props : props.slice(0, PROPS_SHOWN)).map((r) => (
                <tr key={r.id} className="[&>td]:border-t [&>td]:border-hair [&>td]:py-1.5">
                  <td className={cn("pr-3", r.tier === "bet" ? "font-semibold text-accent" : "text-fg")}>{r.pick}</td>
                  <td className="w-16 text-right text-fg-2">{american(r.price)}</td>
                  <td className="w-16 text-right text-fg">{pct(r.model_prob, 0)}</td>
                  <td className="w-16 text-right text-muted">{pct(r.breakeven, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {props.length> PROPS_SHOWN && (
            <button type="button" onClick={() => setAll(!all)} className="mt-2 text-[13px] font-medium text-fg-2 underline decoration-edge underline-offset-2 hover:text-fg">
              {all ? "Show fewer" : `Show all ${props.length}`}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/** What the model picks in every upcoming game, bet or not, with that league's record up front. */
function GamePicks({ league, rows, rec, now }: { league: "NBA" | "CBB"; rows: PickRow[]; rec?: LiveRecordData; now: number }) {
  const games = useMemo(() => {
    const m = new Map<number, PickRow[]>();
    for (const r of rows) if (r.league === league) m.set(r.game.id, [...(m.get(r.game.id) ?? []), r]);
    return [...m.values()].sort((a, b) => Date.parse(a[0].game.start_time) - Date.parse(b[0].game.start_time));
  }, [rows, league]);
  const kinds = (rec?.by_kind ?? []).filter((k) => k.league === league);
  const sum = (f: (k: Kind) => number) => kinds.reduce((a, k) => a + f(k), 0);
  const n = sum((k) => k.wins + k.losses);
  const profit = sum((k) => k.units);
  return (
    <Panel aria-label={`${LEAGUE_LABEL[league]} picks`}>
      <Section title={`${LEAGUE_LABEL[league]} picks, game by game`}>
        The side the model favors in every game.{" "}
        {n
          ? `${LEAGUE_LABEL[league]} picks have won ${pct(sum((k) => k.wins) / n, 1)} and needed ${pct(sum((k) => (k.need ?? 0) * k.n) / sum((k) => k.n), 1)}, so betting them all would have ${profit < 0 ? "lost" : "made"} ${Math.abs(Math.round(profit)).toLocaleString()} units. Only picks marked Bet come from a group with a winning record.`
          : "Only picks marked Bet come from a group with a winning record."}
      </Section>
      {games.length ? (
        <>
          <div aria-hidden className="hidden grid-cols-[132px_minmax(0,1fr)_112px_112px_112px_148px] gap-x-4 border-t border-hair px-5 py-2 text-xs text-muted lg:grid">
            <span>Tip-off</span>
            <span>Game</span>
            {GAME_MARKETS.map((m) => (
              <span key={m.group}>{m.label}</span>
            ))}
            <span />
          </div>
          <ul>
            {games.map((g) => (
              <GameRow key={g[0].game.id} rows={g} now={now} />
            ))}
          </ul>
        </>
      ) : (
        <Empty title={`No upcoming ${LEAGUE_LABEL[league]} games with lines yet`}>Picks appear once DraftKings posts lines, inside 30 hours of tip-off.</Empty>
      )}
    </Panel>
  );
}

const wl = (b: Block | null) => (b ? `${b.wins.toLocaleString()}–${b.losses.toLocaleString()}` : "–");
const tone = (u: number) => (u>= 0 ? "text-pos" : "text-neg");

function RecordByKind({ rec }: { rec: LiveRecordData }) {
  const [chart, setChart] = useState(false);
  const kinds = [...(rec.by_kind ?? [])].sort((a, b) => (b.bets?.n ?? 0) - (a.bets?.n ?? 0) || b.n - a.n);
  const { bet, lean } = rec.by_tier;
  const line = [bet && `Bets are ${wl(bet)}, ${units(bet.units)}.`, lean && `Leans are ${wl(lean)}, ${units(lean.units)}.`].filter(Boolean).join(" ");
  return (
    <Panel aria-label="Record">
      <Section title={`Record since ${dateShort(rec.start)}`}>{line} Every pick was saved before tip-off. Profit is one unit on each pick.</Section>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-[13.5px]">
          <thead className="text-xs text-muted">
            <tr className="[&>th]:border-t [&>th]:border-hair [&>th]:px-3 [&>th]:py-2 [&>th]:text-right [&>th]:font-normal">
              <th className="!pl-4 !text-left sm:!pl-5">Kind of pick</th>
              <th>Called a bet</th>
              <th>All picks</th>
              <th>Won</th>
              <th>Needed</th>
              <th>Profit, all picks</th>
              <th className="!pr-4 sm:!pr-5">Last 7 days</th>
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
                <td className="text-fg-2">{wl(k)}</td>
                <td className="text-fg">{pct(k.hit, 1)}</td>
                <td className="text-muted">{pct(k.need, 1)}</td>
                <td className={cn(tone(k.units))}>{signed(k.units, 1)}</td>
                <td className="!pr-4 text-fg-2 sm:!pr-5">
                  {wl(k.last7)} {k.last7 && <span className={tone(k.last7.units)}>{signed(k.last7.units, 1)}</span>}
                </td>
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
  const [show, setShow] = useState<"bets" | "picks">("bets");
  const [all, setAll] = useState(false);
  const rows = show === "bets" ? rec.recent_bets ?? [] : (rec.recent ?? []).filter((r) => r.tier === "pass");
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
              { value: "picks", label: "Picks that weren't bets" },
            ]}
          />
        }
     >
        {show === "bets" ? "What the page called a bet or a lean, newest first." : "The model's side in games it did not call a bet. These don't count toward the bet record."}
      </Section>
      {rows.length ? (
        <ul>
          {(all ? rows : rows.slice(0, 12)).map((r) => (
            <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-t border-hair px-4 py-2.5 sm:grid-cols-[64px_minmax(0,1fr)_132px_64px_72px] sm:px-5">
              <span className="hidden text-[13px] text-muted sm:block">{dateShort(r.date)}</span>
              <Link href={`/games/${r.game_id}`} className="min-w-0 text-[14px] leading-5 text-fg hover:underline">
                {r.pick} <span className="text-[13px] text-muted">{r.matchup}{r.tier === "lean" ? " · lean" : ""}</span>
              </Link>
              <span className="order-3 text-[13px] text-muted sm:order-none sm:text-right">
                <span className="sm:hidden">{dateShort(r.date)} · </span>
                {finalText(r)}
              </span>
              <span className="hidden text-right text-[13px] text-fg-2 sm:block">{american(r.price)}</span>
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

function EveryForecast({ rows }: { rows: PickRow[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Panel aria-label="Every forecast">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left text-[13.5px] font-medium text-fg-2 hover:text-fg sm:px-5">
        Search all {rows.length.toLocaleString()} upcoming forecasts
        <ChevronDown aria-hidden className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
      </button>
      {open && <PicksBoard rows={rows} />}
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
      {rec?.start && <RecordByKind rec={rec} />}
      {rec?.start && <Results rec={rec} />}
      {!!rows.length && <EveryForecast rows={rows} />}
      <p className="px-1 text-[13px] leading-5 text-muted">
        A bet means the model sees at least 2% expected value and past picks of the same kind made money over 50 or more games. That is not a guarantee{rec?.by_tier?.bet ? `: bets so far are ${units(rec.by_tier.bet.units)}` : ""}. Never stake money you
        can&apos;t afford to lose. Sports betting is for adults of legal age where it is permitted. If gambling is causing problems, call or text 1-800-GAMBLER.
      </p>
    </div>
  );
}

/** The model's calls for one game, shown under the game header. */
export function GameCalls({ gameId, league }: { gameId: number; league: string }) {
  const q = useApi<{ rows: PickRow[] }>(`/api/picks/board?league=${league}`);
  const rows = (q.data?.rows ?? []).filter((r) => r.game.id === gameId && r.group !== "props");
  if (!rows.length) return null;
  const order = { bet: 0, lean: 1, pass: 2 } as const;
  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-3 py-2">
        <span className="text-xs font-semibold text-fg">Model calls</span>
        {[...rows].sort((a, b) => order[a.tier] - order[b.tier] || b.ev - a.ev).map((r) => (
          <span key={r.id} className="flex items-center gap-1.5 text-sm">
            <TierTag tier={r.tier} />
            <span className={r.tier === "pass" ? "text-muted" : "font-medium text-fg"}>{r.pick}</span>
            <span className="num text-xs text-muted">
              {american(r.price)} · {pct(r.model_prob, 0)} vs {pct(r.breakeven, 0)} · EV {signed(r.ev * 100, 1)}%{r.stake ? ` · ${r.stake}u` : ""}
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
