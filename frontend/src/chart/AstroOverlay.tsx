import { useEffect, useMemo, useState } from "react";
import { ASTRO_COLOR, astroEvents, astroShort, type AstroEvent } from "./astroMarkers";

/**
 * Astro events as vertical lines across the chart, like TradingView's Vedic transit scripts (owner, 23 Dec 2026:
 * "esa chart aana chahiye or age ka time bhi dikhna chahiye"). Past events sit on the bar of their day; events still
 * ahead are drawn in the empty space right of the last candle, counted in trading days (or weeks / months), dashed and
 * dated, so the next eclipse or retrograde is visible before it comes. Pointer events pass through to the chart.
 */
const DAY = 86400;
const weekdaysBetween = (a: number, b: number) => { // trading days after day a up to day b (weekends skipped)
  let n = 0;
  for (let t = a + DAY; t <= b; t += DAY) { const wd = new Date(t * 1000).getUTCDay(); if (wd !== 0 && wd !== 6) n++; }
  return n;
};

export function AstroOverlay({ timeframe, barTimes, xOfLogical, wrapRef }: {
  timeframe: string; barTimes: () => number[]; xOfLogical: (l: number) => number | null; wrapRef: React.RefObject<HTMLDivElement | null>;
}) {
  const [events, setEvents] = useState<AstroEvent[]>([]);
  const [, setFrame] = useState(0);
  const times = barTimes();
  const first = times[0];
  useEffect(() => {
    if (!first) return;
    let live = true;
    const from = new Date(first * 1000).toISOString().slice(0, 10);
    void astroEvents(from < "2016-01-01" ? "2016-01-01" : from).then((e) => { if (live) setEvents(e); });
    return () => { live = false; };
  }, [first]);
  // follow pan / zoom: re-render only when the time scale moved
  useEffect(() => {
    let id = 0, sig = "";
    const loop = () => { const k = `${xOfLogical(0)}|${xOfLogical(100)}|${wrapRef.current?.clientWidth}`; if (k !== sig) { sig = k; setFrame((f) => (f + 1) % 1e6); } id = requestAnimationFrame(loop); };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [xOfLogical, wrapRef]);

  const placed = useMemo(() => {
    if (!times.length) return [];
    const last = times[times.length - 1];
    const intraday = !["1D", "1W", "1M"].includes(timeframe);
    // intraday: bars in the last day, to step future days
    const perDay = intraday ? Math.max(1, times.filter((t) => t > last - 20 * 3600).length) : 1;
    return events.map((e) => {
      const t = Date.parse(`${e.day}T00:00:00Z`) / 1000 + (intraday ? Math.max(e.at ?? 0, 555) * 60 : 0); // candle times are Indian wall-clock as UTC
      let l: number;
      let future = false;
      if (t <= last + (intraday ? 6 * 3600 : timeframe === "1D" ? 6 * 3600 : timeframe === "1W" ? 7 * DAY : 31 * DAY)) {
        if (t < times[0]) return null;
        let i = 0;
        if (intraday) { // first bar of that day (09:15)
          i = times.length - 1;
          for (let lo = 0, hi = times.length - 1; lo <= hi;) { const m = (lo + hi) >> 1; if (times[m] >= t - 60) { i = m; hi = m - 1; } else lo = m + 1; }
        } else {
          for (let lo = 0, hi = times.length - 1; lo <= hi;) { const m = (lo + hi) >> 1; if (times[m] <= t + 6 * 3600) { i = m; lo = m + 1; } else hi = m - 1; }
        }
        l = i;
      } else {
        future = true;
        const lastDay = Math.floor(last / DAY) * DAY, evDay = Math.floor(t / DAY) * DAY;
        const td = weekdaysBetween(lastDay, evDay);
        l = times.length - 1 + (timeframe === "1W" ? Math.ceil(td / 5) : timeframe === "1M" ? Math.ceil(td / 21) : td * perDay);
      }
      return { e, l, future };
    }).filter((x): x is { e: AstroEvent; l: number; future: boolean } => x != null);
  }, [events, times.length, times[times.length - 1], timeframe]); // eslint-disable-line react-hooks/exhaustive-deps

  const W = wrapRef.current?.clientWidth ?? 0;
  const H = wrapRef.current?.clientHeight ?? 0;
  if (!W || !placed.length) return null;
  const right = W - 64; // the price scale
  // zoomed out (more than ~8 px a trading day is not available): only the big events, so the chart stays readable
  const pxPerBar = Math.abs((xOfLogical(100) ?? 0) - (xOfLogical(0) ?? 0)) / 100;
  const perDayPx = timeframe === "1W" ? pxPerBar / 5 : timeframe === "1M" ? pxPerBar / 21 : pxPerBar;
  const major = (e: AstroEvent) => e.kind === "eclipse" || e.kind === "station" || (e.kind === "ingress" && ["Jupiter", "Saturn", "Rahu"].includes(e.planet));
  const rows: number[] = [-1e9, -1e9, -1e9];
  const lines = placed.map(({ e, l, future }) => {
    if (perDayPx < 4 && !major(e) && !future) return null;
    const x = xOfLogical(l);
    if (x == null || x < 0 || x > right) return null;
    const label = future ? `${astroShort(e)} · ${new Date(`${e.day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" })}` : astroShort(e);
    const need = label.length * 6.2 + 12;
    const row = rows.findIndex((px) => x - px > need);
    if (row >= 0) rows[row] = x;
    return { key: e.day + e.title, x, row, label, color: ASTRO_COLOR[e.kind], future, title: `${e.title} · ${e.day}` };
  }).filter((x) => x != null);
  const base = H - 30; // labels sit just above the time axis, clear of the OHLC legend on top

  return (
    <div className="astro-ov" aria-hidden="true">
      <svg width={W} height={H}>
        {lines.map((ln) => (
          <line key={ln.key} x1={ln.x} x2={ln.x} y1={0} y2={H - 26} stroke={ln.color} strokeWidth={1}
            strokeOpacity={ln.future ? 0.75 : 0.45} strokeDasharray={ln.future ? "4 3" : undefined} />
        ))}
      </svg>
      {lines.filter((ln) => ln.row >= 0).map((ln) => (
        <span key={ln.key} className={`astro-tag${ln.future ? " future" : ""}`} title={ln.title}
          style={{ left: ln.x + 3, top: base - 17 * (ln.row + 1), color: ln.color, borderColor: ln.color }}>{ln.label}</span>
      ))}
    </div>
  );
}
