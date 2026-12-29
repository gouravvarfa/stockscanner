import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { eodBust, eodFetch, useEodTick } from "../hooks/useEodTick";
import { useMarketOpen } from "../hooks/useMarketOpen";
import {
  LIVE_STRATEGIES, MINOR_STRATEGIES, classify, classifyMinor, istDay,
  type Intraday, type LiveBase, type LiveStrategy, type MinorRow, type MinorStrategy, type Row,
} from "../services/liveStrategies";

const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";
const ENABLED_KEY = "liveStrategyAlerts";
const SHOWN_KEY = "liveStrategyAlertsShown";

export type LiveStatus = "off" | "connecting" | "live" | "closed" | "error";
export type StrategyAlert = {
  key: string; strategy: LiveStrategy | MinorStrategy; symbol: string; at: string; ltp: number | null;
  d: number; w: number | null; m: number | null; sector: string | null; fno: boolean;
  /** Minor GFS alerts: hourly and 15-minute RSI */
  h?: number | null; m15?: number | null;
};
export type Lists = Record<LiveStrategy, ReturnType<typeof classify>>;
export type MinorLists = Record<MinorStrategy, MinorRow[]>;

type Value = {
  base: LiveBase | null | undefined;
  status: LiveStatus;
  quotes: Record<string, number>;
  /** the day of the closing prices sent after 15:30 (null until then) */
  closeDay: string | null;
  lists: Lists | null;
  /** Minor GFS: hourly / 15-minute states from the server (null until the first message, market hours only) */
  intraday: Intraday | null;
  minor: MinorLists | null;
  /** "STRATEGY:SYMBOL" -> HH:MM when it first qualified live today (while the app was open) */
  since: Record<string, string>;
  enabled: boolean;
  setEnabled: (on: boolean) => void;
  alerts: StrategyAlert[];
  dismiss: (key: string) => void;
  /** the Live Strategies page keeps prices flowing while it is open, even with alerts off */
  watch: () => () => void;
};

const Ctx = createContext<Value | null>(null);

function shownToday(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "null") as { day: string; keys: string[] } | null;
    return new Set(raw && raw.day === istDay() ? raw.keys : []);
  } catch {
    return new Set();
  }
}
function markShown(keys: string[]) {
  try {
    const all = shownToday();
    for (const k of keys) all.add(k);
    localStorage.setItem(SHOWN_KEY, JSON.stringify({ day: istDay(), keys: [...all] }));
  } catch {
    /* storage blocked */
  }
}
const hhmm = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(11, 16);

/**
 * Live strategy preview, app-wide (2026-12-21, owner: "Strategy One, GFS, Advanced GFS, 50 GFS ... live ... inka bhi
 * alret aye browser par bhi or laptop me bhi"). Reads the evening base once (eod/live_base.json, ~40 KB gzipped), and
 * in market hours opens one SSE connection to /api/live/strategies for the prices of its strong / leading sector stocks.
 * The maths runs here (see services/liveStrategies.ts): a stock that newly qualifies today pops up once a day.
 */
