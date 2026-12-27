import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ModelPicksView, type PickRow } from "@/components/views/ModelPicksView";

const api = vi.hoisted(() => ({ board: null as any, record: null as any }));
const lines = vi.hoisted(() => ({ fetchLines: vi.fn() }));
vi.mock("@/lib/api", () => ({
  BASE_PATH: "",
  REPO_URL: "https://example.test/repo",
  STATIC: false,
  useApi: (path: string) => ({ data: path.includes("/record") ? api.record : api.board, isLoading: false, error: null }),
}));
vi.mock("@/lib/espn-live", () => lines);
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/charts/EChart", () => ({ C: {}, EChart: () => null, baseAxis: {}, tooltip: {} }));

const NOW = Date.parse("2026-12-27T20:00:00Z");
const team = (abbr: string) => ({ id: 1, abbr, name: `${abbr} team`, location: abbr, nickname: abbr, logo: null, primary: "#111111", secondary: "#eeeeee" });
const row = (o: Partial<PickRow> & { id: string; hours?: number; gid?: number }): PickRow =>
  ({
    league: "CBB", market: "total", group: "total", selection: "over", pick: "Over 153.5", line: 153.5, price: -113, worst_price: -118, near_even: true, projection: null, model_prob: 0.554, breakeven: 0.531,
    ev: 0.0435, tier: "bet", reason: "", stake: 1, evidence: null, player: null, model_version: "t", data_as_of: "",
    game: { id: o.gid ?? 1, espn_id: "e1", league: o.league ?? "CBB", status: "scheduled", start_time: new Date(NOW + (o.hours ?? 2) * 3600_000).toISOString(), home: team("RICE"), away: team("TXSO") } as any,
    ...o,
  }) as PickRow;
const nbaPass = (o: Partial<PickRow> & { id: string; hours?: number; gid?: number }) =>
  row({ league: "NBA", tier: "pass", worst_price: null, market: "prop_pts", group: "props", selection: "under", pick: "A Player under 7.5 points", line: 7.5, ev: 0.09, gid: 7, ...o });
const over = { value: 10.1, selection: "over", line: 7.5, gap: 2.6, pick: "A Player over 7.5 points", price: -105 };
const block = (wins: number, losses: number, units: number, need = 0.53) => ({ n: wins + losses, wins, losses, pushes: 0, hit: wins / (wins + losses), need, units, roi: 0 });
const record = {
  start: "2026-11-26T15:32:00Z", overall: null, by_tier: { bet: block(177, 163, -0.62) }, daily: [], pending: 3, last_bet: "2026-12-23T03:00:00Z",
  by_kind: [
    { league: "CBB", group: "total", ...block(569, 545, -29), bets: block(75, 59, 10), liked: null, last7: null, projection: { wins: 556, losses: 558, hit: 0.499, need: 0.524 } },
    { league: "NBA", group: "props", ...block(4351, 3898, -272.3, 0.547), bets: null, liked: block(3000, 2900, -250, 0.531), last7: block(10, 12, -3), projection: { wins: 3694, losses: 3597, hit: 0.507, need: 0.525 } },
  ],
  recent_bets: [{ id: "b1", game_id: 1, date: "2026-12-23T01:00:00Z", league: "CBB", market: "total", matchup: "HCU @ TCU", pick: "Over 148.5", price: -109, tier: "bet", result: "win", actual: 178, margin: null }],
  recent_projections: [
    { id: "p1", game_id: 2, date: "2026-12-26T01:00:00Z", league: "NBA", market: "spread", matchup: "MEM @ POR", pick: "MEM -9.5", price: -109, tier: "pass", result: "win", actual: -22, margin: 22, projection: -12 },
    { id: "p2", game_id: 2, date: "2026-12-26T01:00:00Z", league: "NBA", market: "total", matchup: "MEM @ POR", pick: "Under 226.5", price: -110, tier: "pass", result: "loss", actual: 231, margin: null, projection: 222.4 },
  ],
};
const odds = (line: number, price: number) => ({ e1: { total: { over: { line, price }, under: { line, price } } } });
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ModelPicksView />
    </QueryClientProvider>,
  );
