import type { SeriesMarker, Time } from "lightweight-charts";
import type { OHLCBar } from "./chartTypes";

/** Astro marks on the chart (owner, 23 Dec 2026: "vedic me kya kar sakte hai"): eclipses, Amavasya / Purnima, planets
 *  changing sign and turning retrograde / direct, from the Swiss Ephemeris /api/panchang/events. Shown as small marks
 *  above the candles when "Astro events" is ticked in Indicators - a second view to compare with price, not a signal. */
const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";
export type AstroEvent = { day: string; at?: number; kind: "eclipse" | "moon" | "ingress" | "station"; title: string; planet: string }; // at: minutes after IST midnight

const GLYPH: Record<string, string> = { Sun: "☉", Moon: "☽", Mars: "♂", Mercury: "☿", Jupiter: "♃", Venus: "♀", Saturn: "♄", Rahu: "☊" };
export const ASTRO_COLOR: Record<AstroEvent["kind"], string> = { eclipse: "#9333ea", moon: "#64748b", ingress: "#2563eb", station: "#d97706" };
const chunks = new Map<string, Promise<AstroEvent[]>>();

const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Events from `from` to 30 days ahead of today, fetched in 360-day pieces and kept for the visit. */
export async function astroEvents(from: string): Promise<AstroEvent[]> {
  const end = new Date(Date.now() + 120 * 864e5);
  const parts: Promise<AstroEvent[]>[] = [];
  for (let y = new Date(`${from.slice(0, 4)}-01-01T00:00:00Z`); y < end; y = new Date(y.getTime() + 360 * 864e5)) {
    const k = iso(y);
    if (!chunks.has(k)) {
      chunks.set(k, fetch(`${API_BASE}/api/panchang/events?start=${k}&days=360`).then((r) => (r.ok ? r.json() : [])).catch(() => { chunks.delete(k); return []; }));
    }
    parts.push(chunks.get(k)!);
  }
  const seen = new Set<string>();
  return (await Promise.all(parts)).flat().filter((e) => { const k = e.day + e.title; if (seen.has(k)) return false; seen.add(k); return true; });
}

export const astroShort = (e: AstroEvent) => {
  const g = GLYPH[e.planet] ?? "";
  if (e.kind === "eclipse") return `${g} Grahan`;
  if (e.kind === "moon") return e.title === "Amavasya" ? "● Amavasya" : "○ Purnima";
  if (e.kind === "station") return `${g} ${e.title.includes("retro") ? "R" : "D"}`;
  return `${g}→${e.title.split(" enters ")[1] ?? ""}`;
};

/** One mark per event on the first bar of its day (daily) or the bar whose period holds it (weekly / monthly / intraday). */
export function astroMarkers(events: AstroEvent[], bars: OHLCBar[], kinds: Set<AstroEvent["kind"]>): SeriesMarker<Time>[] {
  if (!bars.length) return [];
  const out: SeriesMarker<Time>[] = [];
  const times = bars.map((b) => b.time as number);
  for (const e of events) {
    if (!kinds.has(e.kind)) continue;
    const t = Date.parse(`${e.day}T03:45:00Z`) / 1000; // 09:15 IST
    if (t < times[0] || t > times[times.length - 1] + 40 * 86400) continue;
    let i = times.length - 1;
    for (let lo = 0, hi = times.length - 1; lo <= hi;) { const m = (lo + hi) >> 1; if (times[m] <= t + 6 * 3600) { i = m; lo = m + 1; } else hi = m - 1; }
    out.push({ time: times[i] as Time, position: "aboveBar", shape: "circle", size: 0.6, color: ASTRO_COLOR[e.kind], text: astroShort(e) });
  }
  return out.sort((a, b) => (a.time as number) - (b.time as number));
}
