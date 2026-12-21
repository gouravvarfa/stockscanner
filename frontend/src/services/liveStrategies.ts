/**
 * Live strategy preview (2026-12-21, owner: "Strategy One, GFS, Advanced GFS, 50 GFS ... live ... or prd karo or nrd bhi
 * ... leading or strong sector ke chahiye ... alag alag tab ... slow kuch bhi nhi hona chahiye").
 *
 * The evening job saves each strong / leading sector stock's Wilder RSI state (eod/live_base.json, built by
 * backend/eod/live_base.py). In market hours the live price is taken as today's close and the RSI is stepped once per
 * timeframe - the same numbers a scan would give, computed in the browser in microseconds, with no scan and no extra
 * Angel One request. PRD / NRD need the whole swing structure, so those two tabs show the evening result.
 */

export type WState = { ag: number; al: number; c: number; rsi: number };
export type Higher = { period_end: string; cur: WState | null; prev: WState | null } | null;
export type BaseStock = {
  d: WState; w: Higher; m: Higher; div: boolean; fno: boolean; strong: boolean; leading: boolean;
  sector: string | null; close: number;
};
export type EodRow = {
  symbol: string; daily_rsi: number | null; weekly_rsi: number | null; monthly_rsi: number | null;
  explanation: string; timeframes: string[]; status: string | null;
};
export type Band = { daily_min: number; daily_max: number; weekly_min: number; monthly_min: number };
export type LiveBase = {
  data_as_of: string; generated_at: string; source: string;
  rules: {
    "Strategy One": { weekly_min: number; weekly_max: number; monthly_min: number };
    GFS: Band; "Advanced GFS": Band; "50 GFS": Band;
    PRD: { leg_rsi_min: number }; NRD: { leg_rsi_max: number };
  };
  strong_sectors: string[]; leading_sectors: string[];
  stocks: Record<string, BaseStock>;
  eod: Record<string, EodRow[]>;
};

export const LIVE_STRATEGIES = ["Strategy One", "GFS", "Advanced GFS", "50 GFS"] as const;
export type LiveStrategy = (typeof LIVE_STRATEGIES)[number];

const PERIOD = 14;
const rsiOf = (ag: number, al: number) => (al === 0 ? 100 : 100 - 100 / (1 + ag / al));

/** RSI with one more close after `s` - the same recursion as backend/indicators/rsi.py. */
export function stepRsi(s: WState, close: number): number {
  const ch = close - s.c;
  const ag = (s.ag * (PERIOD - 1) + Math.max(ch, 0)) / PERIOD;
  const al = (s.al * (PERIOD - 1) + Math.max(-ch, 0)) / PERIOD;
  return rsiOf(ag, al);
}

/** Weekly / monthly RSI with a live price on `day`: inside the last saved week / month the running period's close is
 *  replaced (step from `prev`); in a later one a new period starts (step from `cur`). */
function higherRsi(h: Higher, day: string, ltp: number | null): number | null {
  if (!h || !h.cur) return null;
  if (ltp == null) return h.cur.rsi;
  if (day <= h.period_end) return h.prev ? stepRsi(h.prev, ltp) : null;
  return stepRsi(h.cur, ltp);
}

export type Reading = { d: number; w: number | null; m: number | null; live: boolean };

/** D / W / M RSI of a stock now: stepped with the live price on a trading day after the saved data, else the evening values. */
export function reading(s: BaseStock, asOf: string, day: string, ltp: number | null | undefined): Reading {
  const live = ltp != null && ltp > 0 && day > asOf;
  const p = live ? (ltp as number) : null;
  return { d: p == null ? s.d.rsi : stepRsi(s.d, p), w: higherRsi(s.w, day, p), m: higherRsi(s.m, day, p), live };
}

/** The scanner's own rules, with its exact inequalities (backend/strategies/*.py). */
export function qualifies(name: LiveStrategy, r: Reading, s: BaseStock, rules: LiveBase["rules"]): boolean {
  const { d, w, m } = r;
  if (w == null || m == null) return false;
  if (name === "Strategy One") {
    const so = rules["Strategy One"];
    return so.weekly_min <= w && w <= so.weekly_max && m >= so.monthly_min && !s.div;
  }
  const b = rules[name];
  const inBand = name === "GFS" ? b.daily_min < d && d < b.daily_max : b.daily_min <= d && d <= b.daily_max;
  return inBand && w > b.weekly_min && m > b.monthly_min;
}

/** How far a stock is from qualifying, in RSI points (0 = in). Used for the "close to it" list. */
export function gap(name: LiveStrategy, r: Reading, s: BaseStock, rules: LiveBase["rules"]): number {
  const { d, w, m } = r;
  if (w == null || m == null || (name === "Strategy One" && s.div)) return Infinity;
  const below = (v: number, min: number) => Math.max(0, min - v);
  const outside = (v: number, lo: number, hi: number) => Math.max(0, lo - v, v - hi);
  if (name === "Strategy One") {
    const so = rules["Strategy One"];
    return outside(w, so.weekly_min, so.weekly_max) + below(m, so.monthly_min);
  }
  const b = rules[name];
  return outside(d, b.daily_min, b.daily_max) + below(w, b.weekly_min) + below(m, b.monthly_min);
}

/** Today's date in India (YYYY-MM-DD). */
export function istDay(now = Date.now()): string {
  return new Date(now + 330 * 60_000).toISOString().slice(0, 10);
}

export type Row = { symbol: string; stock: BaseStock; r: Reading; ltp: number | null; chg: number | null; wasIn: boolean };

/** Every stock for one strategy: who qualifies now (new today or since the evening), who dropped out, who is close. */
export function classify(base: LiveBase, name: LiveStrategy, quotes: Record<string, number>, day: string) {
  const eodIn = new Set((base.eod[name] ?? []).map((x) => x.symbol));
  const now: Row[] = [], dropped: Row[] = [], near: (Row & { gap: number })[] = [];
  for (const [symbol, stock] of Object.entries(base.stocks)) {
    const ltp = quotes[symbol] ?? null;
    const r = reading(stock, base.data_as_of, day, ltp);
    const row: Row = { symbol, stock, r, ltp, chg: ltp != null && stock.close ? (ltp / stock.close - 1) * 100 : null, wasIn: eodIn.has(symbol) };
    if (qualifies(name, r, stock, base.rules)) now.push(row);
    else {
      if (row.wasIn) dropped.push(row);
      const g = gap(name, r, stock, base.rules);
      if (g <= 2) near.push({ ...row, gap: g });
    }
  }
  const byNew = (a: Row, b: Row) => Number(a.wasIn) - Number(b.wasIn) || a.symbol.localeCompare(b.symbol);
  now.sort(byNew);
  near.sort((a, b) => a.gap - b.gap);
  return { now, dropped, near: near.slice(0, 12) };
}
