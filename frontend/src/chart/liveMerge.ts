import { periodStart, samePeriod } from "./chartDatafeed";
import type { OHLCBar, Timeframe } from "./chartTypes";
import type { LiveCandle, LiveCandlesByTimeframe } from "./useLiveChart";

// Live engine (backend/live/candle_builder.py) only builds these five
// timeframes — 1m/5m/30m/4H have no live candle to merge, so the chart
// simply never receives live updates for them (still shows historical
// data as before).
export const LIVE_TIMEFRAME_KEY: Partial<Record<Timeframe, string>> = {
  "15m": "15m", "1H": "1H", "1D": "1D", "1W": "1W", "1M": "1M",
};

/**
 * One bar for the current, still-forming period. When the fetched series
 * already has a bar for this period, that bar is authoritative for the
 * period's open and for the high/low reached BEFORE the live feed
 * subscribed — the tick only contributes the latest close (and its
 * cumulative volume), and can extend the high/low.
 */
export function sameperiodBar(last: OHLCBar | undefined, live: LiveCandle, samePeriod: boolean): OHLCBar {
  if (!samePeriod || !last) {
    return { time: live.time, open: live.open, high: live.high, low: live.low, close: live.close, volume: live.volume };
  }
  return {
    time: last.time,
    open: last.open,
    high: Math.max(last.high, live.high, live.close),
    low: Math.min(last.low, live.low, live.close),
    close: live.close,
    volume: Math.max(last.volume ?? 0, live.volume),
  };
}

/** `bars` with the live candle of `timeframe` folded in (only the last bar moves, or one new bar is added); null when
 * there is nothing to merge - no live candle for this timeframe, or one older than the chart's last bar. */
export function mergeLive(bars: OHLCBar[], candles: LiveCandlesByTimeframe | null, timeframe: Timeframe): OHLCBar[] | null {
  const key = LIVE_TIMEFRAME_KEY[timeframe];
  const live = key && candles ? candles[key] : undefined;
  if (!live || !bars.length) return null;
  const last = bars[bars.length - 1];
  const same = samePeriod(last.time, live.time, timeframe);
  if (!same && live.time < last.time) return null;
  const bar = sameperiodBar(last, live, same);
  return same ? [...bars.slice(0, -1), bar] : [...bars, { ...bar, time: periodStart(live.time, timeframe) }];
}
