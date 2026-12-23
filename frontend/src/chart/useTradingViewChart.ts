import { useEffect, useRef, useState } from "react";
import {
  BaselineSeries,
  LineType,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LineData,
  type SeriesMarker,
  type Time,
} from "lightweight-charts";
import {
  MAX_RSI_PANE_HEIGHT,
  MAX_VOLUME_PANE_HEIGHT,
  MIN_PRICE_PANE_HEIGHT,
  MIN_RSI_PANE_HEIGHT,
  MIN_VOLUME_PANE_HEIGHT,
  RSI_PANE_RATIO,
  VOLUME_PANE_RATIO,
} from "./chartConfig";
import { BandFill } from "./bandFill";
import { astroEvents, astroMarkers } from "./astroMarkers";
import { calculateBollingerBands, calculateRSI } from "./chartStudies";
import { getChartThemeColors } from "./chartTheme";
import type { CupStructure, FibonacciLevels, IndicatorSettings, OHLCBar } from "./chartTypes";

// professional candle colours (TradingView-like teal / red), same in light and dark
const CANDLE_UP = "#089981";
const CANDLE_DOWN = "#f23645";

export interface CrosshairReadout {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  prevClose: number | null; // previous bar's close — for change / change%
  volume: number | null;
  rsi: number | null; // RSI at this bar (null if RSI is off / not yet warmed up)
  isLatest: boolean; // true when showing the latest bar (not hovering)
}

/** Pixel offset of each indicator pane's top edge inside the chart container. */
export interface PaneTops {
  volume: number | null;
  rsi: number | null;
}

export interface BollingerLatest {
  upper: number;
  middle: number;
  lower: number;
}

export type ChartSeriesType = "candles" | "line";

const INTRADAY_TIMEFRAMES = new Set(["1m", "5m", "15m", "30m", "1H", "4H"]);

interface UseTradingViewChartOptions {
  indicators: IndicatorSettings;
  chartType?: ChartSeriesType;
  timeframe?: string;
  cupStructure?: CupStructure | null;
  fibonacci?: FibonacciLevels | null;
}

/**
 * Owns the lightweight-charts instance for its lifetime: creates it once,
 * wires up the candlestick series, and adds/removes the volume/Bollinger/
 * RSI panes as indicator settings change. Pure chart mechanics — knows
 * nothing about scanner data or the Angel One datafeed. Modeled on the
 * Trading Journal app's useTradingChart.ts (chart-mechanics hook kept
 * separate from data-fetching), minus its trade-marker/drawing-tool
 * features which don't apply here.
 */
