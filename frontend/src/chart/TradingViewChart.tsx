import { useEffect, useMemo, useRef, useState } from "react";
import { fetchCandles, fetchTodayFill, periodStart, samePeriod } from "./chartDatafeed";
import { IndicatorsMenu } from "./IndicatorsMenu";
import { OHLCReadout, fmtVolume } from "./OHLCReadout";
import { TimeframeSelector } from "./TimeframeSelector";
import { DEFAULT_INDICATOR_SETTINGS, EOD_TIMEFRAMES, isEodOnly, type ChartDataStatus, type ChartSignalContext, type IndicatorSettings, type OHLCBar, type Timeframe } from "./chartTypes";
import { useTradingViewChart, type ChartSeriesType } from "./useTradingViewChart";
import { useLiveChart, type LiveCandle } from "./useLiveChart";
import { MultiTimeframeView } from "./MultiTimeframeView";
import { PositionTool } from "./PositionTool";
import { DrawingTools } from "./DrawingTools";
import { NiftyMovers, NIFTY_SYMBOLS } from "./NiftyMovers";
import { INDICATOR_PREFS_STORAGE_KEY } from "./chartConfig";

// Live engine (backend/live/candle_builder.py) only builds these five
// timeframes — 1m/5m/30m/4H have no live candle to merge, so the chart
// simply never receives live updates for them (still shows historical
// data as before).
const LIVE_TIMEFRAME_KEY: Partial<Record<Timeframe, string>> = {
  "15m": "15m", "1H": "1H", "1D": "1D", "1W": "1W", "1M": "1M",
};

export interface TradingViewChartProps {
  symbol: string;
  signalContext: ChartSignalContext | null;
  isMaximized: boolean;
  onToggleMaximize: () => void;
  onClose: () => void;
  /** false: indicator changes stay on this chart only (an embedded chart that asks for its own set) */
  persistIndicators?: boolean;
}

