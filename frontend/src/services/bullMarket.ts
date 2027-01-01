/**
 * Bull Market page (2027-01-01): the evening job's eod/bull_market.json (backend/eod/bull_market.py) - the three monthly
 * checks on Nifty 50 (all-time high, 20-month average, RSI 60), the past bull phases with their index / sector returns,
 * stock counts and leaders, and today's sectors and stocks on the same three checks.
 */
import { eodBust, eodFetch } from "../hooks/useEodTick";

export type Checks = { ath: boolean; ma: boolean; rsi: boolean };
export type CheckRow = {
  month: string;
  close: number;
  ath: number;
  ath_gap: number | null;
  ma20: number | null;
  ma_gap: number | null;
  rsi: number | null;
  checks: Checks;
  score: number;
};
export type IndexReturn = { name: string; group: "broad" | "sector"; return_pct: number };
export type Leader = { s: string; n: string | null; ind: string | null; from: number; to: number; return_pct: number };
export type PhaseStocks = { stocks: number; up: number; steps: Record<string, number>; median_pct: number; leaders: Leader[] };
export type Phase = {
  start: string;
  end: string | null;
  running: boolean;
  big: boolean;
  last: string;
  months: number;
  years: number;
  start_close: number;
  end_close: number;
  return_pct: number;
  start_rsi: number;
  max_rsi: number;
  pullbacks: number;
  below60_since: string | null;
  indices: IndexReturn[];
  sectors_up: { up: number; of: number };
  stocks: PhaseStocks | null;
};
export type SectorNow = CheckRow & { name: string; group: "broad" | "sector"; stale: boolean };
export type StockNow = {
  s: string;
  n: string | null;
  ind: string | null;
  fno: boolean;
  to: number;
  st: string | null;
  ld: string | null;
  since: string;
  close: number;
  ath: number;
  ath_gap: number | null;
  ma20: number | null;
  ma_gap: number | null;
  rsi: number | null;
  checks: Checks;
  score: number;
};
export type BullFile = {
  data_as_of: string;
  generated_at: string;
  rules: { rsi_bull: number; rsi_end: number; ma_months: number; min_months: number; min_return: number; phase_turnover_cr: number; now_turnover_cr: number; stock_data_from: string };
  nifty: { now: CheckRow; last_close: CheckRow; in_progress: boolean; history: { month: string; close: number; rsi: number | null; ma20: number | null; score: number; checks: Checks }[] };
  phases: Phase[];
  sectors_now: SectorNow[];
  strong_sectors: string[];
  leading_sectors: string[];
  stock_counts: Record<string, number>;
  stocks_now: StockNow[];
};

export async function fetchBullMarket(): Promise<BullFile> {
  const r = await eodFetch(`bull_market.json?${eodBust()}`, { cache: "no-cache" });
  if (!r.ok) throw new Error(r.status === 404 ? "The bull market file is not ready yet (it is built by the evening job)." : `HTTP ${r.status}`);
  return (await r.json()) as BullFile;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12" -> "Dec 2026" */
export function monthLabel(ym: string | null | undefined): string {
  if (!ym) return "—";
  const [y, m] = ym.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/** The status line for a score of 0-3 checks. */
export function verdict(score: number): { label: string; tone: "bull" | "near" | "no" } {
  if (score >= 3) return { label: "Bull market", tone: "bull" };
  if (score === 2) return { label: "Close — 2 of 3 checks", tone: "near" };
  return { label: "Not a bull market", tone: "no" };
}

/** Big phases only (the running one too when it has become big); newest last. */
export const bigPhases = (f: BullFile) => f.phases.filter((p) => !p.running || p.big);
export const runningPhase = (f: BullFile) => f.phases.find((p) => p.running) ?? null;
