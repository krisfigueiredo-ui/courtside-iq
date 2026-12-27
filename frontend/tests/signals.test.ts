import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchLines } from "@/lib/espn-live";
import { checkLine, isNearEven, isOpen, parseOdds, priceWorse, timeLeft } from "@/lib/signals";

// Shape and numbers from ESPN's scoreboard for ATL @ SA, Dec 27 2026 (DraftKings), trimmed.
const ODDS = {
  overUnder: 218.5,
  moneyline: { home: { close: { odds: "-166" }, open: { odds: "-246" } }, away: { close: { odds: "+140" }, open: { odds: "+203" } } },
  pointSpread: {
    home: { close: { line: "-3.5", odds: "-117" }, open: { line: "-6.5", odds: "-105" } },
    away: { close: { line: "+3.5", odds: "-103" }, open: { line: "+6.5", odds: "-115" } },
  },
  total: { over: { close: { line: "o218.5", odds: "-108" }, open: { line: "o218.5", odds: "-110" } }, under: { close: { line: "u218.5", odds: "-112" } } },
};
const now = parseOdds(ODDS);
const pick = (o: object) => ({ market: "total", selection: "over", line: 218.5, price: -108, worst_price: -112, ...o });

afterEach(() => vi.restoreAllMocks());

describe("isNearEven", () => {
  it("keeps -150 to +150 and drops missing prices", () => {
    expect([-150, -110, 100, 150].every(isNearEven)).toBe(true);
    expect([-4000, -151, 151, null, undefined].some(isNearEven)).toBe(false);
  });
});

describe("parseOdds", () => {
  it("reads the current line, never the opening one", () => {
    expect(now).toEqual({
      moneyline: { home: { line: null, price: -166 }, away: { line: null, price: 140 } },
      spread: { home: { line: -3.5, price: -117 }, away: { line: 3.5, price: -103 } },
      total: { over: { line: 218.5, price: -108 }, under: { line: 218.5, price: -112 } },
    });
  });
  it("handles even money, pick'em and markets that are off the board", () => {
    const o = parseOdds({ pointSpread: { home: { close: { line: "PK", odds: "EVEN" } }, away: { close: { line: "OFF", odds: "OFF" } } } });
    expect(o?.spread?.home).toEqual({ line: 0, price: 100 });
    expect(o?.spread?.away).toBeUndefined();
    expect(parseOdds(undefined)).toBeNull();
  });
});

describe("priceWorse", () => {
  it("orders American prices across even money", () => {
    expect(priceWorse(-119, -118)).toBe(true);
    expect(priceWorse(-118, -118)).toBe(false);
    expect(priceWorse(-105, 102)).toBe(true);
    expect(priceWorse(102, -105)).toBe(false);
  });
});

describe("checkLine", () => {
  it("is good while the price is within the limit", () => {
    expect(checkLine(pick({}), now)).toEqual({ state: "good", line: 218.5, price: -108 });
    expect(checkLine(pick({ worst_price: -108 }), now).state).toBe("good");
  });
  it("says skip when the price passed the limit", () => {
    expect(checkLine(pick({ worst_price: -107 }), now).state).toBe("moved");
  });
  it("says skip when the number moved against the pick, and stays good when it moved in favour", () => {
    expect(checkLine(pick({ line: 216.5 }), now).state).toBe("moved"); // over, total went up
    expect(checkLine(pick({ line: 220.5 }), now).state).toBe("good");
    expect(checkLine(pick({ selection: "under", line: 220.5, worst_price: -115 }), now).state).toBe("moved");
    expect(checkLine(pick({ market: "spread", selection: "away", line: 5.5, worst_price: -110 }), now).state).toBe("moved");
    expect(checkLine(pick({ market: "spread", selection: "home", line: -5.5, worst_price: -120 }), now).state).toBe("good");
  });
  it("never guesses when the market cannot be read", () => {
    expect(checkLine(pick({}), null).state).toBe("unknown");
    expect(checkLine(pick({ market: "prop_pts", selection: "under" }), now).state).toBe("unknown");
    expect(checkLine(pick({ worst_price: null }), now).state).toBe("unknown");
  });
});

describe("timing", () => {
  const t = Date.parse("2026-12-27T20:00:00Z");
  const game = (start_time: string, status = "scheduled") => ({ start_time, status });
  it("closes a pick at tip-off even if the page still lists the game as scheduled", () => {
    expect(isOpen(game("2026-12-27T20:00:01Z"), t)).toBe(true);
    expect(isOpen(game("2026-12-27T20:00:00Z"), t)).toBe(false);
    expect(isOpen(game("2026-12-27T23:00:00Z", "postponed"), t)).toBe(false);
  });
  it("counts down in plain words", () => {
    expect(timeLeft("2026-12-27T22:14:30Z", t)).toBe("2h 14m left");
    expect(timeLeft("2026-12-27T20:09:00Z", t)).toBe("9m left");
    expect(timeLeft("2026-12-27T20:00:20Z", t)).toBe("under 1m left");
    expect(timeLeft("2026-12-27T19:59:00Z", t)).toBe("started");
    expect(timeLeft("2026-12-28T23:00:00Z", t)).toBe("27h left");
  });
});

describe("fetchLines", () => {
  it("returns current odds by ESPN game id", async () => {
    const body = { events: [{ id: "401910202", status: { type: { state: "pre", name: "STATUS_SCHEDULED" } }, competitions: [{ competitors: [], odds: [ODDS] }] }] };
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
    const out = await fetchLines([{ league: "NBA", start_time: "2031-01-02T00:00:00Z" }, { league: "NBA", start_time: "2031-01-02T01:00:00Z" }]);
    expect(out["401910202"]?.total?.over).toEqual({ line: 218.5, price: -108 });
    expect(f).toHaveBeenCalledTimes(1); // one request per league and day
  });
  it("returns nothing when ESPN cannot be reached", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    expect(await fetchLines([{ league: "NBA", start_time: "2031-02-02T00:00:00Z" }])).toEqual({});
  });
});
