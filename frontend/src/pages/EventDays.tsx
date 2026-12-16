import { useEffect, useMemo, useState } from "react";
import { eodBust, eodFetch, useEodTick } from "../hooks/useEodTick";
import { useChart } from "../chart/ChartContext";

/**
 * Event Days (2026-12-05, user: only what is coming, kept up to date): one timeline of the coming days that move Nifty -
 * Budget, RBI policy, results and board meetings of Nifty 50 companies (announced to NSE, or expected from each
 * heavyweight's own past results dates) - grouped by month. Past reactions sit inside each heavyweight's History, and the
 * past Budget / election days at the bottom, closed. The evening job refreshes events.json.
 */
type Company = { date: string; symbol: string; company: string; purpose: string; desc: string; heavy: boolean };
type Past = { date: string; traded: string; day: number; before5: number | null; next5: number | null; next20: number | null };
type Meet = { date: string; purpose: string; stock: number; nifty: number; next5: number | null };
type Heavy = { symbol: string; company: string; next: { date: string; purpose: string } | null; rows: Meet[] };
type Events = {
  heavy?: Heavy[];
  companies: Company[];
  companies_as_of: string | null;
  upcoming: { date: string; name: string; note: string }[];
  past: { name: string; rows: Past[] }[];
};
type Kind = "budget" | "rbi" | "results" | "meeting";
type Item = {
  key: string; date: string; title: string; sub: string; kind: Kind; status: "announced" | "expected" | "scheduled";
  heavy: boolean; symbol?: string; history?: Heavy;
};
type Filter = "all" | "heavy" | "macro";

const day = (iso: string) => new Date(`${iso}T00:00:00`);
const fmt = (iso: string) => day(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const pct = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`);
const tone = (v: number | null) => (v == null ? "muted" : v >= 0 ? "wk-up" : "wk-down");
const KIND: Record<Kind, string> = { budget: "Budget", rbi: "RBI policy", results: "Results", meeting: "Board meeting" };
const STATUS = { announced: "Announced", expected: "Expected", scheduled: "Scheduled" };

function inDays(iso: string, today: string): string {
  const n = Math.round((day(iso).getTime() - day(today).getTime()) / 86400000);
  return n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`;
}

/** The likely next results date when NSE has none yet: the middle day of the last 5 results in the coming results month. */
export function expectedResults(rows: { date: string; purpose: string }[], today: string): string | null {
  const results = rows.filter((r) => /result/i.test(r.purpose));
  const [y, m] = today.split("-").map(Number);
  for (let k = 0; k < 12; k++) {
    const month = ((m - 1 + k) % 12) + 1;
    const year = y + Math.floor((m - 1 + k) / 12);
    const days = results.filter((r) => Number(r.date.slice(5, 7)) === month).slice(0, 5).map((r) => Number(r.date.slice(8, 10))).sort((a, b) => a - b);
    if (days.length < 3) continue;
    const iso = `${year}-${String(month).padStart(2, "0")}-${String(days[Math.floor(days.length / 2)]).padStart(2, "0")}`;
    if (iso >= today) return iso;
  }
  return null;
}

/** Every coming event, soonest first: an announced date always replaces the expected one of the same company. */
export function buildTimeline(data: Events, today: string): Item[] {
  const items: Item[] = [];
  for (const u of data.upcoming) {
    if (u.date < today) continue;
    const kind: Kind = /rbi/i.test(u.name) ? "rbi" : "budget";
    items.push({ key: `u-${u.date}-${u.name}`, date: u.date, title: u.name, sub: u.note, kind, status: /expected/i.test(u.note) ? "expected" : "scheduled", heavy: true });
  }
  const heavy = new Map((data.heavy ?? []).map((h) => [h.symbol, h]));
  const announced = new Set<string>();
  for (const c of data.companies) {
    if (c.date < today) continue;
    announced.add(c.symbol);
    const kind: Kind = /result/i.test(c.purpose) ? "results" : "meeting";
    items.push({ key: `c-${c.date}-${c.symbol}`, date: c.date, title: c.company, sub: c.purpose, kind, status: "announced", heavy: c.heavy, symbol: c.symbol, history: heavy.get(c.symbol) });
  }
  for (const h of data.heavy ?? []) {
    if (announced.has(h.symbol)) continue;
    if (h.next && h.next.date >= today) {
      items.push({ key: `h-${h.symbol}`, date: h.next.date, title: h.company, sub: h.next.purpose, kind: /result/i.test(h.next.purpose) ? "results" : "meeting", status: "announced", heavy: true, symbol: h.symbol, history: h });
      continue;
    }
    const guess = expectedResults(h.rows, today);
    if (guess) items.push({ key: `g-${h.symbol}`, date: guess, title: h.company, sub: "Quarterly results · date not announced yet, estimated from past years", kind: "results", status: "expected", heavy: true, symbol: h.symbol, history: h });
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || Number(b.heavy) - Number(a.heavy) || a.title.localeCompare(b.title));
}

