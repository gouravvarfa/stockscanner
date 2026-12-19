import { useEffect, useRef } from "react";
import {
  CandlestickSeries, ColorType, createChart, createSeriesMarkers, LineSeries, LineStyle,
  type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi, type SeriesMarker, type Time, type UTCTimestamp,
} from "lightweight-charts";
import { themeColors } from "../systemOne/SystemOneChart";
import { attachOhlcLegend, type OhlcBar } from "../systemOne/ohlcLegend";
import type { StockResult, StockTrade } from "../../services/oneRedApi";

/**
 * One Red chart (owner, 19 Dec 2026: "chart bhi show hona chahiye"): the stock's candles with the 20 SMA, a buy
 * arrow at every entry and an exit arrow (green = profit, red = loss), and RSI(14) below with the 58 / 65 band of
 * filter (a). Clicking a trade zooms to it and draws its red-candle high (entry) and low (stop).
 */

// Intraday stamps are naive IST; read as UTC so the axis shows exchange clock times (same as SystemOneChart).
const toTime = (iso: string, intraday: boolean): Time =>
  intraday ? (Math.floor(Date.parse(`${iso.slice(0, 16)}:00Z`) / 1000) as UTCTimestamp) : (iso.slice(0, 10) as Time);

export function OneRedChart({ result, focus }: { result: StockResult; focus: StockTrade | null }) {
  const intraday = result.timeframe !== "1d" && result.timeframe !== "1w";
  const box = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lines = useRef<IPriceLine[]>([]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const c = themeColors();
    const chart = createChart(el, {
      layout: { background: { type: ColorType.Solid, color: c.bg }, textColor: c.text },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      timeScale: { borderColor: c.grid, timeVisible: intraday, secondsVisible: false },
      rightPriceScale: { borderColor: c.grid },
      autoSize: true,
    });
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: c.up, downColor: c.down, borderUpColor: c.up, borderDownColor: c.down, wickUpColor: c.up, wickDownColor: c.down,
    });
    const ma = chart.addSeries(LineSeries, { color: c.ma, lineWidth: 2, title: "20 SMA", priceLineVisible: false, lastValueVisible: false });
    const rsi = chart.addSeries(LineSeries, { color: c.rsi, lineWidth: 2, title: "RSI 14", priceLineVisible: false }, 1);
    rsi.createPriceLine({ price: 65, color: c.ref, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "65" });
    rsi.createPriceLine({ price: 58, color: c.ref, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "58" });
    chart.panes()[0]?.setStretchFactor(3);
    chart.panes()[1]?.setStretchFactor(1);

    const bars: OhlcBar[] = result.candles.map((k) => ({ time: toTime(k[0], intraday), open: k[1], high: k[2], low: k[3], close: k[4] }));
    candles.setData(bars);
    ma.setData(result.candles.filter((k) => k[5] != null).map((k) => ({ time: toTime(k[0], intraday), value: k[5] as number })));
    rsi.setData(result.candles.filter((k) => k[6] != null).map((k) => ({ time: toTime(k[0], intraday), value: k[6] as number })));

    const markers: SeriesMarker<Time>[] = [];
    for (const t of result.trades) {
      markers.push({ time: toTime(t.entry_time, intraday), position: "belowBar", color: c.up, shape: "arrowUp", text: `B ${t.entry.toFixed(2)}` });
      if (t.exit_time && t.exit != null) {
        markers.push({ time: toTime(t.exit_time, intraday), position: "aboveBar", color: t.net >= 0 ? c.up : c.down, shape: "arrowDown", text: `${t.r >= 0 ? "+" : ""}${t.r.toFixed(1)}R` });
      }
    }
    markers.sort((a, b) => (a.time as number | string) < (b.time as number | string) ? -1 : (a.time as number | string) > (b.time as number | string) ? 1 : 0);
    const mk: ISeriesMarkersPluginApi<Time> = createSeriesMarkers(candles, markers);

    const legend = attachOhlcLegend(el, chart, candles, bars, c);
    // open on the latest stretch: ~120 candles, the whole range is a scroll / pinch away
    const n = bars.length;
    if (n > 150) chart.timeScale().setVisibleLogicalRange({ from: n - 150, to: n + 3 });
    else chart.timeScale().fitContent();

    chartRef.current = chart;
    candleRef.current = candles;
    return () => {
      legend();
      mk.detach();
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      lines.current = [];
    };
  }, [result, intraday]);

  // Zoom to the clicked trade and draw its entry trigger (red high) and stop (red low).
  useEffect(() => {
    const chart = chartRef.current, candles = candleRef.current;
    if (!chart || !candles) return;
    lines.current.forEach((l) => candles.removePriceLine(l));
    lines.current = [];
    if (!focus) return;
    const c = themeColors();
    lines.current.push(
      candles.createPriceLine({ price: focus.red_high, color: c.up, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "Red high" }),
      candles.createPriceLine({ price: focus.stop0, color: c.down, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "Stop" }),
    );
    const idx = (iso: string) => result.candles.findIndex((k) => k[0] >= iso.slice(0, 16));
    const a = idx(focus.setup_time), b = focus.exit_time ? idx(focus.exit_time) : result.candles.length - 1;
    if (a >= 0) {
      const pad = intraday ? 30 : 25;
      try { chart.timeScale().setVisibleLogicalRange({ from: a - pad, to: (b >= 0 ? b : a) + pad }); } catch { /* out of range */ }
    }
  }, [focus, result, intraday]);

  if (!result.candles.length) return <p className="muted small">No candles to draw.</p>;
  return (
    <div>
      <p className="so-chart-legend">
        <span style={{ color: "#16a34a", fontWeight: 600 }}>B</span> = buy above the red candle&apos;s high · the arrow above a
        candle is the exit with its result in R (green = profit, red = loss) · <span style={{ color: "#d97706", fontWeight: 600 }}>orange</span> = 20 SMA ·
        lower pane = RSI(14) with the 58-65 band. {focus ? "Zoomed to the trade you clicked; its red high and stop are drawn." : "Click a trade below to zoom to it."}
      </p>
      <div ref={box} className="so-chart" />
    </div>
  );
}
