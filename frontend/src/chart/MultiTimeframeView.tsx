import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fetchCandles, fetchTodayFill } from "./chartDatafeed";
import { OHLCReadout } from "./OHLCReadout";
import { IndicatorsMenu } from "./IndicatorsMenu";
import type { ChartDataStatus, IndicatorSettings, Timeframe } from "./chartTypes";
import { useTradingViewChart } from "./useTradingViewChart";

/**
 * Daily, weekly and monthly side by side over the whole page (2026-12-20, owner: "jab chart open kare tab ki daily
 * weekly monthly parallely ek me dikhe esa option jo ki poore page par cover ho", with a three-pane 1D / 1W / 1M
 * reference). Each pane is its own chart with the RSI pane (60 / 40 lines) and the indicators chosen in the main chart;
 * volume is left out to give the price room. Same data as the main chart (end-of-day files, then the API).
 */

const PANES: { tf: Timeframe; label: string }[] = [
  { tf: "1D", label: "Daily" },
  { tf: "1W", label: "Weekly" },
  { tf: "1M", label: "Monthly" },
];

// bars in view when a pane opens: about 7 months of days, 3 years of weeks, every month
const VISIBLE: Partial<Record<Timeframe, number>> = { "1D": 150, "1W": 156 };

function Pane({ symbol, title, tf, label, indicators }: { symbol: string; title: string; tf: Timeframe; label: string; indicators: IndicatorSettings }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<ChartDataStatus>("loading");
  const { crosshair, setData, showLast, fitContent, rsiLatest, paneTops } = useTradingViewChart(containerRef, { indicators, chartType: "candles", timeframe: tf });

  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    setStatus("loading");
    fetchCandles(symbol, tf, controller.signal)
      .then((bars) => {
        if (!alive) return;
        if (!bars.length) { setStatus("empty"); return; }
        setData(bars);
        showLast(VISIBLE[tf] ?? bars.length);
        setStatus("ready");
        fetchTodayFill(symbol, tf, controller.signal)
          .then((filled) => { if (alive && filled) setData(filled, { fit: false }); })
          .catch(() => undefined);
      })
      .catch(() => { if (alive && !controller.signal.aborted) setStatus("error"); });
    return () => { alive = false; controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, tf]);

  const rsi = crosshair?.rsi ?? rsiLatest;
  return (
    <div className="mtf-pane">
      <div className="chart-legend-overlay">
        <span className="chart-legend-title">{title} <span className="mtf-tf">{label}</span></span>
        <OHLCReadout readout={crosshair} showVolume={false} />
      </div>
      {indicators.rsi && paneTops.rsi !== null && (
        <div className="chart-pane-legend" style={{ top: paneTops.rsi + 4 }}>
          RSI {indicators.rsiPeriod} <strong className="rsi-value">{rsi == null ? "—" : rsi.toFixed(1)}</strong>
        </div>
      )}
      <div className="mtf-pane-tools">
        <button type="button" className="chart-toolbar-btn" title="Last few months / years again" onClick={() => showLast(VISIBLE[tf] ?? 100000)}>Recent</button>
        <button type="button" className="chart-toolbar-btn" title="Show every bar" onClick={fitContent}>Fit</button>
      </div>
      <div ref={containerRef} className="chart-canvas-el" />
      {status !== "ready" && (
        <div className="chart-status-overlay">
          <p>{status === "loading" ? `Loading ${label.toLowerCase()}…` : status === "empty" ? `No ${label.toLowerCase()} data.` : "Could not load this chart."}</p>
        </div>
      )}
    </div>
  );
}

export function MultiTimeframeView({ symbol, title, indicators, onIndicators, onBack, onClose }: {
  symbol: string; title: string; indicators: IndicatorSettings; onIndicators: (next: IndicatorSettings) => void; onBack: () => void; onClose: () => void;
}) {
  // the main chart's indicators (RSI length / 60-40 lines, Bollinger), changed here for all three panes and kept
  // for the single chart too; volume stays off to give the price room
  const ind: IndicatorSettings = { ...indicators, volume: false };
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
        <span className="mtf-sub">Daily · Weekly · Monthly · scroll to zoom, drag to move</span>
        <div className="mtf-actions">
          <IndicatorsMenu value={ind} onChange={(next) => onIndicators({ ...next, volume: indicators.volume })} />
          <button type="button" className="chart-toolbar-btn" onClick={onBack}>Single chart</button>
          <button type="button" className="icon-button" aria-label="Close chart" onClick={onClose}>✕</button>
        </div>
      </div>
      <div className="mtf-grid">
        {PANES.map((p) => <Pane key={p.tf} symbol={symbol} title={title} tf={p.tf} label={p.label} indicators={ind} />)}
      </div>
    </div>,
    document.body,
  );
}
