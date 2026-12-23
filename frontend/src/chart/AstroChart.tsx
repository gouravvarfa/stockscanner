import { useEffect, useRef, useState } from "react";
import { CandlestickSeries, ColorType, createChart, type IChartApi, type Time, type UTCTimestamp } from "lightweight-charts";
import { ASTRO_COLOR, astroEvents, astroShort, type AstroEvent } from "./astroMarkers";
import { useLiveChart, type LiveCandle } from "./useLiveChart";

/**
 * The Nakshatra-test chart (owner, 23 Dec 2026: "chart [Gann Square] sa dikhna chahiye", "simple karo koi rsi wagera
 * kuch nhi, bus lines aaye", "by default 15 minute"): only candles and the astro events as vertical lines. Like
 * GannChart, blank trading slots run past the last candle up to the last event ahead, so future dates sit on the time
 * axis and their lines (dashed) are drawn at the right place.
 */
const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";
export type AstroTf = "15m" | "1H" | "1D";
const STEP: Record<AstroTf, number> = { "15m": 900, "1H": 3600, "1D": 86400 };
// candle times are Indian wall-clock written as UTC (15m: 09:15 = 09:15Z; 1D: the date at 00:00Z)
const istMidnight = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000;
const istDay = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const isDark = () => document.documentElement.getAttribute("data-theme") === "dark";
type Line = { key: string; x: number; label: string; color: string; future: boolean; title: string; row: number };

