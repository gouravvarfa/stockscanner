import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../services/api";
import { useChart } from "../chart/ChartContext";
import { PageHero } from "../components/PageHero";
import type { OHLCBar } from "../chart/chartTypes";

/**
 * USD/INR (2026-12-18, owner: "jab jab usd inr uppar gaya hamara nifty niche gaya"). The rupee against the dollar from
 * the front-month NSE USD/INR future (Angel One keeps no expired contracts, so about three months of daily candles),
 * set beside the Nifty 50: both lines start at 100, then how often the Nifty moved the other way, day by day and week
 * by week.
 */

const USD = "#2563eb";
const NIFTY = "#d97706";

type Day = { t: number; date: string; usd: number; nifty: number };

// the IST calendar day of a candle (a daily candle is stamped at midnight, UTC or IST)
const dayKey = (t: number) => new Date((t + 19800) * 1000).toISOString().slice(0, 10);
const pct = (v: number | null | undefined, d = 2) => (v == null || !isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null ? "muted" : v >= 0 ? "wk-up" : "wk-down");
const fmtDate = (iso: string, withYear = false) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });

/** Days both series traded, oldest first. */
export function alignDays(usd: OHLCBar[], nifty: OHLCBar[]): Day[] {
  const n = new Map(nifty.map((b) => [dayKey(b.time), b.close]));
  return usd
    .map((b) => ({ t: b.time, date: dayKey(b.time), usd: b.close, nifty: n.get(dayKey(b.time)) ?? NaN }))
    .filter((d) => isFinite(d.nifty) && d.usd > 0 && d.nifty > 0)
    .sort((a, b) => a.t - b.t);
}

function correlation(a: number[], b: number[]): number | null {
  if (a.length < 3) return null;
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da && db ? num / Math.sqrt(da * db) : null;
}

/** Day and week comparison of USD/INR against the Nifty. */
export function compare(days: Day[]) {
  const moves = days.slice(1).map((d, i) => ({ date: d.date, usd: (d.usd / days[i].usd - 1) * 100, nifty: (d.nifty / days[i].nifty - 1) * 100 }));
  const up = moves.filter((m) => m.usd > 0);
  const down = moves.filter((m) => m.usd < 0);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : null);
  // weeks end on Friday: the last trading day of each Monday-Friday week
  const weekEnds: Day[] = [];
  for (const d of days) {
    const dt = new Date(`${d.date}T00:00:00Z`);
    const monday = new Date(dt); monday.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
    const wk = monday.toISOString().slice(0, 10);
    const last = weekEnds[weekEnds.length - 1];
    if (last && (last as Day & { wk?: string }).wk === wk) weekEnds[weekEnds.length - 1] = { ...d, wk } as Day;
    else weekEnds.push({ ...d, wk } as Day);
  }
  const weeks = weekEnds.slice(1).map((d, i) => ({
    date: d.date,
    usd: (d.usd / weekEnds[i].usd - 1) * 100,
    nifty: (d.nifty / weekEnds[i].nifty - 1) * 100,
  }));
  return {
    days: moves.length,
    corr: correlation(moves.map((m) => m.usd), moves.map((m) => m.nifty)),
    up: { n: up.length, niftyAvg: avg(up.map((m) => m.nifty)), opposite: up.filter((m) => m.nifty < 0).length },
    down: { n: down.length, niftyAvg: avg(down.map((m) => m.nifty)), opposite: down.filter((m) => m.nifty > 0).length },
    weeks,
    weeksOpposite: weeks.filter((w) => w.usd * w.nifty < 0).length,
  };
}

