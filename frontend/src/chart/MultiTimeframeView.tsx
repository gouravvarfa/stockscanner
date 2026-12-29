import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { clearChartCache, fetchCandles, fetchTodayFillRetry } from "./chartDatafeed";
import { OHLCReadout, fmtVolume } from "./OHLCReadout";
import { IndicatorsMenu } from "./IndicatorsMenu";
import { EOD_TIMEFRAMES, TIMEFRAMES, isEodOnly, type ChartDataStatus, type IndicatorSettings, type Timeframe } from "./chartTypes";
import { useTradingViewChart } from "./useTradingViewChart";
import { useLiveChart } from "./useLiveChart";
import { mergeLive } from "./liveMerge";
import type { OHLCBar } from "./chartTypes";

/**
 * Daily, weekly and monthly side by side over the whole page (2026-12-20, owner: "jab chart open kare tab ki daily
 * weekly monthly parallely ek me dikhe esa option jo ki poore page par cover ho", with a three-pane 1D / 1W / 1M
 * reference). Each pane is its own chart with the RSI pane (60 / 40 lines) and the indicators chosen in the main chart;
 * volume in its own pane under the price. Same data as the main chart (end-of-day files, then the API).
 */

// the three panes open on daily / weekly / monthly; each can be switched to any timeframe (owner: "15 minute hai hourly
// hai wah hmm choose kar sake") - an index from the end-of-day files ("@SPX") only has 1D / 1W / 1M
const DEFAULT_TFS: Timeframe[] = ["1D", "1W", "1M"];
const TF_NAME: Record<Timeframe, string> = { "1m": "1 min", "5m": "5 min", "15m": "15 min", "30m": "30 min", "1H": "1 hour", "4H": "4 hour", "1D": "Daily", "1W": "Weekly", "1M": "Monthly" };

// bars in view when a pane opens: about 7 months of days, 3 years of weeks, every month
const VISIBLE: Partial<Record<Timeframe, number>> = { "1m": 150, "5m": 150, "15m": 150, "30m": 150, "1H": 150, "4H": 150, "1D": 150, "1W": 156 };

/** One chart pane. Futures Charts (2026-12-28) reuses it with its own stock picker in the strip (`head`), live candles
 * (`live`) and a callback when the pane's timeframe changes (`onTf`). */
