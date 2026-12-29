import { api } from "../services/api";
import { isEodOnly, type OHLCBar, type Timeframe } from "./chartTypes";
import { eodFetch } from "../hooks/useEodTick";

/**
 * symbol+timeframe -> bars, so switching back to an already-viewed
 * timeframe this session is instant instead of re-fetching every time.
 *
 * Bounded TTL (2026-09-28, ACC bug): 1D/1W/1M (and any live-updating
 * intraday timeframe) now show the CURRENT still-forming candle — a cache
 * entry with no expiry froze that chart at whatever it looked like the
 * first time it was opened this session, silently going further and
 * further out of date (missing every trading day since) even though the
 * backend itself was already returning fresh data on every request. A
 * short TTL keeps the "instant re-open" win for rapid tab/timeframe
 * switching while guaranteeing the chart re-fetches real data at least
 * this often.
 */
const CACHE_TTL_MS = 30_000;

interface CacheEntry {
  bars: OHLCBar[];
  fetchedAt: number;
}

const cache = new Map<string, CacheEntry>();

function cacheKey(symbol: string, timeframe: Timeframe): string {
  return `${symbol}:${timeframe}`;
}

/**
 * Fetches candles for exactly one symbol+timeframe from our own FastAPI
 * chart endpoint (never TradingView, never a second market-data system).
 * Guards against out-of-order responses when the caller fires a new
 * request (symbol/timeframe change) before a prior one resolves — the
 * caller is responsible for passing a fresh AbortController per request.
 */
export async function fetchCandles(
  symbol: string,
  timeframe: Timeframe,
  signal?: AbortSignal,
  longHistory = false,
): Promise<OHLCBar[]> {
  // A separate cache key for the long-history variant — the normal
  // (short-window) and Cup's long-window candles for the same
  // symbol+timeframe are genuinely different data, never interchangeable.
  const key = longHistory ? `${cacheKey(symbol, timeframe)}:long` : cacheKey(symbol, timeframe);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.bars;
  }

  // Daily / weekly / monthly come first from the end-of-day files the site ships for the listed stocks (2026-11-23,
  // user: charts opened slowly through Render + Angel One); anything else, or a stock without a file, uses the API.
  // 2026-12-20 (owner: "chart turant open hone chahiye, abhi 4 5 sec lagte hai"): most stocks have no file, and the
  // file lookup used to finish (GitHub 404, then the site) before the API was even asked. Now both start together; a
  // file found wins and the API request is cancelled.
  let api_: Promise<OHLCBar[]> | null = null;
  const apiAbort = new AbortController();
  signal?.addEventListener("abort", () => apiAbort.abort());
  const askApi = () => (api_ ??= api.getChartCandles(symbol, timeframe, apiAbort.signal, longHistory).then((r) => r.candles));
  // "FUT:RELIANCE" / "MCX:GOLD" (2026-12-24 / 12-28): futures come from the API only, there is no end-of-day file
  if ((timeframe === "1D" || timeframe === "1W" || timeframe === "1M") && !symbol.includes(":")) {
    const known = eodKnown.get(symbol);
    if (known !== true && !isEodOnly(symbol)) askApi().catch(() => undefined);
    const eodBars = known === false ? null : await eodCandles(symbol, timeframe);
    if (eodBars && eodBars.length) {
      apiAbort.abort();
      cache.set(key, { bars: eodBars, fetchedAt: Date.now() });
      return eodBars;
    }
  }
  if (isEodOnly(symbol)) return []; // a Market Weather index: only its end-of-day file, never the API
  const bars = await askApi();
  if (bars.length) cache.set(key, { bars, fetchedAt: Date.now() }); // an empty answer is never kept: the next open asks again
  return bars;
}

export function clearChartCache(symbol?: string): void {
  if (!symbol) {
    cache.clear();
    return;
  }
  for (const key of Array.from(cache.keys())) {
    if (key.startsWith(`${symbol}:`)) {
      cache.delete(key);
    }
  }
}

type EodRow = [number, number, number, number, number, number];
type EodFile = { daily: EodRow[]; monthly: EodRow[] } | null;
// 2026-12-08: no longer kept for the whole session - a tab left open over the evening job kept showing the old file.
const EOD_FILE_TTL_MS = 10 * 60_000;
const eodFiles = new Map<string, { file: Promise<EodFile>; at: number }>();
/** Whether a stock has an end-of-day candle file (learned on first look) - one without goes straight to the API next time. */
const eodKnown = new Map<string, boolean>();

function toBars(rows: EodRow[]): OHLCBar[] {
  return rows.map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume }));
}

/** Weekly candles (week starting Monday) from daily ones. */
function weekly(daily: OHLCBar[]): OHLCBar[] {
  const out: OHLCBar[] = [];
  for (const b of daily) {
    const d = new Date(b.time * 1000);
    const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)) / 1000;
    const last = out[out.length - 1];
    if (last && last.time === monday) {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
      last.volume = (last.volume ?? 0) + (b.volume ?? 0);
    } else {
      out.push({ time: monday, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
    }
  }
  return out;
}