function IndexedChart({ days }: { days: Day[] }) {
  const [hover, setHover] = useState<number | null>(null);
  // drawn at the box's real width, so the text stays its true size on a phone and on a wide screen
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(760);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(280, Math.round(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = W < 520 ? 220 : 300, L = 34, R = W < 520 ? 58 : 66, T = 14, B = 26;
  const u = days.map((d) => (d.usd / days[0].usd) * 100);
  const n = days.map((d) => (d.nifty / days[0].nifty) * 100);
  const lo = Math.floor(Math.min(...u, ...n) - 0.5);
  const hi = Math.ceil(Math.max(...u, ...n) + 0.5);
  const x = (i: number) => L + (i * (W - L - R)) / Math.max(1, days.length - 1);
  const y = (v: number) => T + ((hi - lo - (v - lo)) * (H - T - B)) / (hi - lo);
  const path = (vs: number[]) => vs.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const step = Math.max(1, Math.ceil((hi - lo) / (W < 520 ? 4 : 5)));
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
  // a label where each month starts; one too close to the one before it (a month that starts near the left edge) is skipped
  const months = days.map((d, i) => ({ i, d }))
    .filter(({ d, i }) => i === 0 || d.date.slice(0, 7) !== days[i - 1].date.slice(0, 7))
    .filter((m, k, all) => k === all.length - 1 || x(all[k + 1].i) - x(m.i) >= 44);
  const last = days.length - 1;
  const h = hover;

  return (
    <div className="usd-chart" ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="USD/INR and Nifty 50, both started at 100"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          setHover(Math.max(0, Math.min(last, Math.round(((px - L) / (W - L - R)) * last))));
        }}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className={v === 100 ? "usd-base" : "usd-grid"} />
            <text x={L - 6} y={y(v) + 4} textAnchor="end" className="usd-axis">{v}</text>
          </g>
        ))}
        {months.map(({ i, d }) => (
          <text key={d.date} x={x(i)} y={H - 6} className="usd-axis" textAnchor={i === 0 ? "start" : "middle"}>{fmtDate(d.date).split(" ")[1]}</text>
        ))}
        <path d={path(n)} fill="none" stroke={NIFTY} strokeWidth="2" strokeLinejoin="round" />
        <path d={path(u)} fill="none" stroke={USD} strokeWidth="2" strokeLinejoin="round" />
        <text x={x(last) + 6} y={y(u[last]) + 4} className="usd-label">USD/INR</text>
        <text x={x(last) + 6} y={y(n[last]) + 4} className="usd-label">Nifty</text>
        {h != null && (
          <g>
            <line x1={x(h)} x2={x(h)} y1={T} y2={H - B} className="usd-cross" />
            <circle cx={x(h)} cy={y(u[h])} r="4" fill={USD} className="usd-dot" />
            <circle cx={x(h)} cy={y(n[h])} r="4" fill={NIFTY} className="usd-dot" />
          </g>
        )}
      </svg>
      {h != null && (
        <div className="usd-tip" style={{ left: `${(x(h) / W) * 100}%` }}>
          <b>{fmtDate(days[h].date, true)}</b>
          <span><i style={{ background: USD }} />USD/INR {days[h].usd.toFixed(2)} <em className={tone(u[h] - 100)}>{pct(u[h] - 100, 1)}</em></span>
          <span><i style={{ background: NIFTY }} />Nifty {days[h].nifty.toLocaleString("en-IN", { maximumFractionDigits: 0 })} <em className={tone(n[h] - 100)}>{pct(n[h] - 100, 1)}</em></span>
        </div>
      )}
    </div>
  );
}

function UsdMotif() {
  return (
    <svg width="170" height="120" viewBox="0 0 170 120">
      <path d="M10 30 L45 42 L80 36 L115 60 L160 92" fill="none" stroke={USD} strokeWidth="3" strokeLinecap="round" opacity=".8" />
      <path d="M10 92 L45 78 L80 84 L115 56 L160 26" fill="none" stroke={NIFTY} strokeWidth="3" strokeLinecap="round" opacity=".8" />
      <circle cx="115" cy="58" r="5" fill="var(--bg-surface)" stroke="currentColor" strokeWidth="2" opacity=".6" />
    </svg>
  );
}