export function LiveStrategiesProvider({ children }: { children: ReactNode }) {
  const tick = useEodTick();
  const [base, setBase] = useState<LiveBase | null | undefined>(undefined);
  const [status, setStatus] = useState<LiveStatus>("off");
  const [quotes, setQuotes] = useState<Record<string, number>>({});
  const [closeDay, setCloseDay] = useState<string | null>(null);
  const [intraday, setIntraday] = useState<Intraday | null>(null);
  const [since, setSince] = useState<Record<string, string>>({});
  const [alerts, setAlerts] = useState<StrategyAlert[]>([]);
  const [watchers, setWatchers] = useState(0);
  const [enabled, setEnabledState] = useState(() => {
    try { return localStorage.getItem(ENABLED_KEY) !== "off"; } catch { return true; }
  });
  const setEnabled = useCallback((on: boolean) => {
    setEnabledState(on);
    try { localStorage.setItem(ENABLED_KEY, on ? "on" : "off"); } catch { /* storage blocked */ }
  }, []);
  const dismiss = useCallback((key: string) => setAlerts((cur) => cur.filter((a) => a.key !== key)), []);
  const watch = useCallback(() => {
    setWatchers((n) => n + 1);
    return () => setWatchers((n) => n - 1);
  }, []);

  useEffect(() => {
    let alive = true;
    eodFetch(`live_base.json?${eodBust()}`, { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (alive) setBase((cur) => (j && j.data_as_of ? (j as LiveBase) : tick ? cur : null)); })
      .catch(() => { if (alive) setBase((cur) => (tick ? cur : null)); });
    return () => { alive = false; };
  }, [tick]);

  const active = !!base && (enabled || watchers > 0);
  // closed at a "market shut" status, opened again when the session starts (an app opened before 9:15, 2026-12-29)
  const marketOpen = useMarketOpen();
  useEffect(() => {
    if (!active) {
      setStatus("off");
      return;
    }
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const open = () => {
      setStatus("connecting");
      source = new EventSource(`${API_BASE}/api/live/strategies`);
      source.addEventListener("status", (event) => {
        try {
          const s = JSON.parse((event as MessageEvent).data) as { market: string; error?: string };
          if (s.market !== "MARKET_OPEN" || s.error) {
            setStatus(s.error ? "error" : "closed");
            stopped = true;
            source.close();
          } else setStatus("live");
        } catch { /* a bad status message never breaks the app */ }
      });
      source.addEventListener("intraday", (event) => {
        try {
          setIntraday(JSON.parse((event as MessageEvent).data) as Intraday);
        } catch { /* skip a bad packet */ }
      });
      source.addEventListener("quotes", (event) => {
        try {
          const { q, final, day } = JSON.parse((event as MessageEvent).data) as { q: Record<string, number>; final?: boolean; day?: string };
          setQuotes((cur) => ({ ...cur, ...q }));
          if (final) setCloseDay(day ?? null); // closing prices after 15:30; the "closed" status follows
          else setStatus("live");
        } catch { /* skip a bad packet */ }
      });
      // an HTTP error (Render restarting into a deploy) closes EventSource for good: open it again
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

  const lists = useMemo<Lists | null>(() => {
    if (!base) return null;
    const day = istDay();
    return Object.fromEntries(LIVE_STRATEGIES.map((n) => [n, classify(base, n, quotes, day)])) as Lists;
  }, [base, quotes]);
  const minor = useMemo<MinorLists | null>(() => {
    if (!base || !intraday) return null;
    const day = istDay();
    return Object.fromEntries(MINOR_STRATEGIES.map((n) => [n, classifyMinor(base, n, quotes, intraday, day)])) as MinorLists;
  }, [base, quotes, intraday]);

  // new live qualifiers: stamped with the time, and one popup a day each (only ones not in the evening list)
  const enabledRef = useRef(enabled);
  useEffect(() => { enabledRef.current = enabled; }, [enabled]);
  useEffect(() => {
    if (!lists) return;
    const fresh: StrategyAlert[] = [];
    const stamp: Record<string, string> = {};
    const at = hhmm();
    for (const name of LIVE_STRATEGIES) {
      for (const row of lists[name].now as Row[]) {
        if (!row.r.live || row.wasIn) continue;
        const key = `${name}:${row.symbol}`;
        stamp[key] = at;
        fresh.push({ key, strategy: name, symbol: row.symbol, at, ltp: row.ltp, d: row.r.d, w: row.r.w, m: row.r.m,
          sector: row.stock.sector, fno: row.stock.fno });
      }
    }
    // Minor GFS has no evening list: every live qualifier is new today (shown with its hourly / 15-minute RSI)
    if (minor) for (const name of MINOR_STRATEGIES) {
      for (const row of minor[name]) {
        if (row.ltp == null) continue;
        const key = `${name}:${row.symbol}`;
        stamp[key] = at;
        fresh.push({ key, strategy: name, symbol: row.symbol, at, ltp: row.ltp, d: row.r.d, w: null, m: null,
          h: row.r.h, m15: row.r.m15, sector: row.stock.sector, fno: row.stock.fno });
      }
    }
    setSince((cur) => {
      const add = Object.keys(stamp).filter((k) => !(k in cur));
      return add.length ? { ...cur, ...Object.fromEntries(add.map((k) => [k, stamp[k]])) } : cur;
    });
    if (!enabledRef.current) return;
    const seen = shownToday();
    const pop = fresh.filter((a) => !seen.has(a.key));
    if (!pop.length) return;
    markShown(pop.map((a) => a.key));
    setAlerts((cur) => [...cur, ...pop].slice(-6));
  }, [lists, minor]);

  useEffect(() => { if (!enabled) setAlerts([]); }, [enabled]);

  return (
    <Ctx.Provider value={{ base, status, quotes, closeDay, lists, intraday, minor, since, enabled, setEnabled, alerts, dismiss, watch }}>
      {children}
    </Ctx.Provider>
  );
}

export function useLiveStrategies(): Value {
  const v = useContext(Ctx);
  if (!v) throw new Error("useLiveStrategies must be used inside LiveStrategiesProvider");
  return v;
}
