import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useMarketOpen } from "../hooks/useMarketOpen";

const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";
const ENABLED_KEY = "oneRedLiveAlerts";
const ERROR_RETRY_MS = 5 * 60_000; // the evening list could not be read: asked again a few minutes later

export type OneRedTrigger = {
  key: string; symbol: string; tf: string; entry: number; stop: number; ltp: number; at: string;
  red_date?: string; fno?: boolean; leading_sector?: boolean; strong_sector?: boolean; sector?: string | null;
};
/** Star grade of the trend behind a daily rally (eod/one_red_scan.py grade()). */
export type Grade = "10" | "7" | "ath" | "support" | "trend" | "side";

/** A red candle forming today on a stock whose rally was running at the last close (Angel One live). */
export type OneRedForming = {
  symbol: string; greens?: number; rally_pct?: number; fno?: boolean; leading_sector?: boolean; strong_sector?: boolean;
  sector?: string | null; tf?: string; rally_from?: string; turnover_cr?: number; a_group?: boolean; grade?: Grade;
  ltp: number; open: number; high: number; low: number; entry: number; stop: number; risk_pct: number;
};
export type OneRedLiveStatus = "off" | "connecting" | "live" | "closed" | "error";

type Value = {
  enabled: boolean;
  setEnabled: (on: boolean) => void;
  status: OneRedLiveStatus;
  setups: number;
  /** symbol -> last price, for the stocks of the One Red list */
  quotes: Record<string, number>;
  /** "SYMBOL:tf" -> the trigger, everything seen today */
  triggers: Record<string, OneRedTrigger>;
  /** triggers that arrived while this page was open, newest last - the popups */
  alerts: OneRedTrigger[];
  dismiss: (key: string) => void;
  /** One Red candles forming today (live), and whether the day has closed */
  forming: OneRedForming[];
  formingFinal: boolean;
  /** the session (yyyy-mm-dd) those candles belong to - after the close it is the day that just ended */
  formingDay: string | null;
  /** the One Red page keeps the live list (today's red candles, prices) while it is open, even with popups off */
  watch: () => () => void;
};

const OneRedLiveContext = createContext<Value | null>(null);

// Each setup pops up at most once a day on this device (2026-12-21): every Render restart forgot the day's triggers,
// so stocks already above their entry came up again after each deploy.
const SHOWN_KEY = "oneRedAlertsShown";
function istDay(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}
function shownToday(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "null") as { day: string; keys: string[] } | null;
    return new Set(raw && raw.day === istDay() ? raw.keys : []);
  } catch {
    return new Set();
  }
}
function markShown(keys: string[]): void {
  try {
    const all = shownToday();
    for (const k of keys) all.add(k);
    localStorage.setItem(SHOWN_KEY, JSON.stringify({ day: istDay(), keys: [...all] }));
  } catch {
    /* storage blocked: popups may repeat after a restart, nothing worse */
  }
}

function readEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) !== "off";
  } catch {
    return true;
  }
}

/**
 * Live One Red entry alerts (2026-12-21, owner: "Entry ka trigger ... zaroor live hona chahiye ... alret tayar karo ...
 * pop up bhi scanner me"). App-wide, so the popup comes on any page: in market hours one SSE connection to
 * /api/live/one-red, which watches the evening list's waiting setups on Angel One's WebSocket and sends a trigger the
 * moment a price reaches the entry (red high + 5 paise). Switched off on the One Red page, it closes the connection and
 * the server drops the subscriptions. Outside market hours the server says so and the connection is closed here; it
 * opens again when the session starts (useMarketOpen) - an app opened before 9:15 used to stay off all day (2026-12-29).
 * The switch is for the popups only: while the One Red page is open (watch()) the list stays live without them.
 */