export function useTradingViewChart(containerRef: React.RefObject<HTMLDivElement | null>, options: UseTradingViewChartOptions) {
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const closeLineSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const bbUpperRef = useRef<ISeriesApi<"Line"> | null>(null);
  const bbMiddleRef = useRef<ISeriesApi<"Line"> | null>(null);
  const bbLowerRef = useRef<ISeriesApi<"Line"> | null>(null);
  const rsiSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const rsiBandRef = useRef<ISeriesApi<"Baseline"> | null>(null); // the shaded 40-60 band of the RSI pane
  const rsiPriceLinesRef = useRef<IPriceLine[]>([]);
  const cupMarkersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const breakoutLineRef = useRef<IPriceLine | null>(null);
  const fibLinesRef = useRef<IPriceLine[]>([]);
  const fibSeriesRef = useRef<ISeriesApi<"Line">[]>([]);
  const driveMarkersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const barsRef = useRef<OHLCBar[]>([]);
  const astroRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const astroOn = useRef(false);
  astroOn.current = !!options.indicators.astro;
  // Astro events on the chart (23 Dec 2026): own marker layer on the candles, rebuilt on new data or the toggle
  const applyAstro = () => {
    const series = candleSeriesRef.current;
    if (!series) return;
    if (!astroRef.current) astroRef.current = createSeriesMarkers(series, []);
    const bars = barsRef.current;
    if (!astroOn.current || !bars.length) { astroRef.current.setMarkers([]); return; }
    const from = new Date((bars[0].time as number) * 1000).toISOString().slice(0, 10);
    void astroEvents(from < "2016-01-01" ? "2016-01-01" : from).then((ev) => {
      if (astroOn.current && barsRef.current === bars) astroRef.current?.setMarkers(astroMarkers(ev, bars, new Set(["eclipse", "moon", "ingress", "station"])));
    });
  };
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [crosshair, setCrosshair] = useState<CrosshairReadout | null>(null);
  const [bollingerLatest, setBollingerLatest] = useState<BollingerLatest | null>(null);
  const [rsiLatest, setRsiLatest] = useState<number | null>(null);
  const [paneTops, setPaneTops] = useState<PaneTops>({ volume: null, rsi: null });
  const rsiValuesRef = useRef<Array<number | null>>([]);
  const barIndexRef = useRef<Map<number, number>>(new Map());
  const hoveringRef = useRef(false);

  // Legend readout for bar `index`: the hovered bar, or the latest bar when
  // not hovering — so O/H/L/C/change are always visible, not "hover for OHLC".
  const readoutAt = (index: number, isLatest: boolean): CrosshairReadout | null => {
    const bars = barsRef.current;
    const bar = bars[index];
    if (!bar) return null;
    return {
      time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close,
      prevClose: index > 0 ? bars[index - 1].close : null,
      volume: bar.volume ?? null,
      rsi: rsiSeriesRef.current ? rsiValuesRef.current[index] ?? null : null,
      isLatest,
    };
  };
  const showLatestReadout = (): void => {
    if (!hoveringRef.current) setCrosshair(readoutAt(barsRef.current.length - 1, true));
  };

  // Where each indicator pane starts, for the in-pane legends. Measured after
  // layout settles (stretch factors apply on the next frame).
  const measurePanes = (): void => {
    requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;
      const origin = container.getBoundingClientRect().top;
      const topOf = (series: ISeriesApi<"Histogram"> | ISeriesApi<"Line"> | null): number | null => {
        const el = series?.getPane().getHTMLElement();
        return el ? Math.round(el.getBoundingClientRect().top - origin) : null;
      };
      const next = { volume: topOf(volumeSeriesRef.current), rsi: topOf(rsiSeriesRef.current) };
      setPaneTops((prev) => (prev.volume === next.volume && prev.rsi === next.rsi ? prev : next));
    });
  };

  // Pane layout: price (0), then volume (if on), then RSI (if on) — each in
  // its OWN pane. Positions are derived from what's actually enabled, so
  // turning volume off/on can never put volume into RSI's pane (the old
  // fixed indices 1/2 did exactly that once an empty pane got cleaned up).
  const volumePaneIndex = (): number => 1;
  const rsiPaneIndex = (): number => (volumeSeriesRef.current ? 2 : 1);

  const arrangePanes = (): void => {
    const chart = chartRef.current;
    if (!chart) return;
    volumeSeriesRef.current?.moveToPane(volumePaneIndex());
    rsiSeriesRef.current?.moveToPane(rsiPaneIndex());
    // Drop any pane left empty by a toggle, highest index first.
    const panes = chart.panes();
    for (let i = panes.length - 1; i >= 1; i--) {
      if (panes[i].getSeries().length === 0) chart.removePane(i);
    }
    syncPaneHeights();
  };

  const syncPaneHeights = (): void => {
    const chart = chartRef.current;
    const container = containerRef.current;
    if (!chart || !container) return;
    const total = container.clientHeight;
    const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
    let volumeHeight = volumeSeriesRef.current ? clamp(total * VOLUME_PANE_RATIO, MIN_VOLUME_PANE_HEIGHT, MAX_VOLUME_PANE_HEIGHT) : 0;
    let rsiHeight = rsiSeriesRef.current ? clamp(total * RSI_PANE_RATIO, MIN_RSI_PANE_HEIGHT, MAX_RSI_PANE_HEIGHT) : 0;
    // Very short containers (phone landscape): shrink indicators
    // proportionally rather than squeezing price below its minimum.
    const available = total - MIN_PRICE_PANE_HEIGHT;
    const indicators = volumeHeight + rsiHeight;
    if (indicators > 0 && available < indicators) {
      const scale = Math.max(available, 0) / indicators;
      volumeHeight = Math.round(volumeHeight * scale);
      rsiHeight = Math.round(rsiHeight * scale);
    }
    // Stretch factors (applied together) rather than sequential setHeight()
    // calls — each setHeight() takes space from a neighbouring pane, so the
    // last call used to squeeze volume down to ~30px.
    chart.panes()[0]?.setStretchFactor(Math.max(total - volumeHeight - rsiHeight, 1));
    if (volumeSeriesRef.current) volumeSeriesRef.current.getPane().setStretchFactor(Math.max(volumeHeight, 1));
    if (rsiSeriesRef.current) rsiSeriesRef.current.getPane().setStretchFactor(Math.max(rsiHeight, 1));
    measurePanes();
  };

  const recalcIndicators = (): void => {
    const bars = barsRef.current;
    const closes = bars.map((bar) => bar.close);

    if (bbUpperRef.current && bbMiddleRef.current && bbLowerRef.current) {
      const { upper, middle, lower } = calculateBollingerBands(
        closes,
        optionsRef.current.indicators.bollingerPeriod,
        optionsRef.current.indicators.bollingerMultiplier,
      );
      bbUpperRef.current.setData(toLineData(bars, upper));
      bbMiddleRef.current.setData(toLineData(bars, middle));
      bbLowerRef.current.setData(toLineData(bars, lower));
      const lastIndex = closes.length - 1;
      if (lastIndex >= 0 && upper[lastIndex] !== null) {
        setBollingerLatest({ upper: upper[lastIndex] as number, middle: middle[lastIndex] as number, lower: lower[lastIndex] as number });
      } else {
        setBollingerLatest(null);
      }
    } else {
      setBollingerLatest(null);
    }

    if (rsiSeriesRef.current) {
      const rsi = calculateRSI(closes, optionsRef.current.indicators.rsiPeriod);
      rsiSeriesRef.current.setData(toLineData(bars, rsi));
      rsiBandRef.current?.setData(bars.map((bar) => ({ time: bar.time as Time, value: optionsRef.current.indicators.rsiUpper })));
      rsiValuesRef.current = rsi;
      const lastIndex = rsi.length - 1;
      setRsiLatest(lastIndex >= 0 ? rsi[lastIndex] : null);
    } else {
      rsiValuesRef.current = [];
      setRsiLatest(null);
    }
    showLatestReadout();
  };

  // Fibonacci retracement (2026-11-23): horizontal levels between the swing low and high, 78.6% emphasised -
  // drawn when a page passes `fibonacci` (Value Buy's Monthly RSI support list).
  // `zoom`: false on data updates that keep the view (live ticks, today's candle) - 2026-12-08, Value Buy: every tick
  // snapped the chart back to the Fibonacci zoom, so it could not be scrolled or zoomed.
  const applyFibonacci = (zoom = true): void => {
    const series = candleSeriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    for (const line of fibLinesRef.current) {
      try { series.removePriceLine(line); } catch { /* series already disposed */ }
    }
    fibLinesRef.current = [];
    for (const ls of fibSeriesRef.current) {
      try { chart.removeSeries(ls); } catch { /* chart already disposed */ }
    }
    fibSeriesRef.current = [];
    if (!driveMarkersRef.current) driveMarkersRef.current = createSeriesMarkers(series, []);
    driveMarkersRef.current.setMarkers([]);
    const fib = optionsRef.current.fibonacci;
    const bars = barsRef.current;
    if (!fib || bars.length === 0) return;
    const drawLevels = fib.levels !== false && fib.high > fib.low;
    // Like a charting app's Fibonacci tool (2026-11-23, user's reference): each level starts at the swing and runs to
    // the latest candle, labelled "61.8% (546.90)" where it starts; 78.6% is the thick orange one.
    let t0 = bars[Math.max(0, bars.length - 60)].time;
    const t1 = bars[bars.length - 1].time;
    if (drawLevels) {
    t0 = Math.min(
      barOnDay(bars, fib.low_date) ?? bars[Math.max(0, bars.length - 60)].time,
      barOnDay(bars, fib.high_date) ?? bars[Math.max(0, bars.length - 60)].time,
    );
    const levels: [number, string, number][] = [
      [0, "#64748b", 1], [0.382, "#0d9488", 1], [0.5, "#7c3aed", 1], [0.618, "#2563eb", 2], [0.786, "#ea580c", 3], [1, "#dc2626", 2],
    ];
    for (const [f, color, width] of levels) {
      const price = fib.high - f * (fib.high - fib.low);
      const ls = chart.addSeries(LineSeries, {
        color, lineWidth: width as 1 | 2 | 3 | 4, lineStyle: f === 0.786 ? 0 : 2,
        priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: false,
        title: `${(f * 100).toFixed(1)}%`,
      });
      ls.setData([{ time: t0 as Time, value: price }, { time: t1 as Time, value: price }]);
      fibSeriesRef.current.push(ls);
    }
    // the 61.8%-78.6% buy zone as a soft orange band (stacked thick translucent lines between the two levels)
    const z1 = fib.high - 0.618 * (fib.high - fib.low);
    const z2 = fib.high - 0.786 * (fib.high - fib.low);
    const steps = 6;
    for (let k = 1; k < steps; k++) {
      const v = z1 + ((z2 - z1) * k) / steps;
      const band = chart.addSeries(LineSeries, {
        color: "rgba(234, 88, 12, 0.10)", lineWidth: 4, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
      });
      band.setData([{ time: t0 as Time, value: v }, { time: t1 as Time, value: v }]);
      fibSeriesRef.current.push(band);
    }
    }
    // green arrows under the 3-5 Drive lows
    const arrows: SeriesMarker<Time>[] = [];
    for (const d of fib.drive_dates ?? []) {
      const t = barOnDay(bars, d);
      if (t !== null) arrows.push({ time: t as Time, position: "belowBar", color: "#16a34a", shape: "arrowUp", text: "" });
    }
    arrows.sort((a, b) => (a.time as number) - (b.time as number));
    driveMarkersRef.current.setMarkers(arrows);
    // zoom to the last ~6 months so the swing and its levels are easy to see
    const n = bars.length;
    const startIdx = bars.findIndex((b) => b.time >= t0);
    const from = Math.max(0, Math.min(n - 40, (startIdx < 0 ? n - 60 : startIdx) - 25));
    if (zoom) {
      try { chart.timeScale().setVisibleLogicalRange({ from, to: n + 3 }); } catch { /* chart not ready */ }
    }
  };

  // Cup structure overlay — draws exactly the points the backend detector
  // reported (never re-derived here). Re-applied whenever bars change, so
  // switching timeframe re-snaps every marker onto that timeframe's bars.
  const applyCupStructure = (): void => {
    const series = candleSeriesRef.current;
    if (!series) return;
    const structure = optionsRef.current.cupStructure;
    const bars = barsRef.current;

    if (breakoutLineRef.current) {
      try {
        series.removePriceLine(breakoutLineRef.current);
      } catch {
        // series already disposed
      }
      breakoutLineRef.current = null;
    }
    if (!cupMarkersRef.current) {
      cupMarkersRef.current = createSeriesMarkers(series, []);
    }
    if (!structure || bars.length === 0) {
      cupMarkersRef.current.setMarkers([]);
      return;
    }

    const colors = getChartThemeColors();
    const markers: SeriesMarker<Time>[] = [];
    const add = (time: number | null, position: "aboveBar" | "belowBar", color: string, shape: "arrowUp" | "arrowDown" | "circle", text: string) => {
      if (time !== null) markers.push({ time: time as Time, position, color, shape, text });
    };
    add(snapToBar(bars, structure.trend_start_date, null, "low"), "belowBar", colors.muted, "circle", "Uptrend start");
    add(snapToBar(bars, structure.left_rim_date, null, "high"), "aboveBar", colors.warning, "arrowDown", "Left Rim");
    add(snapToBar(bars, structure.cup_bottom_date, null, "low"), "belowBar", colors.purple, "arrowUp", "Cup Bottom");
    add(snapToBar(bars, structure.right_rim_date, null, "high"), "aboveBar", colors.warning, "arrowDown", "Right Rim");
    add(snapToBar(bars, structure.handle_start_date, structure.handle_end_date, "low"), "belowBar", colors.purple, "circle", "Handle");
    add(snapToBar(bars, structure.breakout_date, null, "last"), "aboveBar", colors.success, "arrowUp", "Breakout");
    markers.sort((a, b) => (a.time as number) - (b.time as number));
    cupMarkersRef.current.setMarkers(markers);

    if (structure.breakout_level !== null && structure.breakout_level !== undefined) {
      breakoutLineRef.current = series.createPriceLine({
        price: structure.breakout_level, color: colors.success, lineWidth: 2, lineStyle: 2,
        axisLabelVisible: true, title: "Breakout level",
      });
    }
  };

  // Chart creation — runs once for the component's lifetime.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const colors = getChartThemeColors();
    const chart = createChart(container, {
      layout: {
        background: { color: colors.background }, textColor: colors.text, fontFamily: "inherit", fontSize: 11, attributionLogo: false,
        panes: { separatorColor: colors.border, separatorHoverColor: colors.grid, enableResize: true },
      },
      // calmer, more professional look (2026-11-23): no vertical grid, faint horizontal lines, room above/below
      grid: { vertLines: { visible: false }, horzLines: { color: colors.grid, style: 1 } },
      rightPriceScale: { borderVisible: true, borderColor: colors.border, scaleMargins: { top: 0.08, bottom: 0.06 }, entireTextOnly: true },
      // no momentum after a drag (owner 22 Dec: the chart kept drifting / shaking after a swipe)
      kineticScroll: { mouse: false, touch: false },
      // 2026-09-28: fixRightEdge/rightOffset:0 (added the same day to chase
      // a "latest candle missing" report) turned out to be the WRONG fix —
      // that report's real cause was a stale HTTP cache + a live-merge bug
      // (both fixed separately, see chartDatafeed.ts and TradingViewChart's
      // live-tick merge), and fixRightEdge instead created a hard wall that
      // blocked normal right-side panning, a real regression reported the
      // same day. Free horizontal pan (professional-chart behaviour) with
      // a small fixed gap after the last bar — same as TradingView's own
      // default — is the correct, permanent setting; never re-add
      // fixRightEdge/rightOffset:0 to "fix" a missing-candle symptom again.
      timeScale: { borderVisible: true, borderColor: colors.border, timeVisible: true, rightOffset: 12, barSpacing: 8, minBarSpacing: 2 },
      crosshair: {
        mode: 0, // free crosshair: glides with the mouse instead of jumping candle to candle (smooth like SAHI)
        vertLine: { color: colors.muted, width: 1, style: 2, labelBackgroundColor: "#363a45" },
        horzLine: { color: colors.muted, width: 1, style: 2, labelBackgroundColor: "#363a45" },
      },
      // 2026-12-20 (smooth like the SAHI app's chart): the library sizes itself to the container - no manual
      // resize() and no fitContent() on a width change, so the user's zoom / scroll survives a resize
      autoSize: true,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: CANDLE_UP, downColor: CANDLE_DOWN,
      borderUpColor: CANDLE_UP, borderDownColor: CANDLE_DOWN,
      wickUpColor: CANDLE_UP, wickDownColor: CANDLE_DOWN,
    });
    candleSeriesRef.current = candleSeries;

    // A plain close-price line — the alternative to candles, toggled via
    // the header's Candles/Line switch (chartType option below). Created
    // up front (hidden by default) so switching types never re-fetches or
    // re-renders the underlying data, only which series is visible.
    const closeLineSeries = chart.addSeries(LineSeries, { color: colors.purple, lineWidth: 2, visible: false });
    closeLineSeriesRef.current = closeLineSeries;

    // 2026-12-20 (owner: "chart ko bhot smooth karna"): the legend readout re-renders React, so do it at most
    // once per frame and only when the bar under the cursor changes - the canvas itself never waits on React.
    let hoverFrame = 0;
    let shownIndex = -2;
    chart.subscribeCrosshairMove((param) => {
      const hit = param.time !== undefined ? barIndexRef.current.get(toSeconds(param.time)) : undefined;
      hoveringRef.current = hit !== undefined;
      const index = hit ?? -1; // -1: left the plot, show the latest bar
      if (index === shownIndex) return;
      shownIndex = index;
      if (hoverFrame) return;
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = 0;
        const last = barsRef.current.length - 1;
        const i = shownIndex < 0 ? last : shownIndex;
        setCrosshair(readoutAt(i, i === last));
      });
    });

    // Dragging a pane separator changes pane heights without resizing the
    // container — re-measure the in-pane legends once the drag ends.
    const onPointerUp = () => measurePanes();
    container.addEventListener("pointerup", onPointerUp);

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry && entry.contentRect.width > 0 && entry.contentRect.height > 0) syncPaneHeights(); // pane heights only
    });
    resizeObserver.observe(container);

    chartRef.current = chart;

    return () => {
      cancelAnimationFrame(hoverFrame);
      resizeObserver.disconnect();
      container.removeEventListener("pointerup", onPointerUp);
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      closeLineSeriesRef.current = null;
      volumeSeriesRef.current = null;
      bbUpperRef.current = null;
      bbMiddleRef.current = null;
      bbLowerRef.current = null;
      rsiSeriesRef.current = null;
      rsiPriceLinesRef.current = [];
      cupMarkersRef.current = null;
      breakoutLineRef.current = null;
      fibLinesRef.current = [];
      fibSeriesRef.current = [];
      driveMarkersRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    applyCupStructure();
    applyFibonacci();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.cupStructure]);

  useEffect(() => {
    applyFibonacci();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.fibonacci]);

  // The x-axis date labels: `timeVisible: true` (needed for intraday, so
  // ticks show a time-of-day) was being applied to every timeframe,
  // including 1D/1W/1M — on those, lightweight-charts then tries to format
  // a tick as date+time and the label comes out wrong/truncated. Daily and
  // coarser timeframes get a clean date-only tick instead.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const isIntraday = options.timeframe ? INTRADAY_TIMEFRAMES.has(options.timeframe) : true;
    chart.applyOptions({
      timeScale: {
        timeVisible: isIntraday,
        secondsVisible: false,
        tickMarkFormatter: isIntraday
          ? undefined
          : (time: Time) => {
              const ms = (typeof time === "number" ? time : Number(time)) * 1000;
              return new Date(ms).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" });
            },
      },
    });
  }, [options.timeframe]);

  // Re-theme the existing chart instance when the app's light/dark theme
  // changes while the drawer stays open (chart is not recreated).
  useEffect(() => {
    const observer = new MutationObserver(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const colors = getChartThemeColors();
      chart.applyOptions({
        layout: { background: { color: colors.background }, textColor: colors.text, panes: { separatorColor: colors.border, separatorHoverColor: colors.grid } },
        grid: { vertLines: { visible: false }, horzLines: { color: colors.grid } },
        rightPriceScale: { borderColor: colors.border },
        timeScale: { borderColor: colors.border },
      });
      candleSeriesRef.current?.applyOptions({
        upColor: CANDLE_UP, downColor: CANDLE_DOWN,
        borderUpColor: CANDLE_UP, borderDownColor: CANDLE_DOWN,
        wickUpColor: CANDLE_UP, wickDownColor: CANDLE_DOWN,
      });
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  // Volume pane.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !options.indicators.volume) {
      syncPaneHeights();
      return;
    }
    const colors = getChartThemeColors();
    // Added at the end, then arrangePanes() moves it directly under price
    // and pushes RSI (if present) below it — never shares RSI's pane.
    const volumeSeries = chart.addSeries(
      HistogramSeries,
      { priceFormat: { type: "volume" }, color: colors.muted, lastValueVisible: false, priceLineVisible: false },
      chart.panes().length,
    );
    volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.15, bottom: 0 } });
    volumeSeriesRef.current = volumeSeries;
    if (barsRef.current.length > 0) {
      volumeSeries.setData(barsRef.current.map((bar) => toVolumePoint(bar, colors)));
    }
    arrangePanes();
    return () => {
      try {
        chart.removeSeries(volumeSeries);
      } catch {
        // chart already disposed
      }
      volumeSeriesRef.current = null;
      if (chartRef.current) arrangePanes();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.indicators.volume]);

  // Bollinger Bands overlay.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !options.indicators.bollinger) {
      setBollingerLatest(null);
      return;
    }
    const colors = getChartThemeColors();
    const upper = chart.addSeries(LineSeries, { color: colors.purple, lineWidth: 1, lineType: LineType.Simple, crosshairMarkerVisible: false, priceLineVisible: false });
    const middle = chart.addSeries(LineSeries, { color: colors.warning, lineWidth: 1, lineType: LineType.Simple, crosshairMarkerVisible: false, priceLineVisible: false });
    const lower = chart.addSeries(LineSeries, { color: colors.purple, lineWidth: 1, lineType: LineType.Simple, crosshairMarkerVisible: false, priceLineVisible: false });
    bbUpperRef.current = upper;
    bbMiddleRef.current = middle;
    bbLowerRef.current = lower;
    const fill = new BandFill(upper, lower, hexAlpha(colors.muted, 0.08));
    upper.attachPrimitive(fill);
    recalcIndicators();
    return () => {
      try {
        upper.detachPrimitive(fill);
        chart.removeSeries(upper);
        chart.removeSeries(middle);
        chart.removeSeries(lower);
      } catch {
        // chart already disposed
      }
      bbUpperRef.current = null;
      bbMiddleRef.current = null;
      bbLowerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.indicators.bollinger, options.indicators.bollingerPeriod, options.indicators.bollingerMultiplier]);

  // RSI pane — with configurable overbought/oversold reference lines.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !options.indicators.rsi) {
      setRsiLatest(null);
      syncPaneHeights();
      return;
    }
    const colors = getChartThemeColors();
    const rsiSeries = chart.addSeries(LineSeries, { color: colors.purple, lineWidth: 2, lineType: LineType.Simple }, chart.panes().length);
    rsiSeries.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
    rsiSeriesRef.current = rsiSeries;
    // 2026-12-20 (owner: same RSI as the SAHI app): 60 strong / 40 weak dashed lines, a faint 50, the 40-60 band shaded
    const { rsiUpper, rsiLower } = options.indicators;
    const band = chart.addSeries(BaselineSeries, {
      baseValue: { type: "price", price: rsiLower },
      topFillColor1: hexAlpha(colors.muted, 0.12), topFillColor2: hexAlpha(colors.muted, 0.12), topLineColor: "rgba(0,0,0,0)",
      bottomFillColor1: "rgba(0,0,0,0)", bottomFillColor2: "rgba(0,0,0,0)", bottomLineColor: "rgba(0,0,0,0)",
      lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
      autoscaleInfoProvider: () => null,
    }, rsiSeries.getPane().paneIndex());
    rsiBandRef.current = band;
    rsiPriceLinesRef.current = [
      rsiSeries.createPriceLine({
        price: rsiUpper, color: colors.success, lineWidth: 1, lineStyle: 2,
        axisLabelVisible: true, title: `${rsiUpper} Strong`,
      }),
      rsiSeries.createPriceLine({ price: 50, color: hexAlpha(colors.muted, 0.45), lineWidth: 1, lineStyle: 3, axisLabelVisible: false, title: "" }),
      rsiSeries.createPriceLine({
        price: rsiLower, color: colors.warning ?? colors.danger, lineWidth: 1, lineStyle: 2,
        axisLabelVisible: true, title: `${rsiLower} Weak`,
      }),
    ];
    recalcIndicators();
    arrangePanes();
    return () => {
      try {
        chart.removeSeries(band);
        chart.removeSeries(rsiSeries);
      } catch {
        // chart already disposed
      }
      rsiBandRef.current = null;
      rsiSeriesRef.current = null;
      rsiPriceLinesRef.current = [];
      if (chartRef.current) arrangePanes();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.indicators.rsi, options.indicators.rsiPeriod, options.indicators.rsiUpper, options.indicators.rsiLower]);

  // Candles/Line toggle — both series always hold the same data; only
  // which one is visible changes, so switching is instant (no re-fetch).
  useEffect(() => {
    const isLine = options.chartType === "line";
    candleSeriesRef.current?.applyOptions({ visible: !isLine });
    closeLineSeriesRef.current?.applyOptions({ visible: isLine });
  }, [options.chartType]);

  /** `fit: false` keeps the user's current zoom/scroll — used for live-tick
   *  updates, which must never snap the view back to "fit all". */
  const setData = (bars: OHLCBar[], { fit = true }: { fit?: boolean } = {}): void => {
    barsRef.current = bars;
    barIndexRef.current = new Map(bars.map((bar, index) => [bar.time, index]));
    candleSeriesRef.current?.setData(bars.map((bar) => ({ time: bar.time as Time, open: bar.open, high: bar.high, low: bar.low, close: bar.close })));
    closeLineSeriesRef.current?.setData(bars.map((bar) => ({ time: bar.time as Time, value: bar.close })));
    if (volumeSeriesRef.current) {
      const colors = getChartThemeColors();
      volumeSeriesRef.current.setData(bars.map((bar) => toVolumePoint(bar, colors)));
    }
    if (fit) chartRef.current?.timeScale().fitContent();
    recalcIndicators();
    applyCupStructure();
    applyFibonacci(fit);
    applyAstro();
  };

  useEffect(() => { applyAstro(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [options.indicators.astro]);

  /** A live tick (2026-12-20, "smooth like SAHI"): `bars` is the series with only its last bar changed, or one bar
   *  added. Only that bar is pushed with series.update() - no setData(), no refit, no rebuild - so the chart glides.
   *  Anything else (a reload, an older bar changed) falls back to setData without a refit. */
  const updateLast = (bars: OHLCBar[]): void => {
    const prev = barsRef.current;
    const appended = bars.length === prev.length + 1;
    if (!bars.length || !(appended || bars.length === prev.length) || !candleSeriesRef.current) {
      setData(bars, { fit: false });
      return;
    }
    const i = bars.length - 1;
    const last = bars[i];
    if (prev.length && last.time < prev[prev.length - 1].time) {
      setData(bars, { fit: false });
      return;
    }
    barsRef.current = bars;
    if (appended) barIndexRef.current.set(last.time, i);
    const time = last.time as Time;
    candleSeriesRef.current.update({ time, open: last.open, high: last.high, low: last.low, close: last.close });
    closeLineSeriesRef.current?.update({ time, value: last.close });
    if (volumeSeriesRef.current) volumeSeriesRef.current.update(toVolumePoint(last, getChartThemeColors()));
    const closes = bars.map((bar) => bar.close);
    const ind = optionsRef.current.indicators;
    if (bbUpperRef.current && bbMiddleRef.current && bbLowerRef.current) {
      const { upper, middle, lower } = calculateBollingerBands(closes, ind.bollingerPeriod, ind.bollingerMultiplier);
      if (upper[i] != null && middle[i] != null && lower[i] != null) {
        bbUpperRef.current.update({ time, value: upper[i] as number });
        bbMiddleRef.current.update({ time, value: middle[i] as number });
        bbLowerRef.current.update({ time, value: lower[i] as number });
        const next = { upper: upper[i] as number, middle: middle[i] as number, lower: lower[i] as number };
        setBollingerLatest((cur) => (cur && cur.upper.toFixed(2) === next.upper.toFixed(2) && cur.lower.toFixed(2) === next.lower.toFixed(2) ? cur : next));
      }
    }
    if (rsiSeriesRef.current) {
      const rsi = calculateRSI(closes, ind.rsiPeriod);
      rsiValuesRef.current = rsi;
      const v = rsi[i];
      if (v != null) {
        rsiSeriesRef.current.update({ time, value: v });
        rsiBandRef.current?.update({ time, value: ind.rsiUpper });
        setRsiLatest((cur) => (cur != null && cur.toFixed(1) === v.toFixed(1) ? cur : v)); // re-render only when the shown value moves
      }
    }
    showLatestReadout();
    if (appended) { // a new candle: the fixed levels drawn up to the last bar follow it
      applyCupStructure();
      applyFibonacci(false);
    }
  };

  const fitContent = (): void => {
    chartRef.current?.timeScale().fitContent();
  };

  /** Zoom to the last `n` bars (the D · W · M view: three years of daily candles are too thin in a third of the page). */
  const showLast = (n: number): void => {
    const len = barsRef.current.length;
    if (!len) return;
    try { chartRef.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, len - n) - (len <= n ? 1 : 0), to: len + 2 }); } catch { /* chart not ready */ }
  };

  /** Zoom in (factor < 1) or out (> 1) with a short ease, keeping the right edge (the latest bars) where it is. */
  const zoomAnim = useRef(0);
  const zoom = (factor: number): void => {
    const ts = chartRef.current?.timeScale();
    const range = ts?.getVisibleLogicalRange();
    if (!ts || !range) return;
    const span = range.to - range.from;
    const target = Math.min(Math.max(span * factor, 10), Math.max(barsRef.current.length + 20, 30));
    const from0 = range.from;
    const from1 = range.to - target;
    cancelAnimationFrame(zoomAnim.current);
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 180);
      const e = 1 - (1 - t) ** 3; // ease-out
      try { ts.setVisibleLogicalRange({ from: from0 + (from1 - from0) * e, to: range.to }); } catch { return; }
      if (t < 1) zoomAnim.current = requestAnimationFrame(step);
    };
    zoomAnim.current = requestAnimationFrame(step);
  };

  /** Price <-> pixel on the main price pane, for overlays such as the Long / Short tool (null until the chart is ready). */
  const priceAt = (y: number): number | null => {
    const s = optionsRef.current.chartType === "line" ? closeLineSeriesRef.current : candleSeriesRef.current;
    const v = s?.coordinateToPrice(y);
    return v == null ? null : Number(v);
  };
  const yOf = (price: number): number | null => {
    const s = optionsRef.current.chartType === "line" ? closeLineSeriesRef.current : candleSeriesRef.current;
    const v = s?.priceToCoordinate(price);
    return v == null ? null : Number(v);
  };
  const lastClose = (): number | null => barsRef.current.at(-1)?.close ?? null;
  /** Bar index (logical, can be past the last bar) <-> pixel, so a box drawn on the chart moves with pan / zoom. */
  const logicalAt = (x: number): number | null => {
    const v = chartRef.current?.timeScale().coordinateToLogical(x);
    return v == null ? null : Number(v);
  };
  const xOfLogical = (l: number): number | null => {
    const v = chartRef.current?.timeScale().logicalToCoordinate(l as never);
    return v == null ? null : Number(v);
  };
  const setInteractive = (on: boolean): void => {
    chartRef.current?.applyOptions({ handleScroll: on, handleScale: on });
  };

  return { crosshair, setData, updateLast, fitContent, showLast, zoom, bollingerLatest, rsiLatest, paneTops, priceAt, yOf, lastClose, setInteractive, logicalAt, xOfLogical };
}

