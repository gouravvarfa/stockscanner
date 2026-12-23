export type Timeframe = "1m" | "5m" | "15m" | "30m" | "1H" | "4H" | "1D" | "1W" | "1M";

export const TIMEFRAMES: Timeframe[] = ["1m", "5m", "15m", "30m", "1H", "4H", "1D", "1W", "1M"];

/** Market Weather charts (2026-12-20): world / India / sector indices from the end-of-day files only ("@SPX", "@NIFTY",
 *  "@S_PHARMA") - no API, no live feed, no intraday. */
export const isEodOnly = (symbol: string | null | undefined): boolean => !!symbol && symbol.startsWith("@");
export const EOD_TIMEFRAMES: Timeframe[] = ["1D", "1W", "1M"];

export interface OHLCBar {
  /** Unix seconds (UTC) — matches lightweight-charts' UTCTimestamp. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface IndicatorSettings {
  rsi: boolean;
  rsiPeriod: number;
  rsiUpper: number;
  rsiLower: number;
  bollinger: boolean;
  bollingerPeriod: number;
  bollingerMultiplier: number;
  volume: boolean;
  /** eclipses, Amavasya / Purnima, sign changes, retrograde / direct (23 Dec 2026) */
  astro?: boolean;
}

export const DEFAULT_INDICATOR_SETTINGS: IndicatorSettings = {
  rsi: true,
  rsiPeriod: 14,
  rsiUpper: 60,
  rsiLower: 40,
  bollinger: false,
  bollingerPeriod: 20,
  bollingerMultiplier: 2,
  volume: true,
};

export type ChartDataStatus = "loading" | "ready" | "empty" | "error";

/** Scanner-derived context shown in the chart panel header — display only, never fed back into strategy logic. */
/**
 * The exact Cup structure the backend detector selected
 * (backend/strategies/cup.py detect_cup) — drawn on the chart as-is, never
 * re-derived in the frontend, so the markers always match what the scanner
 * actually reported. Dates are the backend's monthly period-end ISO dates.
 */
/** A Fibonacci retracement to draw on the price chart (2026-11-23): from the swing low (100%) to the swing high (0%). */
export interface FibonacciLevels {
  low: number;
  high: number;
  /** swing dates (YYYY-MM-DD): the levels are drawn from the earlier swing point to the latest bar */
  low_date?: string;
  high_date?: string;
  /** 3-5 Drive lows (YYYY-MM-DD) - green arrows under those candles */
  drive_dates?: string[];
  /** false = draw only the drive arrows, no Fibonacci levels (no real 78% pullback) */
  levels?: boolean;
}

export interface CupStructure {
  trend_start_date?: string | null;
  trend_start_price?: number | null;
  left_rim_date: string | null;
  left_rim_price: number | null;
  cup_bottom_date: string | null;
  cup_bottom_price: number | null;
  right_rim_date?: string | null;
  right_rim_price?: number | null;
  breakout_level: number | null;
  breakout_date?: string | null;
  handle_start_date?: string | null;
  handle_end_date?: string | null;
  handle_low_price?: number | null;
}

export interface ChartSignalContext {
  strategy: string;
  /** shown instead of the symbol in the chart header (Market Weather: "S&P 500" for "@SPX") */
  title?: string;
  daily_rsi: number | null;
  weekly_rsi: number | null;
  monthly_rsi: number | null;
  signal_date: string | null;
  divergence_timeframe?: string | null;
  explanation?: string;
  cupStructure?: CupStructure | null;
  fibonacci?: FibonacciLevels | null;
  /** Indicators the opening page wants switched on (e.g. Weekly Sectors: RSI, volume and Bollinger Bands). */
  indicators?: Partial<IndicatorSettings>;
  /** The timeframe to open on (e.g. One Red scanner: the candle the setup is on). */
  timeframe?: Timeframe;
  /** Open straight in the side-by-side view on these timeframes (Minor GFS: daily, hourly, 15-minute). */
  multi?: Timeframe[];
}

export interface ChartState {
  isOpen: boolean;
  symbol: string | null;
  isMaximized: boolean;
  signalContext: ChartSignalContext | null;
}