export function OneRedLiveProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabledState] = useState(readEnabled);
  const [status, setStatus] = useState<OneRedLiveStatus>("off");
  const [setups, setSetups] = useState(0);
  const [quotes, setQuotes] = useState<Record<string, number>>({});
  const [triggers, setTriggers] = useState<Record<string, OneRedTrigger>>({});
  const [alerts, setAlerts] = useState<OneRedTrigger[]>([]);
  const [forming, setForming] = useState<OneRedForming[]>([]);
  const [formingFinal, setFormingFinal] = useState(false);
  const [formingDay, setFormingDay] = useState<string | null>(null);
  const [watchers, setWatchers] = useState(0);
  const marketOpen = useMarketOpen();
  const enabledRef = useRef(enabled);
  useEffect(() => { enabledRef.current = enabled; }, [enabled]);
  const active = enabled || watchers > 0;

  const setEnabled = useCallback((on: boolean) => {
    setEnabledState(on);
    try {
      localStorage.setItem(ENABLED_KEY, on ? "on" : "off");
    } catch {
      /* storage blocked: the switch still works for this visit */
    }
  }, []);
  const dismiss = useCallback((key: string) => setAlerts((cur) => cur.filter((a) => a.key !== key)), []);
  const watch = useCallback(() => {
    setWatchers((n) => n + 1);
    return () => setWatchers((n) => n - 1);
  }, []);

  useEffect(() => { if (!enabled) setAlerts([]); }, [enabled]);

  useEffect(() => {
    if (!active) {
      setStatus("off");
      setQuotes({});
      return;
    }
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const open = () => {
    setStatus("connecting");
    source = new EventSource(`${API_BASE}/api/live/one-red`);
    source.addEventListener("status", (event) => {
      try {
        const s = JSON.parse((event as MessageEvent).data) as { market: string; error?: string; setups?: number };
        if (s.market !== "MARKET_OPEN") {
          setStatus("closed"); // opened again by this effect when the session starts (marketOpen in its deps)
          stopped = true;
          source.close();
        } else if (s.error) {
          setStatus("error");
          source.close();
          clearTimeout(retry);
          retry = setTimeout(() => { if (!stopped) open(); }, ERROR_RETRY_MS);
        } else {
          setSetups(s.setups ?? 0);
          setStatus("live");
        }
      } catch {
        /* a bad status message never breaks the app */
      }
    });
    source.addEventListener("forming", (event) => {
      try {
        const f = JSON.parse((event as MessageEvent).data) as { rows: OneRedForming[]; final?: boolean; day?: string };
        setForming(f.rows ?? []);
        setFormingFinal(!!f.final);
        setFormingDay(f.day ?? null);
      } catch {
        /* skip a bad packet */
      }
    });
    source.addEventListener("quotes", (event) => {
      try {
        const { q } = JSON.parse((event as MessageEvent).data) as { q: Record<string, number> };
        setQuotes((cur) => ({ ...cur, ...q }));
        setStatus("live");
      } catch {
        /* skip a bad packet */
      }
    });
    source.addEventListener("triggers", (event) => {
      try {
        const { t, earlier } = JSON.parse((event as MessageEvent).data) as { t: OneRedTrigger[]; earlier?: boolean };
        setTriggers((cur) => {
          const next = { ...cur };
          for (const x of t) next[x.key] = x;
          return next;
        });
        // the ones from before this page opened are marked in the list, without a popup each
        // popups only for stocks of a strong or a leading sector (owner, 2026-12-21: "hame bus strong sector or
        // leading sector ke hi toh chahiye") - the server sends only those; this keeps it so if it ever sends more
        if (!enabledRef.current) return; // popups off: the list still marks them
        const seen = shownToday();
        const wanted = t.filter((x) => (x.strong_sector || x.leading_sector) && !seen.has(x.key));
        if (wanted.length) markShown(wanted.map((x) => x.key));
        if (!earlier && wanted.length) setAlerts((cur) => [...cur.filter((a) => !wanted.some((x) => x.key === a.key)), ...wanted].slice(-6));
      } catch {
        /* skip a bad packet */
      }
    });
    // EventSource retries a dropped connection by itself, but not an HTTP error (e.g. a 404 while Render restarts
    // into a new deploy): it closes for good and the page sat on "connecting" (2026-12-21). Then it is opened again.
    source.onerror = () => {
      setStatus((cur) => (cur === "closed" || cur === "error" ? cur : "connecting"));
      if (source.readyState === EventSource.CLOSED && !stopped) {
        clearTimeout(retry);
        retry = setTimeout(() => { if (!stopped) open(); }, 10_000);
      }
    };
    };
    open();
    return () => {
      stopped = true;
      clearTimeout(retry);
      source.close();
    };
  }, [active, marketOpen]);

  return (
    <OneRedLiveContext.Provider value={{ enabled, setEnabled, status, setups, quotes, triggers, alerts, dismiss, forming, formingFinal, formingDay, watch }}>
      {children}
    </OneRedLiveContext.Provider>
  );
}

export function useOneRedLive(): Value {
  const v = useContext(OneRedLiveContext);
  if (!v) throw new Error("useOneRedLive must be used inside OneRedLiveProvider");
  return v;
}
