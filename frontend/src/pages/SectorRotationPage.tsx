import { useEffect, useMemo, useRef, useState } from "react";
import { useChart } from "../chart/ChartContext";
import { PageHero } from "../components/PageHero";
import { StockLogo } from "../components/StockLogo";

/**
 * Sector Rotation (2026-12-07, user: every year some sector leads - Pharma now, IT around 2020 - which stocks lead when
 * a sector outperforms, and which stock leads every time). Data: /eod/rotation.json from the evening job
 * (backend/eod/rotation.py): a sector's return = the median return of its stocks; it OUTPERFORMED when it beat the
 * market median (the median of every stock here).
 */
type Leader = { symbol: string; ret: number };
type Consistent = { symbol: string; hits: number; years: number; hit_rate: number; avg_ret: number; avg_excess: number; ytd: number | null; m3: number | null };
type Sector = {
  key: string; label: string; stocks: number;
  years: Record<string, number>;
  now: { m1: number | null; m3: number | null; m6: number | null; ytd: number | null };
  outperform_years: number[];
  leaders_by_year: { year: number; sector: number; market: number; top: Leader[] }[];
  consistent: Consistent[];
};
type Rotation = {
  as_of: string; current_year: number; years: number[];
  nifty: Record<string, number>; market: Record<string, number>;
  nifty_now: { m1: number | null; m3: number | null; m6: number | null };
  sectors: Sector[];
};

// one fixed, soft colour per sector: it follows the sector across every year (the name is always on the tile too)
const COLOR: Record<string, string> = {
  psu_bank: "#65a30d", bank: "#4d7c0f", fin_service: "#0f766e", realty: "#0891b2", infra: "#475569", pharma: "#2563eb",
  media: "#c2410c", capital_markets: "#0369a1", it: "#7c6fd6", auto: "#ca8a04", fmcg: "#1d4ed8", metal: "#334155",
  energy: "#dc2626", pse: "#ea580c", oil_gas: "#78716c", consumer_durables: "#b45309", defence: "#166534", chemicals: "#db2777",
};
// short names so every tile shows the whole name
const SHORT: Record<string, string> = {
  fin_service: "Finance", infra: "Infra", capital_markets: "Cap Mkts", consumer_durables: "Durables",
};
const short = (s: { key: string; label: string }) => SHORT[s.key] ?? s.label;
const pct = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null ? "muted" : v >= 0 ? "wk-up" : "wk-down");
const SHORT_YEARS = 13;

function RotationMotif() {
  const cols = ["#2563eb", "#ca8a04", "#7c6fd6", "#0f766e", "#ea580c"];
  return (
    <svg width="170" height="120" viewBox="0 0 170 120">
      {[0, 1, 2, 3].map((c) =>
        [0, 1, 2, 3].map((r) => (
          <rect key={`${c}-${r}`} x={8 + c * 40} y={8 + r * 27} width="34" height="22" rx="5"
            fill={cols[(c + r * 2) % cols.length]} opacity={0.25 + (3 - r) * 0.18} />
        )),
      )}
    </svg>
  );
}