export function UsdInrPage() {
  const { openChart } = useChart();
  const [days, setDays] = useState<Day[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    Promise.all([api.getChartCandles("USDINR", "1D", ctl.signal), api.getChartCandles("NIFTY", "1D", ctl.signal)])
      .then(([u, n]) => setDays(alignDays(u.candles, n.candles)))
      .catch((e: unknown) => { if (!ctl.signal.aborted) setError(e instanceof Error ? e.message : "Could not load USD/INR."); });
    return () => ctl.abort();
  }, []);

  const c = useMemo(() => (days && days.length > 2 ? compare(days) : null), [days]);
  const open = () => openChart("USDINR", {
    strategy: "USD/INR", daily_rsi: null, weekly_rsi: null, monthly_rsi: null, signal_date: null,
    indicators: { rsi: true, volume: false, bollinger: false },
  });

  const first = days?.[0];
  const lastDay = days?.[days.length - 1];
  const prev = days?.[days.length - 2];

  return (
    <div className="page usd-page">
      <PageHero
        tone="rotation"
        eyebrow="The rupee against the dollar"
        title="USD/INR"
        subtitle="When the dollar gets stronger, foreign money often leaves Indian shares and the Nifty falls. When the rupee gets stronger, the Nifty often rises. See it here."
        motif={<UsdMotif />}
      >
        <button type="button" className="tb-btn tb-btn-primary" onClick={open}>Open full USD/INR chart</button>
      </PageHero>

      {error && <section className="card"><p className="muted">USD/INR is not available right now ({error}). Check that Angel One is connected.</p></section>}
      {!error && !days && <section className="card"><p className="muted">Loading USD/INR and the Nifty…</p></section>}
      {days && days.length <= 2 && <section className="card"><p className="muted">Not enough USD/INR data yet.</p></section>}

      {days && c && first && lastDay && prev && (
        <>
          <div className="ev-kpis">
            <div className="ev-kpi">
              <span className="ev-kpi-label">USD/INR now</span>
              <b>₹{lastDay.usd.toFixed(2)}</b>
              <span className="ev-kpi-sub"><span className={tone(lastDay.usd - prev.usd)}>{pct((lastDay.usd / prev.usd - 1) * 100)}</span> on {fmtDate(lastDay.date)}</span>
            </div>
            <div className="ev-kpi">
              <span className="ev-kpi-label">USD/INR since {fmtDate(first.date)}</span>
              <b className={tone(lastDay.usd - first.usd)}>{pct((lastDay.usd / first.usd - 1) * 100, 1)}</b>
              <span className="ev-kpi-sub">{lastDay.usd < first.usd ? "The rupee got stronger" : "The rupee got weaker"} (₹{first.usd.toFixed(2)} then)</span>
            </div>
            <div className="ev-kpi">
              <span className="ev-kpi-label">Nifty 50 since {fmtDate(first.date)}</span>
              <b className={tone(lastDay.nifty - first.nifty)}>{pct((lastDay.nifty / first.nifty - 1) * 100, 1)}</b>
              <span className="ev-kpi-sub">{first.nifty.toLocaleString("en-IN", { maximumFractionDigits: 0 })} → {lastDay.nifty.toLocaleString("en-IN", { maximumFractionDigits: 0 })}</span>
            </div>
          </div>

          <section className="card">
            <div className="dash-card-head">
              <div>
                <h2>USD/INR and the Nifty, both started at 100</h2>
                <p className="muted small">Daily closes from {fmtDate(first.date, true)}. Point at the chart to see a day.</p>
              </div>
              <div className="usd-legend">
                <span><i style={{ background: USD }} />USD/INR</span>
                <span><i style={{ background: NIFTY }} />Nifty 50</span>
              </div>
            </div>
            <IndexedChart days={days} />
          </section>

          <section className="card">
            <div className="dash-card-head">
              <div>
                <h2>Do they move the opposite way?</h2>
                <p className="muted small">Over the last {c.days} trading days.</p>
              </div>
            </div>
            <div className="usd-facts">
              <div className="usd-fact">
                <span className="usd-fact-head">When USD/INR went up</span>
                <b>The Nifty fell on {c.up.opposite} of {c.up.n} days</b>
                <span className="muted small">On those days the Nifty moved <span className={tone(c.up.niftyAvg)}>{pct(c.up.niftyAvg)}</span> on average.</span>
              </div>
              <div className="usd-fact">
                <span className="usd-fact-head">When USD/INR went down</span>
                <b>The Nifty rose on {c.down.opposite} of {c.down.n} days</b>
                <span className="muted small">On those days the Nifty moved <span className={tone(c.down.niftyAvg)}>{pct(c.down.niftyAvg)}</span> on average.</span>
              </div>
              <div className="usd-fact">
                <span className="usd-fact-head">Week by week</span>
                <b>Opposite in {c.weeksOpposite} of {c.weeks.length} weeks</b>
                <span className="muted small">Link score {c.corr == null ? "—" : c.corr.toFixed(2)} (−1 = always opposite, 0 = no link).</span>
              </div>
            </div>
            <p className="muted small usd-note">
              A strong pattern, but not a rule: some days both move the same way. Three months is a short window, so use it
              as a guide, never as the only reason to buy or sell.
            </p>
          </section>

          <section className="card">
            <div className="dash-card-head">
              <div>
                <h2>Every week</h2>
                <p className="muted small">Change over each week, newest first.</p>
              </div>
            </div>
            <div className="usd-table-wrap">
              <table className="dash-signal-table usd-table">
                <thead>
                  <tr><th>Week ending</th><th>USD/INR</th><th>Nifty 50</th><th>Moved</th></tr>
                </thead>
                <tbody>
                  {[...c.weeks].reverse().map((w) => (
                    <tr key={w.date}>
                      <td>{fmtDate(w.date, true)}</td>
                      <td className={tone(w.usd)}>{pct(w.usd)}</td>
                      <td className={tone(w.nifty)}>{pct(w.nifty)}</td>
                      <td className="muted">{w.usd * w.nifty < 0 ? "Opposite" : "Same way"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <p className="muted small usd-source">
            Source: Angel One. USD/INR is the front-month NSE USD/INR future (it rolls to the next month 3 days before
            expiry); Angel One keeps no expired contracts, so the history is about three months.
          </p>
        </>
      )}
    </div>
  );
}