const region = (name: string) => within(screen.getByRole("region", { name }));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  api.record = record;
  lines.fetchLines.mockResolvedValue(odds(153.5, -112));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("picks page signals", () => {
  it("tells you what to bet, by when, and the worst price to take", async () => {
    api.board = { rows: [row({ id: "a" })], generated_at: new Date(NOW).toISOString() };
    show();
    const s = region("Bet signals");
    expect(s.getByText("1 bet open")).toBeInTheDocument();
    expect(s.getByText(/^Bet before/)).toBeInTheDocument();
    expect(s.getByText(/2h left/)).toBeInTheDocument();
    expect(s.getByText("Skip if worse than -118")).toBeInTheDocument();
    expect(await s.findByText("Now -112, still good")).toBeInTheDocument();
  });

  it("turns into a skip when the line has moved too far", async () => {
    lines.fetchLines.mockResolvedValue(odds(156.5, -110));
    api.board = { rows: [row({ id: "a" })], generated_at: new Date(NOW).toISOString() };
    show();
    expect(await screen.findByText("Skip this one")).toBeInTheDocument();
    expect(screen.getByText("Now 156.5 at -110, too far")).toBeInTheDocument();
    expect(screen.getByText("No bets right now")).toBeInTheDocument();
  });

  it("does not claim a price is good when it could not be checked", async () => {
    lines.fetchLines.mockResolvedValue({});
    api.board = { rows: [row({ id: "a" })], generated_at: new Date(NOW).toISOString() };
    show();
    expect(await screen.findByText("Live line unavailable, check the price")).toBeInTheDocument();
  });

  it("drops a bet once its game has started", () => {
    api.board = { rows: [row({ id: "a", hours: -0.1 })], generated_at: new Date(NOW - 5 * 3600_000).toISOString() };
    show();
    expect(screen.getByText("No bets right now")).toBeInTheDocument();
    expect(screen.queryByText("Over 153.5")).not.toBeInTheDocument();
  });

  it("shows NBA picks without calling them bets, and says why", () => {
    api.board = {
      rows: [nbaPass({ id: "n1", reason: "comparable past picks lost money", projection: over }), nbaPass({ id: "n2", market: "moneyline", group: "moneyline", selection: "home", pick: "DET to win", line: null, price: -130, ev: -0.03, projection: { value: -1.2, selection: "away", line: null, gap: 1.2, pick: "CLE to win", price: 110 } })],
      generated_at: new Date(NOW).toISOString(),
    };
    show();
    expect(region("Bet signals").getByText(/Mostly NBA player props. Picks like these won 50.8% and needed 53.1%/)).toBeInTheDocument();
    const nba = region("NBA picks");
    expect(nba.getByText("CLE")).toBeInTheDocument(); // the projection's side, not the blended one
    expect(nba.getByText("+110")).toBeInTheDocument();
    expect(nba.getByText("No bet")).toBeInTheDocument();
    expect(nba.queryByText("A Player over 7.5 points")).not.toBeInTheDocument();
    fireEvent.click(nba.getByRole("button", { name: "1 prop" }));
    expect(nba.getByText("A Player over 7.5 points")).toBeInTheDocument();
    expect(nba.getByText("10.1")).toBeInTheDocument();
  });

  it("never shows a lopsided price", () => {
    const lopsided = { market: "moneyline", group: "moneyline", pick: "OKC to win", line: null, price: -4000, near_even: false, reason: "price is outside -150 to +150" };
    api.board = { rows: [nbaPass({ id: "n1", ...lopsided, projection: { value: 19, selection: "home", line: null, gap: 19, pick: "OKC to win", price: -4000 } })], generated_at: new Date(NOW).toISOString() };
    const { container } = show();
    expect(region("NBA picks").getByText("Not close")).toBeInTheDocument();
    expect(region("Bet signals").getByText("Too lopsided")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/4000/);
  });

  it("says why no NBA game can be a bet", () => {
    const line = { market: "spread", group: "spread", pick: "LAC +9.5", line: 9.5, projection: { value: -0.01, selection: "home", line: 9.5, gap: 9.5, pick: "LAC +9.5", price: -106 } };
    api.board = { rows: [nbaPass({ id: "n1", ...line, reason: "the model adds nothing to the betting line in this market" })], generated_at: new Date(NOW).toISOString() };
    show();
    expect(region("NBA picks").getByText(/NBA numbers have not beaten the DraftKings line, so none of these is a bet/)).toBeInTheDocument();
    expect(region("NBA picks").getByText("Even · -106")).toBeInTheDocument();
  });

  it("lists props by the gap to the line, near-even prices only", () => {
    const p = (id: string, player: string, gap: number, price: number | null, market = "prop_pts") =>
      nbaPass({ id, player, market, line: 10, projection: { value: 10 + gap, selection: "over", line: 10, gap, pick: `${player} over 10`, price } });
    api.board = { rows: [p("1", "Small", 0.5, -110), p("2", "Wide", 3, -120), p("3", "Juiced", 6, -240), p("4", "Gone", 7, null), p("5", "Wide", 1, 100, "prop_reb")], generated_at: new Date(NOW).toISOString() };
    show();
    const props = region("Player props");
    const names = () => props.getAllByRole("row").slice(1).map((r) => r.textContent?.match(/^\w+/)?.[0]);
    expect(names()).toEqual(["Wide", "Small"]);
    expect(props.getByText(/won 50.7% of 7,291 props and needed about 52.5%, so a wide gap alone is not a reason to bet/)).toBeInTheDocument();
    fireEvent.click(props.getByRole("radio", { name: "Rebounds" }));
    expect(names()).toEqual(["Wide"]);
  });

  it("counts only bets in results, and never marks a pass as a win", () => {
    api.board = { rows: [], generated_at: new Date(NOW).toISOString() };
    show();
    const r = region("Results");
    expect(r.getByText("Over 148.5")).toBeInTheDocument();
    expect(r.queryByText("MEM -9.5")).not.toBeInTheDocument();
    fireEvent.click(r.getByRole("radio", { name: "Projections" }));
    expect(r.getByText("MEM -9.5")).toBeInTheDocument();
    expect(r.getByText(/Won by 22/)).toBeInTheDocument();
    expect(r.getByText(/Finished at 231, projected 222.4/)).toBeInTheDocument();
    expect(r.getByText("Right")).toBeInTheDocument();
    expect(r.getByText("Wrong")).toBeInTheDocument();
    expect(r.queryByText("win")).not.toBeInTheDocument();
  });
});