export function SectorRotationPage() {
  const [data, setData] = useState<Rotation | null>(null);
  const [failed, setFailed] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [allYears, setAllYears] = useState(false);
  const { openChart } = useChart();
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/eod/rotation.json?d=${new Date().toLocaleDateString("en-CA")}`, { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (!alive) return; if (j?.sectors) setData(j as Rotation); else setFailed(true); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);

  // leading now = the best 3-month return (then 6-month)
  const leadingNow = useMemo(
    () => (data ? [...data.sectors].filter((s) => s.now.m3 != null).sort((a, b) => (b.now.m3 ?? 0) - (a.now.m3 ?? 0) || (b.now.m6 ?? 0) - (a.now.m6 ?? 0)) : []),
    [data],
  );
  const selected = data?.sectors.find((s) => s.key === (sel ?? leadingNow[0]?.key)) ?? null;
  const years = data ? (allYears ? data.years : data.years.slice(-SHORT_YEARS)) : [];
  const ranked = useMemo(() => {
    const out: Record<number, Sector[]> = {};
    for (const y of years) out[y] = (data?.sectors ?? []).filter((s) => s.years[y] != null).sort((a, b) => b.years[y] - a.years[y]);
    return out;
  }, [data, years]);
  // on a narrow screen the newest years (on the right) are what matter first
  useEffect(() => {
    if (wrap.current) wrap.current.scrollLeft = wrap.current.scrollWidth;
  }, [data, allYears]);
  const rows = Math.max(0, ...years.map((y) => ranked[y]?.length ?? 0));

  if (!data) return <div className="page"><p className="muted dash-empty">{failed ? "Sector rotation is not available right now." : "Loading sector rotation…"}</p></div>;

  const chart = (symbol: string, why: string) =>
    openChart(symbol, { strategy: "Sector rotation", daily_rsi: null, weekly_rsi: null, monthly_rsi: null, signal_date: null, explanation: why });
  // only pointing at a sector dims the others; the selected one keeps its ring
  const focus = hover;

  return (
    <div className="page rot-page">
      <PageHero
        tone="rotation"
        eyebrow="Which sector leads, year by year"
        title="Sector Rotation"
        subtitle="Every year a different sector leads the market. See who led each year, who leads now, and the stocks that rise every time their sector does."
        motif={<RotationMotif />}
      />

      <div className="ev-kpis rot-kpis">
        {leadingNow.slice(0, 3).map((s, i) => (
          <button key={s.key} type="button" className={`ev-kpi rot-kpi${selected?.key === s.key ? " active" : ""}`} onClick={() => setSel(s.key)} style={{ ["--sc" as string]: COLOR[s.key] ?? "#64748b" }}>
            <span className="ev-kpi-label">{i === 0 ? "Leading now" : `No. ${i + 1} now`}</span>
            <b>{s.label}</b>
            <span className="ev-kpi-sub">3 months {pct(s.now.m3)} · 6 months {pct(s.now.m6)} · {data.current_year} {pct(s.now.ytd)}</span>
          </button>
        ))}
      </div>

      <section className="card">
        <div className="dash-card-head">
          <div>
            <h2>Every year, sectors ranked</h2>
            <p className="muted small">
              Best on top. A sector's return is the median of its stocks' returns; {data.current_year} is year to date (to {new Date(`${data.as_of}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}).
              Point at a sector to follow it across the years; click it to see its stocks below.
            </p>
          </div>
          <div className="aw-seg rot-seg" role="tablist" aria-label="Years">
            <button type="button" role="tab" aria-selected={!allYears} className={!allYears ? "active" : ""} onClick={() => setAllYears(false)}>{SHORT_YEARS} years</button>
            <button type="button" role="tab" aria-selected={allYears} className={allYears ? "active" : ""} onClick={() => setAllYears(true)}>Since {data.years[0]}</button>
          </div>
        </div>
        <div className="rot-wrap" ref={wrap}>
          <table className="rot-quilt" onMouseLeave={() => setHover(null)}>
            <thead>
              <tr>
                {years.map((y) => (
                  <th key={y}>
                    <span className="rot-year">{y}{y === data.current_year ? " YTD" : ""}</span>
                    <span className="rot-bench" title="Median of every stock here">Market <b className={tone(data.market[y])}>{pct(data.market[y], 0)}</b></span>
                    <span className="rot-bench">Nifty <b className={tone(data.nifty[y])}>{pct(data.nifty[y], 0)}</b></span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: rows }, (_, r) => (
                <tr key={r}>
                  {years.map((y) => {
                    const s = ranked[y]?.[r];
                    if (!s) return <td key={y} />;
                    const beat = s.outperform_years.includes(y);
                    return (
                      <td key={y}>
                        <button
                          type="button"
                          className={`rot-tile${focus && focus !== s.key ? " dim" : ""}${(focus ?? selected?.key) === s.key ? " on" : ""}`}
                          style={{ ["--sc" as string]: COLOR[s.key] ?? "#64748b" }}
                          onMouseEnter={() => setHover(s.key)}
                          onClick={() => setSel(s.key)}
                          title={`${s.label} ${y}: ${pct(s.years[y])}${beat ? " - beat the market" : ""}`}
                        >
                          <span className="rot-name">{short(s)}</span>
                          <span className="rot-val">{pct(s.years[y], 0)}</span>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {selected && (
        <section className="card rot-detail" style={{ ["--sc" as string]: COLOR[selected.key] ?? "#64748b" }}>
          <div className="dash-card-head">
            <div>
              <h2><span className="rot-dot" />{selected.label}</h2>
              <p className="muted small">
                {selected.stocks} stocks · beat the market in {selected.outperform_years.length} of {Object.keys(selected.years).length} years:{" "}
                {selected.outperform_years.join(", ") || "none"}
              </p>
            </div>
            <select className="dash-input" value={selected.key} onChange={(e) => setSel(e.target.value)} aria-label="Sector">
              {data.sectors.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </div>

          <h3 className="rot-h3">Stocks that lead every time {selected.label} outperforms</h3>
          <p className="muted small rot-note">In the finished years the sector beat the market: how often the stock beat its own sector. Liquid stocks only.</p>
          {selected.consistent.length === 0 ? (
            <p className="muted dash-empty">Not enough outperform years yet to judge.</p>
          ) : (
            <div className="table-wrap">
              <table className="dash-signal-table">
                <thead>
                  <tr>
                    <th>Stock</th><th className="num-cell">Led</th><th className="num-cell">Avg return</th>
                    <th className="num-cell">Over sector</th><th className="num-cell">3 months now</th><th className="num-cell">{data.current_year}</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.consistent.map((c) => (
                    <tr key={c.symbol} className="clickable-row" title="Open chart" onClick={() => chart(c.symbol, `${selected.label}: beat the sector in ${c.hits} of ${c.years} outperform years`)}>
                      <td><div className="dash-stock"><span className="wk-logo"><StockLogo symbol={c.symbol} /></span><span className="dash-stock-sym">{c.symbol}</span></div></td>
                      <td className="num-cell"><span className={c.hit_rate >= 80 ? "wk-up" : ""}>{c.hits} of {c.years}</span></td>
                      <td className={`num-cell ${tone(c.avg_ret)}`}>{pct(c.avg_ret)}</td>
                      <td className={`num-cell ${tone(c.avg_excess)}`}>{pct(c.avg_excess)}</td>
                      <td className={`num-cell ${tone(c.m3)}`}>{pct(c.m3)}</td>
                      <td className={`num-cell ${tone(c.ytd)}`}>{pct(c.ytd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h3 className="rot-h3">Leaders in each outperform year</h3>
          <div className="rot-years">
            {[...selected.leaders_by_year].reverse().map((ly) => (
              <div key={ly.year} className="rot-yr">
                <div className="rot-yr-head">
                  <b>{ly.year}{ly.year === data.current_year ? " YTD" : ""}</b>
                  <span className="muted small">sector {pct(ly.sector, 0)} · market {pct(ly.market, 0)}</span>
                </div>
                <div className="rot-chips">
                  {ly.top.map((t) => (
                    <button key={t.symbol} type="button" className="rot-chip" onClick={() => chart(t.symbol, `${selected.label} ${ly.year}: ${pct(t.ret)}`)}>
                      {t.symbol} <span className={tone(t.ret)}>{pct(t.ret, 0)}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="card">
        <div className="act-top">
          <div>
            <h2 className="rot-h2">Steady leaders in today's leading sectors</h2>
            <p className="muted small" style={{ margin: 0 }}>The 4 sectors with the best 3 months, and their stocks that beat the sector most often when it outperformed.</p>
          </div>
        </div>
        <div className="act-grid">
          {leadingNow.slice(0, 4).map((s) => (
            <div key={s.key} className="act-box" style={{ ["--act" as string]: COLOR[s.key] ?? "#64748b" }}>
              <div className="act-head"><span className="act-name">{s.label}</span><span className="act-count">{pct(s.now.m3, 0)}</span></div>
              <p className="act-note">3 months {pct(s.now.m3)} · beat the market in {s.outperform_years.length} years</p>
              {s.consistent.length === 0 ? (
                <p className="act-empty">Not enough history.</p>
              ) : (
                <ul className="act-items">
                  {s.consistent.slice(0, 5).map((c) => (
                    <li key={c.symbol} onClick={() => chart(c.symbol, `${s.label}: beat the sector in ${c.hits} of ${c.years} outperform years`)}>
                      <span className="act-main">{c.symbol}</span>
                      <span className="act-sub">led {c.hits} of {c.years} · {pct(c.avg_excess, 0)} over sector</span>
                      <span className={`act-val ${tone(c.m3)}`}>{pct(c.m3, 0)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
        <p className="muted small rot-note" style={{ marginTop: 12 }}>
          History only, not a signal. Today's members of each sector are used for every year, so old years look higher than
          Nifty (companies that later grew); the market median has the same lift, so who beat whom stays fair.
        </p>
      </section>
    </div>
  );
}
