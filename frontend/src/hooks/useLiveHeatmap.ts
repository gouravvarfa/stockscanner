import { useEffect, useState } from "react";
import { useMarketOpen } from "./useMarketOpen";

const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";

export type LiveHeatmapStatus = "off" | "connecting" | "live" | "closed" | "error";
/** symbol -> [last price, day change %] */
export type LiveQuotes = Record<string, [number, number | null]>;

// the day's last live values, kept on this device (owner, 2026-12-21: "heatmap jaha band hua waha hi sab choddo"):
// after the close - and after a reload - the map stays where the market closed
const LAST_KEY = "heatmapLastLive";
const SAVE_EVERY_MS = 15_000;
function loadLast(): { at: Date; q: LiveQuotes } | null {
  try {
    const d = JSON.parse(localStorage.getItem(LAST_KEY) ?? "null") as { at: string; q: LiveQuotes } | null;
    if (!d?.at || !d.q) return null;
    const at = new Date(d.at);
    return Number.isFinite(at.getTime()) && Date.now() - at.getTime() < 5 * 86_400_000 ? { at, q: d.q } : null;
  } catch { return null; }
}

/**
 * Live Heatmap (2026-12-20, owner: "heatmap automatically or live chale ... subscribe hokar ... jab hmm onn kare bus
 * tab on ho ... koi load nhi padhna chahiye"). Only while `enabled` (the page's Live switch): one SSE connection to
 * /api/live/heatmap, which subscribes the Heatmap stocks on Angel One's WebSocket and sends the changed day % every
 * 2 seconds. Switching off or leaving the page closes it and the server drops the subscriptions. Outside market hours
 * the server says so and the connection is closed here (EventSource would otherwise keep reconnecting).
 */
export function useLiveHeatmap(enabled: boolean) {
  const [quotes, setQuotes] = useState<LiveQuotes>({});
  const [status, setStatus] = useState<LiveHeatmapStatus>("off");
  const [market, setMarket] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  // the page left open from before 9:15 goes live when the session starts (2026-12-29)
  const marketOpen = useMarketOpen();

  useEffect(() => {
    if (!enabled) {
      setStatus("off");
      setQuotes({});
      setUpdatedAt(null);
      return;
    }
    setStatus("connecting");
    let lastSave = 0;
    let latest: LiveQuotes = {};
    const save = (force = false) => {
      if (!Object.keys(latest).length || (!force && Date.now() - lastSave < SAVE_EVERY_MS)) return;
      lastSave = Date.now();
      try { localStorage.setItem(LAST_KEY, JSON.stringify({ at: new Date().toISOString(), q: latest })); } catch { /* storage full */ }
    };
    const source = new EventSource(`${API_BASE}/api/live/heatmap`);
    source.addEventListener("status", (event) => {
      try {
        const s = JSON.parse((event as MessageEvent).data) as { market: string; error?: string };
        setMarket(s.market);
        if (s.market !== "MARKET_OPEN") {
          save(true);
          // nothing streamed this visit (opened after the close / reloaded): the last values saved on this device
          if (!Object.keys(latest).length) {
            const last = loadLast();
            if (last) { setQuotes(last.q); setUpdatedAt(last.at); }
          }
          setStatus("closed");
          source.close();
        } else if (s.error) {
          setStatus("error");
          source.close();
        }
      } catch {
        /* a bad status message never breaks the page */
      }
    });
    source.addEventListener("quotes", (event) => {
      try {
        const { q } = JSON.parse((event as MessageEvent).data) as { q: LiveQuotes };
        latest = { ...latest, ...q };
        setQuotes((cur) => ({ ...cur, ...q }));
        setUpdatedAt(new Date());
        save();
        setStatus("live");
      } catch {
        /* skip a bad packet */
      }
    });
    source.onerror = () => setStatus((cur) => (cur === "closed" || cur === "error" ? cur : "connecting"));
    return () => { save(true); source.close(); };
  }, [enabled, marketOpen]);

  return { quotes, status, market, updatedAt };
}