/**
 * Maps a backend Cup structure date (a MONTHLY period-end ISO date, e.g.
 * "2021-12-31T00:00:00") onto the bar actually displayed for the current
 * timeframe: the bar within that calendar month (or startIso's month
 * through endIso's month) with the highest high / lowest low / last time.
 * On 1M this is exactly the detector's own monthly bar; on 1D/1W it's the
 * real bar where that month's extreme happened. Returns null if no bar is
 * in range (e.g. the point is older than the loaded history).
 */
/** The bar on (or the first after) a YYYY-MM-DD day - exact, unlike snapToBar's whole-month window. */
function barOnDay(bars: OHLCBar[], iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(`${iso}T00:00:00Z`) / 1000;
  if (!Number.isFinite(t)) return null;
  let best: number | null = null;
  for (const b of bars) {
    if (b.time >= t - 43200) { best = b.time; break; }
  }
  return best;
}

export function snapToBar(bars: OHLCBar[], startIso: string | null | undefined, endIso: string | null | undefined, pick: "high" | "low" | "last"): number | null {
  const start = parseIsoDay(startIso);
  if (start === null) return null;
  const end = parseIsoDay(endIso) ?? start;
  const windowStart = Date.UTC(start.y, start.m - 1, 1) / 1000;
  const windowEnd = Date.UTC(end.y, end.m, 1) / 1000 - 1; // last second of end's month
  let best: OHLCBar | null = null;
  for (const bar of bars) {
    if (bar.time < windowStart || bar.time > windowEnd) continue;
    if (best === null) best = bar;
    else if (pick === "high" && bar.high > best.high) best = bar;
    else if (pick === "low" && bar.low < best.low) best = bar;
    else if (pick === "last" && bar.time > best.time) best = bar;
  }
  return best ? best.time : null;
}

function parseIsoDay(iso: string | null | undefined): { y: number; m: number } | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return match ? { y: Number(match[1]), m: Number(match[2]) } : null;
}

function toSeconds(time: Time): number {
  return typeof time === "number" ? time : Math.floor(Date.parse(String(time)) / 1000);
}

function toVolumePoint(bar: OHLCBar, colors: { success: string; danger: string }) {
  return {
    time: bar.time as Time,
    value: bar.volume ?? 0,
    color: bar.close >= bar.open ? colors.success : colors.danger,
  };
}

function toLineData(bars: OHLCBar[], values: Array<number | null>): LineData<Time>[] {
  const points: LineData<Time>[] = [];
  bars.forEach((bar, index) => {
    const value = values[index];
    if (value !== null && value !== undefined) {
      points.push({ time: bar.time as Time, value });
    }
  });
  return points;
}

/** "#rrggbb" (or any CSS colour) at the given opacity, for the soft RSI band / midline. */
function hexAlpha(color: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
