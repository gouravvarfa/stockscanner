import { useEffect, useState } from "react";
import { useChart } from "../chart/ChartContext";

/**
 * Market event days (2026-12-05): Budget / RBI days, Nifty 50 company board meetings and results (NSE, refreshed by
 * the evening job), and how Nifty moved on past Budget and election-result days.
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

const day = (iso: string) => new Date(`${iso}T00:00:00`);
const fmt = (iso: string) => day(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const pct = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`);
const tone = (v: number | null) => (v == null ? "muted" : v >= 0 ? "wk-up" : "wk-down");

function DayBox({ iso }: { iso: string }) {
  return (
    <div className="aw-day">
      <b>{day(iso).getDate()}</b>
      <span>{day(iso).toLocaleDateString("en-IN", { month: "short" })}</span>
    </div>
  );
}

function HeavyCard({ h, onChart }: { h: Heavy; onChart: () => void }) {
  const avg = h.rows.length ? h.rows.reduce((a, r) => a + Math.abs(r.stock), 0) / h.rows.length : 0;
  const up = h.rows.filter((r) => r.stock > 0).length;
  return (
    <details className="an-card">
      <summary>
        {h.next ? <DayBox iso={h.next.date} /> : <div className="aw-day"><b>—</b><span>next</span></div>}
        <div className="an-sum">
          <span className="aw-item-name">{h.company}</span>
          <span className="muted small">
            {h.next ? `Next: ${fmt(h.next.date)} · ${h.next.purpose}` : "Next date not announced yet"}
            {h.rows.length ? ` · up ${up} of ${h.rows.length} past times · usual move ${avg.toFixed(1)}%` : ""}
          </span>
        </div>
        <span className="an-open">History</span>
      </summary>
      <button type="button" className="secondary-button ev-chart" onClick={onChart}>{h.symbol} chart</button>
      <div className="table-wrap">
        <table className="dash-signal-table an-table ev-table">
          <thead>
            <tr><th>Event</th><th className="num-cell">Stock</th><th className="num-cell">Nifty</th><th className="num-cell">Next 5d</th></tr>
          </thead>
          <tbody>
            {h.rows.map((r) => (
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
    </details>
  );
}

export function EventDays() {
  const [data, setData] = useState<Events | null>(null);
  const [heavyOnly, setHeavyOnly] = useState(false);
  const { openChart } = useChart();
  useEffect(() => {
    let alive = true;
    fetch(`/eod/events.json?d=${new Date().toISOString().slice(0, 10)}`, { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (alive && j?.companies) setData(j as Events); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
  if (!data) return null;
  const showChart = (symbol: string, explanation: string) =>
    openChart(symbol, { strategy: "Event day", daily_rsi: null, weekly_rsi: null, monthly_rsi: null, signal_date: null, explanation });
  const today = new Date().toLocaleDateString("en-CA");
  const companies = data.companies.filter((c) => c.date >= today && (!heavyOnly || c.heavy));

  return (
    <>
      {!!data.heavy?.length && (
        <section className="card">
          <div className="dash-card-head">
            <div>
              <h2>Nifty heavyweights: their own event days</h2>
              <p className="muted small">
                Results and board meetings since 2011 (NSE). The move is from the close before the date to the first close after it.
              </p>
            </div>
          </div>
          <div className="an-list">
            {data.heavy.map((h) => <HeavyCard key={h.symbol} h={h} onChart={() => showChart(h.symbol, `${h.company}: event days`)} />)}
          </div>
        </section>
      )}

      {data.past.map((p) => (
        <section className="card" key={p.name}>
          <div className="dash-card-head">
            <div>
              <h2>{p.name} days: what Nifty did</h2>
              <p className="muted small">NIFTYBEES closes. For a weekend session, the next trading day on file is shown.</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="dash-signal-table an-table">
              <thead>
                <tr><th>Date</th><th className="num-cell">5 days before</th><th className="num-cell">That day</th><th className="num-cell">Next 5 days</th><th className="num-cell">Next 20 days</th></tr>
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
        </section>
      ))}

      <section className="card">
        <div className="dash-card-head">
          <div>
            <h2>Coming big days</h2>
            <p className="muted small">Budget and RBI policy.</p>
          </div>
        </div>
        <div className="an-list">
          {data.upcoming.filter((u) => u.date >= today).map((u) => (
            <div className="aw-item ev-item" key={u.date + u.name}>
              <DayBox iso={u.date} />
              <div className="aw-item-text">
                <span className="aw-item-name">{u.name}</span>
                <span className="aw-item-sub">{fmt(u.date)} · {u.note}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="card">
        <div className="dash-card-head">
          <div>
            <h2>Nifty 50 company meetings and results</h2>
            <p className="muted small">
              Announced to NSE{data.companies_as_of ? ` · updated ${fmt(data.companies_as_of)}` : ""}. Heavyweight = one of the largest weights in Nifty. Tap for the chart.
            </p>
          </div>
          <div className="aw-seg an-seg" role="tablist" aria-label="Companies">
            <button type="button" role="tab" aria-selected={!heavyOnly} className={!heavyOnly ? "active" : ""} onClick={() => setHeavyOnly(false)}>All Nifty 50</button>
            <button type="button" role="tab" aria-selected={heavyOnly} className={heavyOnly ? "active" : ""} onClick={() => setHeavyOnly(true)}>Heavyweights</button>
          </div>
        </div>
        <div className="an-list">
          {companies.length === 0 ? (
            <p className="muted dash-empty">No date announced yet.</p>
          ) : (
            companies.map((c) => (
              <button type="button" className="aw-item ev-item" key={c.date + c.symbol} title={c.desc} onClick={() => showChart(c.symbol, `${c.purpose} on ${fmt(c.date)}`)}>
                <DayBox iso={c.date} />
                <div className="aw-item-text">
                  <span className="aw-item-name">{c.company}{c.heavy && <span className="an-event ev-heavy">Heavyweight</span>}</span>
                  <span className="aw-item-sub">{c.symbol} · {c.purpose}</span>
                </div>
              </button>
            ))
          )}
        </div>
      </section>
    </>
  );
}