export function AstroChart({ symbol, tf, onLast }: { symbol: string; tf: AstroTf; onLast?: (v: { t: number; c: number } | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [, setLast] = useState<{ t: number; c: number } | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // live ticks (owner, 23 Dec 2026: "chart par live ticks kyu nhi aarahi"): the same stream as the main chart
  const tickRef = useRef<((c: LiveCandle) => void) | null>(null);
  const { liveCandles } = useLiveChart(symbol, true);
  useEffect(() => { const c = liveCandles?.[tf]; if (c) tickRef.current?.(c); }, [liveCandles, tf]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let live = true;
    setState("loading"); setLines([]);
    const dark = isDark();
    const c = dark ? { bg: "#0f1115", text: "#c9ced6", grid: "#1d2129" } : { bg: "#ffffff", text: "#1a1d23", grid: "#eef0f3" };
    const chart = createChart(el, {
      layout: { background: { type: ColorType.Solid, color: c.bg }, textColor: c.text, fontFamily: "inherit", fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      timeScale: { borderColor: c.grid, rightOffset: 4, timeVisible: tf !== "1D" },
      rightPriceScale: { borderColor: c.grid },
      crosshair: { mode: 0 },
      kineticScroll: { mouse: false, touch: false },
      autoSize: true,
    });
    chartRef.current = chart;
    const series = chart.addSeries(CandlestickSeries, { upColor: "#089981", downColor: "#f23645", borderUpColor: "#089981", borderDownColor: "#f23645", wickUpColor: "#089981", wickDownColor: "#f23645" });
    let times: number[] = [];
    let events: AstroEvent[] = [];
    let lastReal = 0;
    type Bar = { time: number; open: number; high: number; low: number; close: number };
    let bars: Bar[] = [];
    let ahead: number[] = [];
    const apply = () => {
      const fut = ahead.filter((t) => t > lastReal);
      series.setData([
        ...bars.map((x) => ({ time: x.time as UTCTimestamp, open: x.open, high: x.high, low: x.low, close: x.close })),
        ...fut.map((t) => ({ time: t as UTCTimestamp })),
      ]);
      times = [...bars.map((x) => x.time), ...fut];
    };
    let pending: LiveCandle | null = null;
    let timer = 0;
    tickRef.current = (lc) => {
      pending = lc;
      if (timer || !bars.length) return;
      timer = window.setTimeout(() => {
        timer = 0;
        let c = pending; pending = null;
        if (!c || !live || !bars.length) return;
        const last = bars[bars.length - 1];
        // the live feed labels a bar by its END on the clock hour; these candles are labelled by their START from 09:15 -
        // so a tick goes into the bar of this moment, and takes its high / low only when the two bars are the same span
        let t: number, sameSpan = true;
        if (tf === "1D") t = istMidnight(istDay(c.time));
        else {
          const now = Math.floor(Date.now() / 1000) + 19800; // Indian wall-clock as UTC, like the candles
          const day = istMidnight(istDay(now)), open = day + 9 * 3600 + 900;
          t = open + Math.max(0, Math.floor((now - open) / STEP[tf])) * STEP[tf];
          sameSpan = c.time - STEP[tf] === t;
        }
        if (!sameSpan) c = { ...c, high: c.close, low: c.close, open: c.close };
        if (t < last.time) return;
        if (t === last.time) bars[bars.length - 1] = { ...last, high: Math.max(last.high, c.high, c.close), low: Math.min(last.low, c.low, c.close), close: c.close };
        else bars.push({ time: t, open: c.open, high: c.high, low: c.low, close: c.close });
        lastReal = bars[bars.length - 1].time;
        const range = chart.timeScale().getVisibleLogicalRange();
        apply();
        if (range) chart.timeScale().setVisibleLogicalRange(range);
        onLast?.({ t: lastReal, c: c.close });
        requestAnimationFrame(draw);
      }, 700);
    };

    const draw = () => {
      if (!live || !times.length) return;
      const W = el.clientWidth, H = el.clientHeight;
      setSize({ w: W, h: H });
      const ts = chart.timeScale();
      const right = W - (chart.priceScale("right").width() || 60);
      const range = ts.getVisibleRange();
      const spanDays = range ? ((range.to as number) - (range.from as number)) / 86400 : 999;
      const zoomedOut = spanDays > (tf === "1D" ? 400 : 60);
      const major = (e: AstroEvent) => e.kind === "eclipse" || e.kind === "station" || (e.kind === "ingress" && ["Jupiter", "Saturn", "Rahu"].includes(e.planet));
      const rows = [-1e9, -1e9, -1e9];
      const out: Line[] = [];
      for (const e of events) {
        const t0 = istMidnight(e.day) + (tf === "1D" ? 0 : (e.at ?? 0) * 60); // intraday: the candle of the exact moment (or the next one)
        let i = times.length; // first slot on or after that day
        for (let lo = 0, hi = times.length - 1; lo <= hi;) { const m = (lo + hi) >> 1; if (times[m] >= t0) { i = m; hi = m - 1; } else lo = m + 1; }
        if (i >= times.length || istDay(times[i]) !== e.day && times[i] - t0 > 4 * 86400) continue;
        const future = times[i] > lastReal;
        if (zoomedOut && !future && !major(e)) continue;
        const x = ts.timeToCoordinate(times[i] as Time);
        if (x == null || x < 0 || x > right) continue;
        const hm = e.at != null ? ` ${String(Math.floor(e.at / 60)).padStart(2, "0")}:${String(e.at % 60).padStart(2, "0")}` : "";
        const label = future ? `${astroShort(e)} · ${new Date(`${e.day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" })}${hm}` : astroShort(e);
        const row = rows.findIndex((px) => x - px > label.length * 6.2 + 12);
        if (row >= 0) rows[row] = x;
        out.push({ key: e.day + e.title, x, label, color: ASTRO_COLOR[e.kind], future, title: `${e.title} · ${e.day}${hm} IST`, row });
      }
      setLines(out);
    };

    void (async () => {
      try {
        const r = await fetch(`${API_BASE}/api/chart/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${tf}`);
        if (!r.ok) throw new Error(String(r.status));
        const d = (await r.json()) as { candles: { time: number; open: number; high: number; low: number; close: number }[] };
        if (!live) return;
        const k = d.candles ?? [];
        if (!k.length) throw new Error("empty");
        lastReal = k[k.length - 1].time;
        setLast({ t: lastReal, c: k[k.length - 1].close });
        onLast?.({ t: lastReal, c: k[k.length - 1].close });
        events = await astroEvents(istDay(k[0].time) < "2016-01-01" ? "2016-01-01" : istDay(k[0].time));
        if (!live) return;
        // blank trading slots ahead, up to the last event (at most 45 days for 15m / 1H, 120 for 1D)
        const lastEv = events.reduce((m, e) => (e.day > m ? e.day : m), istDay(lastReal));
        const cap = istMidnight(istDay(lastReal)) + (tf === "1D" ? 120 : 45) * 86400;
        const end = Math.min(istMidnight(lastEv) + 86400, cap);
        ahead = [];
        if (tf === "1D") {
          for (let t = lastReal + 86400; t <= end; t += 86400) { const wd = new Date(t * 1000).getUTCDay(); if (wd && wd !== 6) ahead.push(t); }
        } else {
          for (let day = istMidnight(istDay(lastReal)); day <= end; day += 86400) { // from today: the rest of this session first
            const wd = new Date(day * 1000).getUTCDay();
            if (!wd || wd === 6) continue;
            for (let t = day + 9 * 3600 + 900; t < day + 15 * 3600 + 1800; t += STEP[tf]) ahead.push(t);
          }
        }
        bars = k.map((x) => ({ time: x.time, open: x.open, high: x.high, low: x.low, close: x.close }));
        apply();
        // open on the recent stretch plus what is ahead
        const show = tf === "1D" ? 260 : tf === "1H" ? 7 * 60 : 25 * 12;
        chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, k.length - show), to: k.length + Math.min(ahead.length, Math.round(show / 3)) });
        setState("ready");
        requestAnimationFrame(draw);
      } catch {
        if (live) setState("error");
      }
    })();
    const onRange = () => requestAnimationFrame(draw);
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    const ro = new ResizeObserver(onRange);
    ro.observe(el);
    // pinch zooms the chart only, never the page
    const stop = (e: Event) => e.preventDefault();
    const pinch = (e: TouchEvent) => { if (e.touches.length > 1) e.preventDefault(); };
    const wheel = (e: WheelEvent) => { if (e.ctrlKey) e.preventDefault(); };
    ["gesturestart", "gesturechange", "gestureend"].forEach((n) => el.addEventListener(n, stop, { passive: false }));
    el.addEventListener("touchmove", pinch, { passive: false });
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      live = false;
      tickRef.current = null;
      if (timer) window.clearTimeout(timer);
      ro.disconnect();
      ["gesturestart", "gesturechange", "gestureend"].forEach((n) => el.removeEventListener(n, stop));
      el.removeEventListener("touchmove", pinch);
      el.removeEventListener("wheel", wheel);
      chart.remove();
      chartRef.current = null;
    };
  }, [symbol, tf]); // eslint-disable-line react-hooks/exhaustive-deps

  const base = size.h - 34;
  return (
    <div className="ac-wrap">
      <div className="ac-chart" ref={box} />
      {state === "ready" && size.w > 0 && (
        <div className="astro-ov" aria-hidden="true">
          <svg width={size.w} height={size.h}>
            {lines.map((ln) => <line key={ln.key} x1={ln.x} x2={ln.x} y1={0} y2={size.h - 28} stroke={ln.color} strokeWidth={1} strokeOpacity={ln.future ? 0.8 : 0.45} strokeDasharray={ln.future ? "4 3" : undefined} />)}
          </svg>
          {lines.filter((ln) => ln.row >= 0).map((ln) => (
            <span key={ln.key} className={`astro-tag${ln.future ? " future" : ""}`} title={ln.title} style={{ left: ln.x + 3, top: base - 17 * (ln.row + 1), color: ln.color, borderColor: ln.color }}>{ln.label}</span>
          ))}
        </div>
      )}
      {state === "loading" && <div className="ac-state">Loading {symbol}…</div>}
      {state === "error" && <div className="ac-state">Could not load {symbol} - try another timeframe or symbol.</div>}
    </div>
  );
}