function loadIndicatorPrefs(): IndicatorSettings {
  try {
    const raw = localStorage.getItem(INDICATOR_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_INDICATOR_SETTINGS;
    return { ...DEFAULT_INDICATOR_SETTINGS, ...(JSON.parse(raw) as Partial<IndicatorSettings>), astro: false }; // astro lines live on the Panchang chart only
  } catch {
    return DEFAULT_INDICATOR_SETTINGS;
  }
}

function fmtRsi(value: number | null | undefined): string {
  return value === null || value === undefined || Number.isNaN(value) ? "—" : value.toFixed(1);
}

const INTRADAY = new Set<Timeframe>(["1m", "5m", "15m", "30m", "1H", "4H"]);

/**
 * One bar for the current, still-forming period. When the fetched series
 * already has a bar for this period, that bar is authoritative for the
 * period's open and for the high/low reached BEFORE the live feed
 * subscribed — the tick only contributes the latest close (and its
 * cumulative volume), and can extend the high/low.
 */
function sameperiodBar(last: OHLCBar | undefined, live: LiveCandle, samePeriod: boolean): OHLCBar {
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

/** Hovered bar's date (and time, on intraday) for the legend. Bar times are UTC-labelled wall-clock. */
function fmtLegendTime(seconds: number, timeframe: Timeframe): string {
  const d = new Date(seconds * 1000);
  const opts: Intl.DateTimeFormatOptions = timeframe === "1M"
    ? { month: "short", year: "numeric", timeZone: "UTC" }
    : { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" };
  if (INTRADAY.has(timeframe)) Object.assign(opts, { hour: "2-digit", minute: "2-digit", hour12: false });
  return d.toLocaleString("en-IN", opts);
}

/** Only the signal-context values that actually exist — no rows of "—". */
function signalContextItems(ctx: ChartSignalContext | null): Array<[string, string]> {
  if (!ctx) return [];
  const items: Array<[string, string]> = [];
  if (ctx.daily_rsi != null) items.push(["Daily RSI", fmtRsi(ctx.daily_rsi)]);
  if (ctx.weekly_rsi != null) items.push(["Weekly RSI", fmtRsi(ctx.weekly_rsi)]);
  if (ctx.monthly_rsi != null) items.push(["Monthly RSI", fmtRsi(ctx.monthly_rsi)]);
  if (ctx.divergence_timeframe) items.push(["Signal TF", ctx.divergence_timeframe]);
  if (ctx.signal_date) items.push(["Signal Date", new Date(ctx.signal_date).toLocaleDateString("en-IN")]);
  return items;
}

const iconProps = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, "aria-hidden": true } as const;
function CandlesIcon() {
  return (
    <svg {...iconProps}>
      <path d="M4.5 1.5v2M4.5 10.5v4M11.5 1.5v4M11.5 11.5v3" strokeLinecap="round" />
      <rect x="2.75" y="3.5" width="3.5" height="7" rx="0.75" />
      <rect x="9.75" y="5.5" width="3.5" height="6" rx="0.75" fill="currentColor" />
    </svg>
  );
}
function LineIcon() {
  return (
    <svg {...iconProps}>
      <path d="M1.5 12l4-4.5 3 2.5 6-7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function MultiIcon() {
  return (
    <svg {...iconProps}>
      <rect x="1.5" y="2.5" width="3.6" height="11" rx="0.8" />
      <rect x="6.2" y="2.5" width="3.6" height="11" rx="0.8" />
      <rect x="10.9" y="2.5" width="3.6" height="11" rx="0.8" />
    </svg>
  );
}
function FitIcon() {
  return (
    <svg {...iconProps}>
      <path d="M1.5 5.5v-4h4M14.5 5.5v-4h-4M1.5 10.5v4h4M14.5 10.5v4h-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function TradingViewChart({ symbol, signalContext, isMaximized, onToggleMaximize, onClose, persistIndicators = true }: TradingViewChartProps) {
  // Cup Breakout is a MONTHLY detector — open its charts on 1M so the
  // structure markers land on the exact bars the detector used.
  const [timeframe, setTimeframe] = useState<Timeframe>(signalContext?.timeframe ?? (signalContext?.strategy === "CUP" ? "1M" : "1D"));
  // a page that names a timeframe (One Red scanner, 2026-12-19: "jis time frame ka one red hai by default ussi ka ho")
  // switches an already open chart to it too
  useEffect(() => { if (signalContext?.timeframe) setTimeframe(signalContext.timeframe); }, [signalContext]);
  const [chartType, setChartType] = useState<ChartSeriesType>("candles");
  // Daily + weekly + monthly side by side over the whole page (2026-12-20, owner: "sab me karna ... jab jab chart open
  // kare waha yah aaye", then "option hona chahiye na ki kholte hi open hojaye"): a button on every chart; a chart
  // always opens single
  // ... except where the signal asks for it (owner, 2026-12-21: Minor GFS / Minor Advanced GFS open "multi time frame
  // me uske according" - daily, hourly and 15-minute, the three its rules read)
  const [multi, setMulti] = useState(!!signalContext?.multi?.length);
  useEffect(() => { setMulti(!!signalContext?.multi?.length); }, [symbol, signalContext]);
  const [indicators, setIndicators] = useState<IndicatorSettings>(loadIndicatorPrefs);
  const [status, setStatus] = useState<ChartDataStatus>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const drawOpen = useRef<(() => void) | null>(null);
  // two-finger pinch on the chart zooms the chart, not the whole website (iPad Safari sends gesture* events)
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const stop = (e: Event) => e.preventDefault();
    const pinch = (e: TouchEvent) => { if (e.touches.length > 1) e.preventDefault(); };
    el.addEventListener("gesturestart", stop);
    el.addEventListener("gesturechange", stop);
    el.addEventListener("touchmove", pinch, { passive: false });
    return () => { el.removeEventListener("gesturestart", stop); el.removeEventListener("gesturechange", stop); el.removeEventListener("touchmove", pinch); };
  }, []);
  const requestIdRef = useRef(0);
  const barsRef = useRef<OHLCBar[]>([]);
  // Which symbol+timeframe barsRef currently holds — guards the live-merge
  // effect below against a real race: a live tick for the NEW symbol can
  // arrive over SSE before the new symbol's historical fetch resolves,
  // which would otherwise merge a live candle onto the PREVIOUS symbol's
  // (still in barsRef) bars — out of order, crashing lightweight-charts.
  const barsOwnerRef = useRef<string | null>(null);
  // Chart open -> live subscribe; chart close/unmount -> auto-unsubscribe
  // (see useLiveChart.ts's cleanup and backend/api/live.py's stream
  // lifetime) — the whole point of the 2026-09-25 "chart open flow" spec.
  const { liveCandles, status: liveStatus } = useLiveChart(symbol, !isEodOnly(symbol));
  const contextItems = signalContextItems(signalContext);

  // A page can ask for indicators when it opens the chart (Weekly Sectors turns on RSI, volume and Bollinger
  // Bands); they can still be switched off from the Indicators menu.
  useEffect(() => {
    const wanted = signalContext?.indicators;
    if (wanted) setIndicators((current) => ({ ...current, ...wanted }));
  }, [symbol, signalContext]);

  useEffect(() => {
    if (!persistIndicators || signalContext?.strategy === "Astro events") return; // the astro chart keeps its own simple set
    try {
      localStorage.setItem(INDICATOR_PREFS_STORAGE_KEY, JSON.stringify(indicators));
    } catch {
      // best-effort only
    }
  }, [indicators]);

  // no volume pane for a chart that has no volume at all (USD/INR, sector indices) - owner, 22 Dec ("Vol 0")
  const [noVolume, setNoVolume] = useState(false);
  const shownIndicators = useMemo(() => (noVolume && indicators.volume ? { ...indicators, volume: false } : indicators), [indicators, noVolume]);
  const { crosshair, setData, updateLast, fitContent, zoom, bollingerLatest, rsiLatest, paneTops, priceAt, yOf, lastClose, setInteractive, logicalAt, xOfLogical } = useTradingViewChart(containerRef, {
    indicators: shownIndicators, chartType, timeframe, cupStructure: signalContext?.cupStructure ?? null, fibonacci: signalContext?.fibonacci ?? null,
  });

  useEffect(() => {
    const controller = new AbortController();
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setStatus("loading");
    setErrorMessage(null);

    fetchCandles(symbol, timeframe, controller.signal, signalContext?.strategy === "CUP")
      .then((bars) => {
        if (requestIdRef.current !== requestId) return;
        if (bars.length === 0) {
          setStatus("empty");
          return;
        }
        barsRef.current = bars;
        barsOwnerRef.current = `${symbol}:${timeframe}`;
        setNoVolume(bars.length > 0 && bars.every((b) => !b.volume));
        setData(bars);
        setStatus("ready");
        // the end-of-day file stops at the previous session: add today's real candle (2026-12-08)
        fetchTodayFill(symbol, timeframe, controller.signal)
          .then((filled) => {
            if (!filled || requestIdRef.current !== requestId) return;
            const prev = barsRef.current;
            const tail = prev[prev.length - 1];
            const top = filled[filled.length - 1];
            // a live tick may already have extended this period: keep its close and the wider high/low
            const merged = tail && top && tail.time === top.time
              ? [...filled.slice(0, -1), { ...top, high: Math.max(top.high, tail.high), low: Math.min(top.low, tail.low) }]
              : filled;
            barsRef.current = merged;
            setData(merged, { fit: false });
          })
          .catch(() => undefined);
      })
      .catch((error: unknown) => {
        if (requestIdRef.current !== requestId || controller.signal.aborted) return;
        setStatus("error");
        setErrorMessage(error instanceof Error ? error.message : "Unable to load chart data.");
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, timeframe]);

  useEffect(() => {
    // LIVE candle merge (2026-09-25): updates only the CURRENT candle in
    // place — historical (completed) bars from fetchCandles() are never
    // touched, so this can never retroactively change a confirmed bar.
    const liveKey = LIVE_TIMEFRAME_KEY[timeframe];
    if (!liveKey || !liveCandles || barsRef.current.length === 0) return;
    // A live tick for a symbol/timeframe whose historical fetch hasn't
    // landed in barsRef yet (still holding the PREVIOUS chart's bars) must
    // be dropped, not merged — see barsOwnerRef's comment above.
    if (barsOwnerRef.current !== `${symbol}:${timeframe}`) return;
    const live = liveCandles[liveKey];
    if (!live) return;

    const bars = barsRef.current;
    const last = bars[bars.length - 1];
    // 2026-12-08: the live feed labels a week by its Friday and a month by its last day, the end-of-day bars by the
    // Monday / the 1st - compared by time alone, today's tick became a second, bogus weekly/monthly candle.
    const sameperiod = !!last && samePeriod(last.time, live.time, timeframe);
    // The live engine only sees ticks from the moment it SUBSCRIBED, so its
    // open/high/low cover just that slice of the period — the fetched bar
    // holds the real period open and the true high/low so far (verified
    // live 2026-09-28 on ABFRL: REST O 49.24 H 49.60 L 47.25 vs live
    // O 47.64 H 47.70 L 47.32). So take the period's open from the fetched
    // bar and extend its high/low, and take only close/volume from the tick.
    if (last && !sameperiod && live.time < last.time) return; // an older period than the chart's last bar: never merge
    const liveBar: OHLCBar = sameperiodBar(last, live, sameperiod);
    const merged = sameperiod ? [...bars.slice(0, -1), liveBar] : [...bars, { ...liveBar, time: periodStart(live.time, timeframe) }];
    barsRef.current = merged;
    updateLast(merged); // live tick: only the last candle moves (series.update), the view stays where the user left it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveCandles, timeframe]);

  return (
    <div className={isMaximized ? "chart-panel chart-panel-maximized" : "chart-panel"}>
      <div className="chart-panel-header">
        <div className="chart-panel-title">
          <strong>{signalContext?.title ?? symbol}</strong>
          {signalContext && <span className="chip chip-pass">{signalContext.strategy}</span>}
          {LIVE_TIMEFRAME_KEY[timeframe] && !isEodOnly(symbol) && (
            <span className={liveStatus === "CONNECTED" ? "chip chip-pass" : "chip"} title="Live Angel One connection status">
              {liveStatus === "CONNECTED" ? "● LIVE" : liveStatus === "RECONNECTING" ? "RECONNECTING…" : "LAST CLOSE"}
            </span>
          )}
        </div>
        <div className="chart-panel-actions">
          <button type="button" className="icon-button" aria-label={isMaximized ? "Restore" : "Maximize"} onClick={onToggleMaximize}>
            {isMaximized ? "⤡" : "⤢"}
          </button>
          <button type="button" className="icon-button" aria-label="Close chart" onClick={onClose}>
            ✕
          </button>
        </div>
      </div>

      {contextItems.length > 0 && (
        <div className="chart-signal-context">
          {contextItems.map(([label, value]) => (
            <span key={label}>{label} <strong>{value}</strong></span>
          ))}
        </div>
      )}

      <div className="chart-panel-body">
        <div className="chart-toolbar">
          <TimeframeSelector value={timeframe} onChange={setTimeframe} options={isEodOnly(symbol) ? EOD_TIMEFRAMES : undefined} />
          <div className="chart-toolbar-right">
            <div className="chart-type-toggle" role="group" aria-label="Chart type">
              <button
                type="button"
                title="Candles"
                aria-label="Candles"
                aria-pressed={chartType === "candles"}
                className={chartType === "candles" ? "chart-toolbar-btn chart-icon-btn active" : "chart-toolbar-btn chart-icon-btn"}
                onClick={() => setChartType("candles")}
              >
                <CandlesIcon />
              </button>
              <button
                type="button"
                title="Line"
                aria-label="Line"
                aria-pressed={chartType === "line"}
                className={chartType === "line" ? "chart-toolbar-btn chart-icon-btn active" : "chart-toolbar-btn chart-icon-btn"}
                onClick={() => setChartType("line")}
              >
                <LineIcon />
              </button>
            </div>
            <button type="button" className="chart-toolbar-btn mtf-btn" title="Daily, weekly and monthly side by side" onClick={() => setMulti(true)}>
              <MultiIcon /> D · W · M
            </button>
            <IndicatorsMenu value={indicators} onChange={setIndicators} />
            <button type="button" className="chart-toolbar-btn chart-icon-btn chart-zoom-btn" title="Zoom in" aria-label="Zoom in" onClick={() => zoom(0.7)}>+</button>
            <button type="button" className="chart-toolbar-btn chart-icon-btn chart-zoom-btn" title="Zoom out" aria-label="Zoom out" onClick={() => zoom(1.45)}>−</button>
            <button type="button" className="chart-toolbar-btn chart-icon-btn" title="Fit all bars" aria-label="Fit all bars" onClick={fitContent}>
              <FitIcon />
            </button>
          </div>
        </div>

        <div className="chart-canvas-wrap" ref={wrapRef}>
          {/* Price pane legend */}
          <div className="chart-legend-overlay">
            <span className="chart-legend-title">
              {signalContext?.title ?? symbol} <span className="muted">· {timeframe}</span>
              {crosshair && !crosshair.isLatest && <span className="muted"> · {fmtLegendTime(crosshair.time, timeframe)}</span>}
            </span>
            <OHLCReadout readout={crosshair} showVolume={!indicators.volume} />
            {indicators.bollinger && bollingerLatest && (
              <span className="chart-indicator-legend">
                BB {indicators.bollingerPeriod} {indicators.bollingerMultiplier}{" "}
                <span className="bb-upper-lower">{bollingerLatest.upper.toFixed(2)}</span>{" "}
                <span className="bb-mid">{bollingerLatest.middle.toFixed(2)}</span>{" "}
                <span className="bb-upper-lower">{bollingerLatest.lower.toFixed(2)}</span>
              </span>
            )}
          </div>
          {/* In-pane legends: each indicator's name/value sits inside its own pane. */}
          {indicators.volume && paneTops.volume !== null && (
            <div className="chart-pane-legend" style={{ top: paneTops.volume + 4 }}>
              Vol <strong>{fmtVolume(crosshair?.volume ?? null)}</strong>
            </div>
          )}
          {indicators.rsi && paneTops.rsi !== null && (
            <div className="chart-pane-legend" style={{ top: paneTops.rsi + 4 }}>
              RSI {indicators.rsiPeriod} <strong className="rsi-value">{fmtRsi(crosshair?.rsi ?? rsiLatest)}</strong>
              {(() => {
                const v = crosshair?.rsi ?? rsiLatest;
                if (v == null) return null;
                return v >= indicators.rsiUpper ? <span className="rsi-tag rsi-tag-strong">strong</span>
                  : v <= indicators.rsiLower ? <span className="rsi-tag rsi-tag-weak">weak</span> : null;
              })()}
            </div>
          )}
          <div ref={containerRef} className="chart-canvas-el" />
          {status === "ready" && !multi && (
            <>
              <DrawingTools symbol={symbol} geom={{ priceAt, yOf, lastClose, setInteractive, logicalAt, xOfLogical }} wrapRef={wrapRef}
                menuSlot={(fn) => { drawOpen.current = fn; }} />
              <PositionTool symbol={symbol} geom={{ priceAt, yOf, lastClose, setInteractive, logicalAt, xOfLogical }} wrapRef={wrapRef} />
            </>
          )}
          {multi && (
            <MultiTimeframeView symbol={symbol} title={signalContext?.title ?? symbol} indicators={indicators} onIndicators={setIndicators}
              timeframes={signalContext?.multi} note={signalContext?.multi?.length ? signalContext.explanation : undefined}
              onBack={() => setMulti(false)} onClose={onClose} />
          )}

          {status !== "ready" && (
            <div className="chart-status-overlay">
              {status === "loading" && <p><span className="chart-spin" aria-hidden="true" />Loading {symbol} — {timeframe}…</p>}
              {status === "empty" && <p>No historical data available for {symbol} on {timeframe}.</p>}
              {status === "error" && (
                <>
                  <p><strong>{errorMessage ?? "Unable to load chart data."}</strong></p>
                  <p className="chart-status-sub">Angel One may be rate-limited, disconnected, or this symbol/timeframe is unsupported.</p>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      {NIFTY_SYMBOLS.has(symbol.toUpperCase()) && !multi && <NiftyMovers />}
    </div>
  );
}