function Record({ h }: { h: Heavy }) {
  if (!h.rows.length) return null;
  const up = h.rows.filter((r) => r.stock > 0).length;
  const avg = h.rows.reduce((a, r) => a + Math.abs(r.stock), 0) / h.rows.length;
  return <span className="ev-record">Up {up} of {h.rows.length} past events · usual move {avg.toFixed(1)}%</span>;
}

function EventRow({ it, today, onChart }: { it: Item; today: string; onChart: (sym: string, why: string) => void }) {
  const head = (
    <>
      <div className={`ev-date ev-k-${it.kind}`}>
        <b>{day(it.date).getDate()}</b>
        <span>{day(it.date).toLocaleDateString("en-IN", { weekday: "short" })}</span>
      </div>
      <div className="ev-body">
        <div className="ev-title">
          <span className="ev-name">{it.title}</span>
          {it.heavy && it.symbol && <span className="ev-tag ev-tag-heavy">Heavyweight</span>}
        </div>
        <span className="ev-sub">{it.sub}</span>
        <div className="ev-meta">
          <span className={`ev-tag ev-k-${it.kind}`}>{KIND[it.kind]}</span>
          <span className={`ev-tag ev-s-${it.status}`}>{STATUS[it.status]}</span>
          <span className="ev-when">{inDays(it.date, today)}</span>
          {it.history && <Record h={it.history} />}
        </div>
      </div>
    </>
  );
  if (!it.history) {
    return it.symbol ? (
      <button type="button" className="ev-row ev-row-btn" onClick={() => onChart(it.symbol!, `${it.sub} on ${fmt(it.date)}`)}>{head}<span className="ev-open">Chart</span></button>
    ) : (
      <div className="ev-row">{head}</div>
    );
  }
  const h = it.history;
  return (
    <details className="ev-row ev-row-more">
      <summary>{head}<span className="ev-open">History</span></summary>
      <div className="ev-hist">
        <div className="ev-hist-head">
          <span className="muted small">
            Past results and meetings of {h.company}: the move from the close before the date to the first close after it.
          </span>
          <button type="button" className="secondary-button" onClick={() => onChart(h.symbol, `${h.company}: event days`)}>{h.symbol} chart</button>
        </div>
        <div className="table-wrap">
          <table className="dash-signal-table ev-table">
            <thead>
              <tr><th>Event</th><th className="num-cell">Stock</th><th className="num-cell">Nifty</th><th className="num-cell">Next 5d</th></tr>
            </thead>
            <tbody>
              {h.rows.slice(0, 16).map((r) => (
                <tr key={r.date}>
                  <td className="ev-what"><span className="dash-two">{fmt(r.date)}<small>{r.purpose}</small></span></td>
                  <td className={`num-cell ${tone(r.stock)}`}>{pct(r.stock)}</td>
                  <td className={`num-cell ${tone(r.nifty)}`}>{pct(r.nifty)}</td>
                  <td className={`num-cell ${tone(r.next5)}`}>{pct(r.next5)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </details>
  );
}

export function EventDays() {
  const [data, setData] = useState<Events | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const { openChart } = useChart();
  const today = new Date().toLocaleDateString("en-CA");
  const tick = useEodTick();
  useEffect(() => {
    let alive = true;
    eodFetch(`events.json?${eodBust()}`, { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (!alive) return; if (j?.companies) setData(j as Events); else if (!tick) setFailed(true); })
      .catch(() => { if (alive && !tick) setFailed(true); });
    return () => { alive = false; };
  }, [today, tick]);
  const timeline = useMemo(() => (data ? buildTimeline(data, today) : []), [data, today]);
  if (!data) return <p className="muted dash-empty">{failed ? "Event days are not available right now." : "Loading event days…"}</p>;

  const showChart = (symbol: string, explanation: string) =>
    openChart(symbol, { strategy: "Event day", daily_rsi: null, weekly_rsi: null, monthly_rsi: null, signal_date: null, explanation });
  const shown = timeline.filter((it) => filter === "all" || (filter === "heavy" ? it.heavy && !!it.symbol : !it.symbol));
  const months = new Map<string, Item[]>();
  for (const it of shown) {
    const k = it.date.slice(0, 7);
    months.set(k, [...(months.get(k) ?? []), it]);
  }
  const next = timeline[0];
  const in30 = timeline.filter((it) => (day(it.date).getTime() - day(today).getTime()) / 86400000 <= 30).length;
  const counts = { all: timeline.length, heavy: timeline.filter((it) => it.heavy && it.symbol).length, macro: timeline.filter((it) => !it.symbol).length };

  return (
    <>
      <div className="ev-kpis">
        <div className="ev-kpi">
          <span className="ev-kpi-label">Next event</span>
          <b>{next ? fmt(next.date) : "—"}</b>
          <span className="ev-kpi-sub">{next ? `${next.title} · ${inDays(next.date, today)}` : "Nothing coming"}</span>
        </div>
        <div className="ev-kpi">
          <span className="ev-kpi-label">Next 30 days</span>
          <b>{in30}</b>
          <span className="ev-kpi-sub">events</span>
        </div>
        <div className="ev-kpi">
          <span className="ev-kpi-label">Updated</span>
          <b>{data.companies_as_of ? fmt(data.companies_as_of) : "—"}</b>
          <span className="ev-kpi-sub">from NSE, every evening</span>
        </div>
      </div>

      <section className="card">
        <div className="dash-card-head ev-head">
          <div>
            <h2>Coming up</h2>
            <p className="muted small">Only dates from today on. Open a heavyweight to see how it and Nifty moved on its past results.</p>
          </div>
          <div className="aw-seg ev-seg" role="tablist" aria-label="Show">
            {(["all", "heavy", "macro"] as Filter[]).map((f) => (
              <button key={f} type="button" role="tab" aria-selected={filter === f} className={filter === f ? "active" : ""} onClick={() => setFilter(f)}>
                {f === "all" ? "All" : f === "heavy" ? "Heavyweights" : "Budget · RBI"} <span className="ev-count">{counts[f]}</span>
              </button>
            ))}
          </div>
        </div>
        {shown.length === 0 ? (
          <p className="muted dash-empty">Nothing coming in this list yet.</p>
        ) : (
          [...months.entries()].map(([m, items]) => (
            <div className="ev-month" key={m}>
              <h3 className="ev-month-title">{day(`${m}-01`).toLocaleDateString("en-IN", { month: "long", year: "numeric" })}<span>{items.length}</span></h3>
              <div className="ev-list">
                {items.map((it) => <EventRow key={it.key} it={it} today={today} onChart={showChart} />)}
              </div>
            </div>
          ))
        )}
      </section>

      {data.past.length > 0 && (
        <details className="card ev-past">
          <summary>
            <span>
              <b>Past Budget and election days</b>
              <span className="muted small"> · what Nifty did on them</span>
            </span>
            <span className="ev-open">Show</span>
          </summary>
          {data.past.map((p) => (
            <div key={p.name} className="ev-past-block">
              <h3 className="ev-month-title">{p.name}</h3>
              <div className="table-wrap">
                <table className="dash-signal-table ev-table">
                  <thead>
                    <tr><th>Date</th><th className="num-cell">5d before</th><th className="num-cell">That day</th><th className="num-cell">Next 5d</th><th className="num-cell">Next 20d</th></tr>
                  </thead>
                  <tbody>
                    {[...p.rows].reverse().map((r) => (
                      <tr key={r.date}>
                        <td>{fmt(r.traded)}</td>
                        <td className={`num-cell ${tone(r.before5)}`}>{pct(r.before5)}</td>
                        <td className={`num-cell ${tone(r.day)}`}>{pct(r.day)}</td>
                        <td className={`num-cell ${tone(r.next5)}`}>{pct(r.next5)}</td>
                        <td className={`num-cell ${tone(r.next20)}`}>{pct(r.next20)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          <p className="muted small ev-note">Nifty = NIFTYBEES closes. For a weekend Budget, the next trading day is shown.</p>
        </details>
      )}
    </>
  );
}