function eodFile(symbol: string): Promise<EodFile> {
  const hit = eodFiles.get(symbol);
  if (hit && Date.now() - hit.at < EOD_FILE_TTL_MS) return hit.file;
  // "@" stays as it is: Market Weather files are "@SPX.json" and a static host may not decode "%40" in a path
  const file: Promise<EodFile> = eodFetch(`candles/${encodeURIComponent(symbol).replace(/%40/g, "@")}.json?t=${Date.now()}`, { cache: "no-cache" }, true)
    .then((r) => (r.ok && !(r.headers?.get("content-type") ?? "").includes("html") ? r.json() : null))
    .catch(() => null)
    .then((f: EodFile) => { eodKnown.set(symbol, !!f); return f; });
  eodFiles.set(symbol, { file, at: Date.now() });
  return file;
}

async function eodCandles(symbol: string, timeframe: Timeframe): Promise<OHLCBar[] | null> {
  const data = await eodFile(symbol);
  if (!data) return null;
  if (timeframe === "1M") return toBars(data.monthly);
  const daily = toBars(data.daily);
  return timeframe === "1W" ? weekly(daily) : daily;
}

/** Today in IST as the bar-time convention (that date's 00:00 UTC, seconds), and whether NSE has opened today. */
export function istToday(now: Date = new Date()): { time: number; open: boolean } {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const time = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) / 1000;
  const weekday = ist.getUTCDay() >= 1 && ist.getUTCDay() <= 5;
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return { time, open: weekday && minutes >= 9 * 60 + 15 };
}

/** Start of the week (Monday) / month (the 1st) / day holding `time` - the end-of-day bars' convention. */
export function periodStart(time: number, timeframe: Timeframe): number {
  const d = new Date(time * 1000);
  if (timeframe === "1W") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)) / 1000;
  if (timeframe === "1M") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
  return time;
}

/** Whether two bar times are the same week / month (any label inside it) - or exactly equal on other timeframes. */
export function samePeriod(a: number, b: number, timeframe: Timeframe): boolean {
  if (timeframe === "1W" || timeframe === "1M") return periodStart(a, timeframe) === periodStart(b, timeframe);
  return a === b;
}

/** Bars with one newer DAILY bar folded in: a new day on 1D, the current week's / month's bar extended on 1W / 1M. */
export function withDay(bars: OHLCBar[], timeframe: Timeframe, day: OHLCBar): OHLCBar[] {
  const period = periodStart(day.time, timeframe);
  const last = bars[bars.length - 1];
  if (last && samePeriod(last.time, day.time, timeframe) && timeframe !== "1D") {
    return [...bars.slice(0, -1), {
      time: last.time, open: last.open, high: Math.max(last.high, day.high), low: Math.min(last.low, day.low),
      close: day.close, volume: (last.volume ?? 0) + (day.volume ?? 0),
    }];
  }
  if (!last || last.time < period) return [...bars, { ...day, time: period }];
  if (last.time > period) return bars;
  if (timeframe === "1D") return [...bars.slice(0, -1), { ...day }];
  return [...bars.slice(0, -1), {
    time: last.time, open: last.open, high: Math.max(last.high, day.high), low: Math.min(last.low, day.low),
    close: day.close, volume: (last.volume ?? 0) + (day.volume ?? 0),
  }];
}

/**
 * The end-of-day files are built after the close, so in market hours they stop at the previous session: the chart
 * had no real candle for today (only the live feed's slice since it subscribed - wrong open/high/low, or nothing at
 * all without a live connection). This fetches today's daily candle from the API and returns the bars with it folded
 * in; null when there is nothing to add (no end-of-day file, already up to date, market not open yet).
 */
export async function fetchTodayFill(symbol: string, timeframe: Timeframe, signal?: AbortSignal, now: Date = new Date()): Promise<OHLCBar[] | null> {
  if (timeframe !== "1D" && timeframe !== "1W" && timeframe !== "1M") return null;
  if (isEodOnly(symbol) || symbol.includes(":")) return null;
  const today = istToday(now);
  if (!today.open) return null;
  const data = await eodFile(symbol);
  if (!data || !data.daily.length) return null;
  const lastEod = data.daily[data.daily.length - 1][0];
  if (lastEod >= today.time) return null;
  const res = await api.getChartCandles(symbol, "1D", signal);
  const day = res.candles[res.candles.length - 1];
  if (!day || day.time !== today.time) return null;
  const bars = await eodCandles(symbol, timeframe);
  if (!bars || !bars.length) return null;
  const filled = withDay(bars, timeframe, day);
  cache.set(cacheKey(symbol, timeframe), { bars: filled, fetchedAt: Date.now() });
  return filled;
}

/** fetchTodayFill, asked once more a few seconds later when the call fails (2026-12-29): while Render restarts into a
 *  deploy it answers with errors for a minute, and the chart then kept only the live feed's slice of today - open =
 *  high at the first tick (Laurus Labs 1D on the owner's screen). */
export async function fetchTodayFillRetry(symbol: string, timeframe: Timeframe, signal?: AbortSignal, waitMs = 8000): Promise<OHLCBar[] | null> {
  try {
    return await fetchTodayFill(symbol, timeframe, signal);
  } catch (e) {
    if (signal?.aborted) throw e;
    await new Promise((r) => setTimeout(r, waitMs));
    if (signal?.aborted) return null;
    return fetchTodayFill(symbol, timeframe, signal);
  }
}
