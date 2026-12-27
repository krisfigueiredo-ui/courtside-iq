/**
 * When to act on a model pick: is it still open, how long is left, and is the number it was
 * made at still available? Pure functions; the current DraftKings line comes from ESPN's public
 * scoreboard (see fetchLines in espn-live.ts).
 */

export interface Quote {
  line: number | null;
  price: number;
}
export interface LiveOdds {
  moneyline?: { home?: Quote; away?: Quote };
  spread?: { home?: Quote; away?: Quote };
  total?: { over?: Quote; under?: Quote };
}

/** "o218.5" -> 218.5, "PK" -> 0, "OFF" -> null */
function toLine(s: unknown): number | null {
  const t = String(s ?? "").trim();
  if (/^(pk|pick|even)$/i.test(t)) return 0;
  const n = Number(t.replace(/^[ou]/i, ""));
  return t && Number.isFinite(n) ? n : null;
}
function toPrice(s: unknown): number | null {
  const t = String(s ?? "").trim();
  if (/^even$/i.test(t)) return 100;
  const n = Number(t);
  return t && Number.isFinite(n) && Math.abs(n) >= 100 ? n : null;
}

/** Current (not opening) DraftKings numbers from one ESPN odds object. */
export function parseOdds(o: any): LiveOdds | null {
  if (!o || typeof o !== "object") return null;
  const side = (x: any, needsLine: boolean): Quote | undefined => {
    const price = toPrice(x?.close?.odds);
    const line = needsLine ? toLine(x?.close?.line) : null;
    return price == null || (needsLine && line == null) ? undefined : { line, price };
  };
  return {
    moneyline: { home: side(o.moneyline?.home, false), away: side(o.moneyline?.away, false) },
    spread: { home: side(o.pointSpread?.home, true), away: side(o.pointSpread?.away, true) },
    total: { over: side(o.total?.over, true), under: side(o.total?.under, true) },
  };
}

const payout = (american: number) => (american > 0 ? american / 100 : 100 / -american);
/** True when price `a` pays less than price `b`. */
export const priceWorse = (a: number, b: number) => payout(a) < payout(b) - 1e-9;

/** The page only deals in bets close to 50/50: -150 to +150. Matches EVEN_PRICE in backend picks.py. */
export const isNearEven = (price: number | null | undefined): price is number => price != null && Math.abs(price) <= 150;

export interface CheckablePick {
  market: string;
  selection: string;
  line: number | null;
  worst_price: number | null;
}
export interface LineCheck {
  /** good: still at or better than the limit. moved: too far to take. unknown: could not be checked. */
  state: "good" | "moved" | "unknown";
  line: number | null;
  price: number | null;
}

export function checkLine(p: CheckablePick, odds: LiveOdds | null | undefined): LineCheck {
  const q = (odds as any)?.[p.market]?.[p.selection] as Quote | undefined;
  if (!q || p.worst_price == null) return { state: "unknown", line: null, price: null };
  // Over: a higher total is worse. Under: a lower total is worse. Spread: fewer points is worse.
  const shift = p.line == null || q.line == null ? 0 : q.line - p.line;
  const against = p.selection === "over" ? shift > 0 : shift < 0;
  return { state: against || priceWorse(q.price, p.worst_price) ? "moved" : "good", line: q.line, price: q.price };
}

/** A pick can only be acted on before tip-off, whatever status the last site build recorded. */
export const isOpen = (g: { start_time: string; status: string }, now: number) => g.status === "scheduled" && Date.parse(g.start_time) > now;

export function timeLeft(iso: string, now: number): string {
  const ms = Date.parse(iso) - now;
  if (ms <= 0) return "started";
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "under 1m left";
  if (min < 60) return `${min}m left`;
  const h = Math.floor(min / 60);
  return h >= 24 || min % 60 === 0 ? `${h}h left` : `${h}h ${min % 60}m left`;
}
