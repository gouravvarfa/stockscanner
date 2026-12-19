import { useEffect, useMemo, useState } from "react";
import { istToday, NSE_HOLIDAY_NAMES } from "../data/nseHolidays";
import { eodBust, eodFetch } from "../hooks/useEodTick";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const KEY = "scanner.marketNotice.closed";
const AHEAD = 3; // owner, 19 Dec 2026: "3 din pehle hi ane lag pop up sabse uppar ache se"

type Events = {
  companies?: { date: string; symbol: string; company: string; purpose: string; heavy: boolean }[];
  heavy?: { symbol: string; company: string; next: { date: string; purpose: string } | null }[];
  upcoming?: { date: string; name: string }[];
};
export type Notice = { id: string; kind: "holiday" | "company" | "market"; date: string; inDays: number; title: string };

const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;

/** NSE holidays, heavyweight company events and market events (Budget, RBI) from today up to 3 days ahead. */
export function marketNotices(ev: Events | null, now = new Date()): Notice[] {
  const start = istToday(now);
  start.setHours(0, 0, 0, 0);
  const inDays = new Map<string, number>();
  for (let i = 0; i <= AHEAD; i++) { const d = new Date(start); d.setDate(d.getDate() + i); inDays.set(iso(d), i); }
  const out: Notice[] = [];
  for (const [date, i] of inDays) if (NSE_HOLIDAY_NAMES[date]) out.push({ id: `h:${date}`, kind: "holiday", date, inDays: i, title: NSE_HOLIDAY_NAMES[date] });
  const seen = new Set<string>();
  const company = (date: string, symbol: string, name: string, purpose: string) => {
    const k = `${symbol}:${date}`;
    if (!inDays.has(date) || seen.has(k)) return;
    seen.add(k);
    out.push({ id: `c:${k}`, kind: "company", date, inDays: inDays.get(date)!, title: `${name.replace(/ (Ltd\.?|Limited)$/i, "")} (${symbol}) — ${purpose}` });
  };
  for (const h of ev?.heavy ?? []) if (h.next) company(h.next.date, h.symbol, h.company, h.next.purpose);
  for (const c of ev?.companies ?? []) if (c.heavy) company(c.date, c.symbol, c.company, c.purpose);
  for (const m of ev?.upcoming ?? []) if (inDays.has(m.date)) out.push({ id: `m:${m.date}:${m.name}`, kind: "market", date: m.date, inDays: inDays.get(m.date)!, title: m.name });
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
}

const when = (n: Notice) => {
  if (n.inDays === 0) return "Today";
  if (n.inDays === 1) return "Tomorrow";
  const d = new Date(`${n.date}T00:00:00`);
  return `${DAYS[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]}`;
};
const LINE = { holiday: "Market holiday", company: "Heavyweight event", market: "Market event" } as const;

/** A notice at the top of every page (owner, 19 Dec 2026: "jis jis din chutti rahegi ... kisi bhi occasion ki", "ki
 * tuesday ko iski chutti hai", "koi event day hai kisi heavy company ka wah bhi pop me aaye"). Closing it hides these
 * notices until a new one comes. */
export function HolidayBanner() {
  const [ev, setEv] = useState<Events | null>(null);
  useEffect(() => {
    let alive = true;
    eodFetch(`events.json?${eodBust()}`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (alive) setEv(j); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const notices = useMemo(() => marketNotices(ev), [ev]);
  const sig = notices.map((n) => n.id).join("|");
  const [closed, setClosed] = useState(() => { try { return localStorage.getItem(KEY); } catch { return null; } });
  if (!notices.length || closed === sig) return null;
  const close = () => { try { localStorage.setItem(KEY, sig); } catch { /* storage blocked */ } setClosed(sig); };
  return (
    <div className="holiday-banner" role="status">
      <span className="holiday-banner-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" />
        </svg>
      </span>
      <ul className="holiday-banner-list">
        {notices.map((n) => (
          <li key={n.id}>
            <span className={`holiday-tag holiday-tag-${n.kind}`}>{LINE[n.kind]}</span>
            <b>{when(n)}</b> — {n.title}
            {n.kind === "holiday" && <span className="muted">{n.inDays === 0 ? " · NSE is shut today; no update tonight." : " · NSE stays shut; no update that evening."}</span>}
          </li>
        ))}
      </ul>
      <button type="button" className="holiday-banner-close" aria-label="Close" onClick={close}>×</button>
    </div>
  );
}
