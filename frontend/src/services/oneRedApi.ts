const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { headers: { "Content-Type": "application/json" }, ...options });
  if (!res.ok) {
    let detail: string | undefined;
    try {
      const d = (JSON.parse(await res.text()) as { detail?: unknown }).detail;
      if (typeof d === "string") detail = d;
    } catch {
      // not JSON
    }
    throw new Error(detail ?? `API ${path} failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export type OneRedSymbol = "NIFTY" | "BANKNIFTY";
export type OneRedTimeframe = "1m" | "3m" | "5m" | "10m" | "15m" | "30m" | "1h" | "1d" | "1w";
export const TIMEFRAMES: { id: OneRedTimeframe; label: string }[] = [
  { id: "1m", label: "1 minute" }, { id: "3m", label: "3 minute" }, { id: "5m", label: "5 minute" }, { id: "10m", label: "10 minute" },
  { id: "15m", label: "15 minute" }, { id: "30m", label: "30 minute" }, { id: "1h", label: "1 hour" }, { id: "1d", label: "Daily" }, { id: "1w", label: "Weekly" },
];
export const isIntraday = (tf: OneRedTimeframe) => tf !== "1d" && tf !== "1w";

export interface OneRedSettings {
  min_greens: number; slippage: number; capital: number; risk_pct: number; margin_pct: number; lot_size: number | null; min_red_points: number;
}

export interface OneRedTrade {
  setup_time: string; red_high: number; red_low: number; entry_time: string; entry: number; stop: number; target: number; lots: number;
  exit_time: string | null; exit: number | null; reason: "TARGET" | "STOP_LOSS" | "15:15 EXIT" | "OPEN_AT_END";
  points: number; gross: number; costs: number; net: number; net_1lot: number;
}

export interface OneRedSummary {
  trades: number; wins: number; losses: number; win_rate: number | null; targets: number; stops: number; time_exits: number;
  points: number; avg_points: number | null; gross: number; costs: number; net: number; net_1lot: number;
  max_drawdown: number; max_drawdown_points: number; avg_lots: number | null;
}

export interface OneRedYear { year: number; trades: number; win_rate: number | null; points: number; net: number; net_1lot: number; max_drawdown: number }
export interface OneRedCompare extends Omit<OneRedYear, "year"> { timeframe: OneRedTimeframe }

export interface OneRedResult {
  symbol: OneRedSymbol; timeframe: OneRedTimeframe; from: string; to: string; generated_at: string; bars: number; skipped_small: number;
  params: OneRedSettings & { lot_size: number };
  summary: OneRedSummary; years: OneRedYear[]; compare: OneRedCompare[]; trades: OneRedTrade[];
}

export interface OneRedJob {
  id: string; symbol: OneRedSymbol; state: "running" | "done" | "error"; phase?: "downloading" | "testing"; done: number; total: number; error: string | null;
}

export const oneRedApi = {
  start: (symbol: OneRedSymbol, timeframe: OneRedTimeframe, from_date: string, to_date: string, s: OneRedSettings) =>
    request<OneRedJob>("/api/one-red/runs", { method: "POST", body: JSON.stringify({ symbol, timeframe, from_date, to_date, ...s }) }),
  job: (id: string) => request<OneRedJob>(`/api/one-red/runs/${id}`),
  result: (symbol: OneRedSymbol) => request<OneRedResult>(`/api/one-red/results/${symbol}`),
};

/** Trade list as CSV (Excel opens it). */
export function tradesCsv(r: OneRedResult): string {
  const head = ["Setup (red candle)", "Red high", "Red low", "Entry time", "Entry", "Stop", "Target", "Lots", "Exit time", "Exit", "Reason", "Points", "Gross Rs", "Costs Rs", "Net Rs", "Net Rs (1 lot)"];
  const rows = r.trades.map((t) => [t.setup_time, t.red_high, t.red_low, t.entry_time, t.entry, t.stop, t.target, t.lots, t.exit_time ?? "", t.exit ?? "", t.reason, t.points, t.gross, t.costs, t.net, t.net_1lot]);
  return [head, ...rows].map((row) => row.map((v) => (typeof v === "string" && v.includes(",") ? `"${v}"` : String(v))).join(",")).join("\n");
}

// ---- One Red on one stock (2026-12-19) ----------------------------------------------------------------------------

export type StockTf = "5m" | "15m" | "30m" | "1h" | "1d" | "1w";
export type RsiTf = "same" | StockTf | "1M";

/** RSI(14) of any timeframe must be between low and high at the red candle's close. */
export interface RsiRule { timeframe: RsiTf; low: number; high: number }

export interface StockRunSettings {
  timeframes: StockTf[]; rsi_rules: RsiRule[]; above_sma20: boolean; min_stop: boolean; min_stop_pcts: Partial<Record<StockTf, number>>;
  max_per_day: number | null; time_zones: boolean; capital: number; risk_pct: number; slippage_pct: number;
  /** "trail" = stock One Red; "index" = Nifty / Bank Nifty One Red (2+ greens, 2R target, futures lots) */
  rules: "trail" | "index"; index_slippage: number;
  /** green candles before the red: 1 or 2 */
  min_greens: number;
  entry_close?: boolean; exit_ema10?: boolean;
}

export interface StockTrade {
  symbol: string; setup_time: string; red_high: number; red_low: number; entry_time: string; entry: number; stop0: number;
  exit_time: string | null; exit: number | null; reason: "STOP" | "TRAIL" | "TARGET" | "15:15 EXIT" | "OPEN_AT_END"; levels: number; qty: number;
  gross: number; slippage: number; charges: Record<string, number>; net: number; r: number;
}

export interface StockSummary {
  trades: number; win_rate: number | null; avg_r: number | null; trail_exits: number; gross: number; slippage: number;
  charges: number; charges_by_type: Record<string, number>; net: number; max_drawdown: number; months_positive: number; months: number;
}

export interface StockPart { trades: number; win_rate: number | null; avg_r: number | null; net: number; max_drawdown: number }

/** One timeframe's line in the comparison table. */
export interface StockTfRow { timeframe: StockTf; from?: string; to?: string; bars?: number; summary?: StockSummary; error?: string }
export interface StockRunTable { symbol: string; generated_at: string; params: { rsi_rules: RsiRule[] }; runs: StockTfRow[] }

export interface StockResult {
  symbol: string; timeframe: StockTf; rules?: "trail" | "index"; lot_size?: number | null; from: string; to: string; bars: number; split_date: string;
  skipped: { capital: number; max_per_day: number };
  summary: StockSummary; halves: (StockPart & { half: string })[]; years: (StockPart & { year: number })[]; trades: StockTrade[];
  /** [time, open, high, low, close, sma20, rsi14] per candle */
  candles: [string, number, number, number, number, number | null, number | null][];
}

export const oneRedStockApi = {
  /** from_date null = the full history of each timeframe (3 years intraday, 15 years daily / weekly). */
  start: (symbol: string, from_date: string | null, to_date: string, s: StockRunSettings) =>
    request<OneRedJob>("/api/one-red/stock-runs", { method: "POST", body: JSON.stringify({ symbol, from_date, to_date, ...s }) }),
  job: (id: string) => request<OneRedJob & { label?: string }>(`/api/one-red/runs/${id}`),
  table: (id: string) => request<StockRunTable>(`/api/one-red/stock-results/${id}`),
  result: (id: string, tf: StockTf) => request<StockResult>(`/api/one-red/stock-results/${id}/${tf}`),
};

export function stockTradesCsv(r: StockResult): string {
  const head = ["Red candle", "Red high", "Red low", "Entry time", "Entry", "Stop", "Exit time", "Exit", "Reason", "Trail levels", "Qty", "R", "Gross Rs", "Slippage Rs", "Charges Rs", "Net Rs"];
  const rows = r.trades.map((t) => [t.setup_time, t.red_high, t.red_low, t.entry_time, t.entry, t.stop0, t.exit_time ?? "", t.exit ?? "", t.reason, t.levels, t.qty, t.r,
    Math.round(t.gross + t.slippage), Math.round(t.slippage), Math.round(Object.values(t.charges).reduce((a, b) => a + b, 0)), Math.round(t.net)]);
  return [head, ...rows].map((row) => row.join(",")).join("\n");
}
