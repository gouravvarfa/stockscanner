/**
 * Range Analysis across the market (2027-01-01): the evening job's eod/range_months.json (backend/eod/range_months.py)
 * holds, for ~1,100 liquid NSE stocks, the % range move and the % change of every month since 2006. The page builds two
 * lists from it, with no server call:
 * - this month: which stocks are moving most in the month in progress;
 * - month backtest: which stocks did best in one or more chosen calendar months (e.g. Jan + Feb + Mar), year after year.
 * Strong-sector (daily / weekly / monthly RSI above 60) and Leading-sector stocks are tagged, and can be put on top.
 */
import { eodFetch, eodBust } from "../hooks/useEodTick";

export const GREEN = 30;
export const ORANGE = 20;
export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type RMCurrent = { pct: number | null; up: boolean; chg: number | null; days: number; close: number | null };
export type RMStock = {
  s: string;
  n: string | null;
  ind: string | null;
  st: string | null; // strong sector label(s)
  ld: string | null; // leading sector label(s)
  fno: boolean;
  to: number; // 20-day average traded value, Rs crore
  f: number | null; // first month, YYYYMM
  p: (number | null)[]; // % range move per month, negative = down month
  c: (number | null)[]; // % change from the previous month's close
  cur: RMCurrent | null;
};
export type RMFile = {
  data_as_of: string;
  generated_at: string;
  rules: { min_turnover_cr: number; min_price: number; min_days: number };
  current: { year: number; month: number };
  strong_sectors: string[];
  leading_sectors: string[];
  stocks: RMStock[];
};

export async function fetchRangeMonths(): Promise<RMFile> {
  const r = await eodFetch(`range_months.json?${eodBust()}`, { cache: "no-cache" });
  if (!r.ok) throw new Error(r.status === 404 ? "The market-wide range file is not ready yet (it is built by the evening job)." : `HTTP ${r.status}`);
  return (await r.json()) as RMFile;
}

/** Year and month (1-12) of the i-th value of a stock whose first month is `first` (YYYYMM). */
export function monthAt(first: number, i: number): { year: number; month: number } {
  const idx = Math.floor(first / 100) * 12 + (first % 100) - 1 + i;
  return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
}

export const isTagged = (s: RMStock) => !!(s.st || s.ld);

function median(v: number[]): number | null {
  if (!v.length) return null;
  const a = [...v].sort((x, y) => x - y);
  const h = Math.floor(a.length / 2);
  return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
}
const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);

export type YearCell = { year: number; move: number; chg: number | null };
export type BacktestRow = {
  stock: RMStock;
  samples: number; // month values used (years x chosen months)
  years: number;
  ge30: number;
  ge20: number;
  up: number; // months that closed at or above the previous month's close
  medMove: number | null;
  avgMove: number | null;
  avgChg: number | null;
  win: number; // months with a positive % change
  chgSamples: number;
  perYear: YearCell[]; // oldest first: the chosen months' average move and combined % change in each year
};

export type BacktestOptions = { months: number[]; fromYear: number; toYear: number; minYears: number };

/** One row per stock with at least `minYears` years of the chosen months inside the years range. */
export function backtest(file: RMFile, opt: BacktestOptions): BacktestRow[] {
  const want = new Set(opt.months);
  const rows: BacktestRow[] = [];
  if (!want.size) return rows;
  for (const st of file.stocks) {
    if (st.f == null) continue;
    const byYear = new Map<number, { moves: number[]; chgs: number[] }>();
    st.p.forEach((v, i) => {
      if (v == null) return;
      const { year, month } = monthAt(st.f as number, i);
      if (!want.has(month) || year < opt.fromYear || year > opt.toYear) return;
      const y = byYear.get(year) ?? { moves: [], chgs: [] };
      y.moves.push(v);
      const c = st.c?.[i];
      if (c != null) y.chgs.push(c);
      byYear.set(year, y);
    });
    if (byYear.size < opt.minYears) continue;
    const moves: number[] = [];
    const chgs: number[] = [];
    let up = 0;
    const perYear: YearCell[] = [];
    for (const year of [...byYear.keys()].sort((a, b) => a - b)) {
      const y = byYear.get(year)!;
      for (const v of y.moves) {
        moves.push(Math.abs(v));
        if (v >= 0) up += 1;
      }
      chgs.push(...y.chgs);
      const combined = y.chgs.length ? (y.chgs.reduce((acc, c) => acc * (1 + c / 100), 1) - 1) * 100 : null;
      perYear.push({ year, move: mean(y.moves.map(Math.abs)) as number, chg: combined });
    }
    rows.push({
      stock: st,
      samples: moves.length,
      years: byYear.size,
      ge30: moves.filter((v) => v >= GREEN).length,
      ge20: moves.filter((v) => v >= ORANGE).length,
      up,
      medMove: median(moves),
      avgMove: mean(moves),
      avgChg: mean(chgs),
      win: chgs.filter((c) => c > 0).length,
      chgSamples: chgs.length,
      perYear,
    });
  }
  return rows;
}

export type SortKey = "hit30" | "median" | "gain" | "win";
export const SORT_LABELS: Record<SortKey, string> = {
  hit30: "Most 30%+ months",
  median: "Biggest median range",
  gain: "Best average gain",
  win: "Most up months",
};

function sortValue(r: BacktestRow, key: SortKey): number {
  switch (key) {
    case "hit30":
      return r.samples ? r.ge30 / r.samples : -1;
    case "median":
      return r.medMove ?? -1;
    case "gain":
      return r.avgChg ?? -1e9;
    case "win":
      return r.chgSamples ? r.win / r.chgSamples : -1;
  }
}

/** Best first by `key` (ties: median range, then more years); strong / leading sector stocks first when `tagsFirst`. */
export function rankBacktest(rows: BacktestRow[], key: SortKey, tagsFirst: boolean): BacktestRow[] {
  return [...rows].sort((a, b) => {
    if (tagsFirst && isTagged(a.stock) !== isTagged(b.stock)) return isTagged(a.stock) ? -1 : 1;
    const d = sortValue(b, key) - sortValue(a, key);
    if (Math.abs(d) > 1e-9) return d;
    const m = (b.medMove ?? -1) - (a.medMove ?? -1);
    if (Math.abs(m) > 1e-9) return m;
    return b.years - a.years;
  });
}

export type CurrentSort = "move" | "gain";

/** Stocks with a value for the month in progress, best first (strong / leading sector stocks first when `tagsFirst`). */
export function rankCurrent(file: RMFile, key: CurrentSort, tagsFirst: boolean): RMStock[] {
  const v = (s: RMStock) => (key === "move" ? s.cur?.pct ?? -1 : s.cur?.chg ?? -1e9);
  return file.stocks
    .filter((s) => s.cur && s.cur.pct != null)
    .sort((a, b) => {
      if (tagsFirst && isTagged(a) !== isTagged(b)) return isTagged(a) ? -1 : 1;
      return v(b) - v(a);
    });
}

/** The first and last year any stock has data for. */
export function yearSpan(file: RMFile): { first: number; last: number } {
  let first = file.current.year;
  for (const s of file.stocks) if (s.f != null) first = Math.min(first, Math.floor(s.f / 100));
  return { first, last: file.current.year };
}

export function levelClass(v: number | null | undefined): string {
  if (v == null) return "";
  const a = Math.abs(v);
  return a >= GREEN ? "rm-green" : a >= ORANGE ? "rm-orange" : "rm-plain";
}
