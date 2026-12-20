import { useEffect, useState } from "react";

const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";

export type LiveHeatmapStatus = "off" | "connecting" | "live" | "closed" | "error";
/** symbol -> [last price, day change %] */
export type LiveQuotes = Record<string, [number, number | null]>;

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

  useEffect(() => {
    if (!enabled) {
      setStatus("off");
      setQuotes({});
      setUpdatedAt(null);
      return;
    }
    setStatus("connecting");
    const source = new EventSource(`${API_BASE}/api/live/heatmap`);
    source.addEventListener("status", (event) => {
      try {
        const s = JSON.parse((event as MessageEvent).data) as { market: string; error?: string };
        setMarket(s.market);
        if (s.market !== "MARKET_OPEN") {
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
        setQuotes((cur) => ({ ...cur, ...q }));
        setUpdatedAt(new Date());
        setStatus("live");
      } catch {
        /* skip a bad packet */
      }
    });
    source.onerror = () => setStatus((cur) => (cur === "closed" || cur === "error" ? cur : "connecting"));
    return () => source.close();
  }, [enabled]);

  return { quotes, status, market, updatedAt };
}