export function Pane({ symbol, title, start, indicators, head, live, onTf }: {
  symbol: string; title: string; start: Timeframe; indicators: IndicatorSettings; head?: ReactNode; live?: boolean; onTf?: (tf: Timeframe) => void;
}) {
  const [tf, setTfState] = useState<Timeframe>(start);
  const setTf = (t: Timeframe) => { setTfState(t); onTf?.(t); };
  const barsRef = useRef<{ key: string; bars: OHLCBar[] }>({ key: "", bars: [] });
  const label = TF_NAME[tf];
  const options = isEodOnly(symbol) ? EOD_TIMEFRAMES : TIMEFRAMES;
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<ChartDataStatus>("loading");
  // candles come from Angel One through the server and now and then fail or come back empty: the pane tries again by
  // itself (3 s, 6 s, 12 s ... at most 30 s apart) until it loads (owner, 2026-12-21: "auto wah khud ho nhi khula toh")
  const [attempt, setAttempt] = useState(0);
  const { crosshair, setData, updateLast, showLast, fitContent, zoom, rsiLatest, paneTops } = useTradingViewChart(containerRef, { indicators, chartType: "candles", timeframe: tf });
  const { liveCandles } = useLiveChart(symbol, !!live && !isEodOnly(symbol));

  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    setStatus("loading");
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const retryLater = () => {
      retryTimer = setTimeout(() => { if (alive) { clearChartCache(symbol); setAttempt((a) => a + 1); } }, Math.min(30_000, 3000 * 2 ** attempt));
    };
    fetchCandles(symbol, tf, controller.signal)
      .then((bars) => {
        if (!alive) return;
        if (!bars.length) { setStatus("empty"); if (!isEodOnly(symbol)) retryLater(); return; }
        setData(bars);
        barsRef.current = { key: `${symbol}:${tf}`, bars };
        showLast(VISIBLE[tf] ?? bars.length);
        setStatus("ready");
        fetchTodayFillRetry(symbol, tf, controller.signal)
          .then((filled) => { if (alive && filled) { setData(filled, { fit: false }); barsRef.current = { key: `${symbol}:${tf}`, bars: filled }; } })
          .catch(() => undefined);
      })
      .catch(() => { if (alive && !controller.signal.aborted) { setStatus("error"); retryLater(); } });
    return () => { alive = false; clearTimeout(retryTimer); controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, tf, attempt]);

  // live ticks move the last candle only; a tick that arrives before this pane's own bars are in is dropped
  useEffect(() => {
    if (!live || barsRef.current.key !== `${symbol}:${tf}`) return;
    const merged = mergeLive(barsRef.current.bars, liveCandles, tf);
    if (!merged) return;
    barsRef.current = { key: barsRef.current.key, bars: merged };
    updateLast(merged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveCandles, tf, live, symbol]);

  const rsi = crosshair?.rsi ?? rsiLatest;
  return (
    <div className="mtf-pane">
      {/* owner, 23 Dec: the tools covered the RSI - title, timeframe and tools now sit in a strip above the chart */}
      <div className="mtf-pane-head">
        <span className="mtf-pane-title">{head ?? title}
          <select className="mtf-tf-select" value={tf} onChange={(e) => setTf(e.target.value as Timeframe)} aria-label="Timeframe of this chart">
            {options.map((o) => <option key={o} value={o}>{TF_NAME[o]}</option>)}
          </select>
        </span>
        <div className="mtf-pane-tools">
          <button type="button" className="chart-toolbar-btn" title="Zoom in" aria-label="Zoom in" onClick={() => zoom(0.7)}>+</button>
          <button type="button" className="chart-toolbar-btn" title="Zoom out" aria-label="Zoom out" onClick={() => zoom(1.45)}>−</button>
          <button type="button" className="chart-toolbar-btn" title="Last few months / years again" aria-label="Recent" onClick={() => showLast(VISIBLE[tf] ?? 100000)}>⟲</button>
          <button type="button" className="chart-toolbar-btn" title="Show every bar" aria-label="Fit" onClick={fitContent}>⤢</button>
        </div>
      </div>
      <div className="mtf-pane-body">
      <div className="chart-legend-overlay">
        <OHLCReadout readout={crosshair} showVolume={!indicators.volume} />
      </div>
      {indicators.volume && paneTops.volume !== null && (
        <div className="chart-pane-legend" style={{ top: paneTops.volume + 4 }}>
          Vol <strong>{fmtVolume(crosshair?.volume ?? null)}</strong>
        </div>
      )}
      {indicators.rsi && paneTops.rsi !== null && (
        <div className="chart-pane-legend" style={{ top: paneTops.rsi + 4 }}>
          RSI {indicators.rsiPeriod} <strong className="rsi-value">{rsi == null ? "—" : rsi.toFixed(1)}</strong>
          {rsi != null && rsi >= indicators.rsiUpper && <span className="rsi-tag rsi-tag-strong">strong</span>}
          {rsi != null && rsi <= indicators.rsiLower && <span className="rsi-tag rsi-tag-weak">weak</span>}
        </div>
      )}
      <div ref={containerRef} className="chart-canvas-el" />
      {status !== "ready" && (
        <div className="chart-status-overlay">
          <p>{status === "loading" ? `Loading ${label.toLowerCase()}…` : status === "empty" ? `No ${label.toLowerCase()} data yet - trying again…` : "Could not load - trying again…"}</p>
        </div>
      )}
      </div>
    </div>
  );
}

export function MultiTimeframeView({ symbol, title, indicators, onIndicators, onBack, onClose, timeframes, note }: {
  symbol: string; title: string; indicators: IndicatorSettings; onIndicators: (next: IndicatorSettings) => void; onBack: () => void; onClose: () => void;
  /** the panes' starting timeframes (default daily / weekly / monthly) */
  timeframes?: Timeframe[];
  /** a line under the title, e.g. the signal's RSI readings */
  note?: string;
}) {
  const tfs = timeframes?.length ? timeframes : DEFAULT_TFS;
  // the main chart's indicators (RSI length / 60-40 lines, Bollinger), changed here for all three panes and kept
  // for the single chart too
  // volume in its own pane under the price (owner, 2026-12-21: "chart me niche proper volume bhi show ho"), on by default
  // here; switched off from Indicators for these three panes only
  const [vol, setVol] = useState(true);
  const ind: IndicatorSettings = { ...indicators, volume: vol };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onBack(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onBack]);

  return createPortal(
    <div className="mtf-overlay" role="dialog" aria-label={`${title} daily, weekly and monthly`}>
      <div className="mtf-head">
        <strong>{title}</strong>
        <span className="mtf-sub">{note ?? "Three timeframes · pick each one from its menu · scroll to zoom, drag to move"}</span>
        <div className="mtf-actions">
          <IndicatorsMenu value={ind} onChange={(next) => { setVol(next.volume); onIndicators({ ...next, volume: indicators.volume }); }} />
          <button type="button" className="chart-toolbar-btn" onClick={onBack}>Single chart</button>
          <button type="button" className="icon-button" aria-label="Close chart" onClick={onClose}>✕</button>
        </div>
      </div>
      <div className="mtf-grid">
        {tfs.map((t, i) => <Pane key={`${symbol}-${i}-${t}`} symbol={symbol} title={title} start={t} indicators={ind} />)}
      </div>
    </div>,
    document.body,
  );
}
