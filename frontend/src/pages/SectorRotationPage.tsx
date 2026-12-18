import { useEffect, useMemo, useRef, useState } from "react";
import { eodBust, eodFetch, useEodTick } from "../hooks/useEodTick";
import { useChart } from "../chart/ChartContext";
import { PageHero } from "../components/PageHero";
import { SectorLogo } from "../components/SectorIcon";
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
  energy: "#dc2626", pse: "#ea580c", oil_gas: "#78716c", consumer_durables: "#b45309", defence: "#166534", chemicals: "#db2777", power: "#d97706",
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
  const tick = useEodTick();

  useEffect(() => {
    let alive = true;
    eodFetch(`rotation.json?${eodBust()}`, { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (!alive) return; if (j?.sectors) setData(j as Rotation); else if (!tick) setFailed(true); })
      .catch(() => { if (alive && !tick) setFailed(true); });
    return () => { alive = false; };
  }, [tick]);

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

  // per stock of the selected sector: how often it was No. 1 / in the top 5 of its sector in a bullish year
  const placings = (() => {
    const out = new Map<string, { first: number; top: number }>();
    for (const ly of selected?.leaders_by_year ?? []) {
      ly.top.forEach((t, i) => {
        const o = out.get(t.symbol) ?? { first: 0, top: 0 };
        o.top += 1;
        if (i === 0) o.first += 1;
        out.set(t.symbol, o);
      });
    }
    return out;
  })();
  const bullYears = selected?.leaders_by_year.length ?? 0;
  const pick = (key: string) => {
    setSel(key);
    requestAnimationFrame(() => document.getElementById("rot-detail")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  return (
    <div className="page rot-page">
      <PageHero
        tone="rotation"
        eyebrow="Which sector leads, and which stock leads it"
        title="Sector Rotation"
        subtitle="Every year a different sector leads. Pick a sector to see the stocks that ran ahead every time it was bullish."
        motif={<RotationMotif />}
      />

      {leadingNow[0] && (() => {
        const top = leadingNow[0];
        return (
          <section className="card rot-leader" style={{ ["--sc" as string]: COLOR[top.key] ?? "#64748b" }}>
            <div className="rot-leader-main">
              <SectorLogo sectorKey={top.key} size={56} />
              <div className="rot-leader-text">
                <span className="rot-leader-eyebrow">Leading now · as of {new Date(`${data.as_of}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}</span>
                <h2>{top.label}</h2>
                <div className="rot-leader-stats">
                  <span><b className={tone(top.now.m1)}>{pct(top.now.m1)}</b>1 month</span>
                  <span><b className={tone(top.now.m3)}>{pct(top.now.m3)}</b>3 months</span>
                  <span><b className={tone(top.now.ytd)}>{pct(top.now.ytd)}</b>{data.current_year}</span>
                </div>
              </div>
              <button type="button" className="secondary-button rot-leader-open" onClick={() => pick(top.key)}>See its stocks</button>
            </div>
            {top.consistent.length > 0 && (
              <div className="rot-leader-stocks">
                <span className="rot-leader-label">Its steady leaders</span>
                {top.consistent.slice(0, 5).map((c) => (
                  <button key={c.symbol} type="button" className="rot-leader-stock" onClick={() => chart(c.symbol, `${top.label}: ahead of the sector in ${c.hits} of ${c.years} bullish years`)}>
                    <StockLogo symbol={c.symbol} />
                    <b>{c.symbol}</b>
                    <small>{c.hits}/{c.years}</small>
                  </button>
                ))}
              </div>
            )}
            <div className="rot-leader-next">
              {leadingNow.slice(1, 3).map((s, i) => (
                <button key={s.key} type="button" className="rot-leader-next-item" onClick={() => pick(s.key)}>
                  <span className="muted small">No. {i + 2}</span>
                  <SectorLogo sectorKey={s.key} size={22} />
                  <b>{s.label}</b>
                  <span className={tone(s.now.m3)}>{pct(s.now.m3)}</span>
                </button>
              ))}
            </div>
          </section>
        );
      })()}

      <section className="card">
        <div className="dash-card-head">
          <div>
            <h2>Sectors right now</h2>
            <p className="muted small">Ranked by the last 3 months. Click a sector to see its leading stocks.</p>
          </div>
        </div>
        <div className="rot-now">
          {leadingNow.map((s, i) => (
            <button key={s.key} type="button" className={`rot-now-item${selected?.key === s.key ? " active" : ""}`} onClick={() => pick(s.key)}
              style={{ ["--sc" as string]: COLOR[s.key] ?? "#64748b" }}>
              <span className="rot-now-rank">{i + 1}</span>
              <SectorLogo sectorKey={s.key} size={30} />
              <span className="rot-now-text">
                <b>{s.label}</b>
                <small>Bullish {s.outperform_years.length} of {Object.keys(s.years).length} yrs</small>
              </span>
              <span className="rot-now-nums">
                <span className={tone(s.now.m3)}>{pct(s.now.m3)}</span>
                <small>3 months</small>
              </span>
            </button>
          ))}
        </div>
      </section>

      {selected && (
        <section id="rot-detail" className="card rot-detail" style={{ ["--sc" as string]: COLOR[selected.key] ?? "#64748b" }}>
          <div className="rot-detail-head">
            <SectorLogo sectorKey={selected.key} size={44} />
            <div className="rot-detail-title">
              <h2>{selected.label}</h2>
              <p className="muted small">
                {selected.stocks} stocks · now: 1 month {pct(selected.now.m1)} · 3 months {pct(selected.now.m3)} · {data.current_year} {pct(selected.now.ytd)}
              </p>
            </div>
            <select className="dash-input rot-select" value={selected.key} onChange={(e) => setSel(e.target.value)} aria-label="Sector">
              {data.sectors.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </div>

          <div className="rot-bull">
            <span className="rot-bull-label">Bullish years</span>
            {Object.keys(selected.years).map(Number).sort((a, b) => a - b).map((y) => (
              <span key={y} className={`rot-yr-pill${selected.outperform_years.includes(y) ? " on" : ""}`} title={`${y}: ${pct(selected.years[y])}`}>
                {String(y).slice(2)}
              </span>
            ))}
          </div>

          <h3 className="rot-h3">Who ran ahead every time {selected.label} was bullish</h3>
          <p className="muted small rot-note">
            Bullish = the sector beat the market that year. "Ahead" = the stock beat its own sector. Liquid stocks only.
          </p>
          {selected.consistent.length === 0 ? (
            <p className="muted dash-empty">Not enough bullish years yet to judge.</p>
          ) : (
            <div className="table-wrap">
              <table className="dash-signal-table rot-lead-table">
                <thead>
                  <tr>
                    <th>Stock</th>
                    <th>Ahead of sector</th>
                    <th className="num-cell rot-hide-sm">No. 1</th>
                    <th className="num-cell rot-hide-sm">Avg lead</th>
                    <th className="num-cell">3 months now</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.consistent.map((c) => {
                    const pl = placings.get(c.symbol);
                    return (
                      <tr key={c.symbol} className="clickable-row" title="Open chart" onClick={() => chart(c.symbol, `${selected.label}: ahead of the sector in ${c.hits} of ${c.years} bullish years`)}>
                        <td><div className="dash-stock"><span className="wk-logo"><StockLogo symbol={c.symbol} /></span><span className="dash-stock-sym">{c.symbol}</span></div></td>
                        <td>
                          <span className="rot-hits">
                            <span className="rot-dots" aria-hidden="true">
                              {Array.from({ length: c.years }, (_, i) => <i key={i} className={i < c.hits ? "on" : ""} />)}
                            </span>
                            <b>{c.hits} of {c.years}</b>
                          </span>
                        </td>
                        <td className="num-cell rot-hide-sm">{pl?.first ? <span className="rot-first">{pl.first}×</span> : <span className="muted">—</span>}</td>
                        <td className={`num-cell rot-hide-sm ${tone(c.avg_excess)}`}>{pct(c.avg_excess, 0)}</td>
                        <td className={`num-cell ${tone(c.m3)}`}>{pct(c.m3)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted small rot-note" style={{ marginTop: 8 }}>
            No. 1 = how many of the {bullYears} bullish years the stock was the best in its sector.
          </p>

          <h3 className="rot-h3">Top 5 in each bullish year</h3>
          <div className="rot-years">
            {[...selected.leaders_by_year].reverse().map((ly) => (
              <div key={ly.year} className="rot-yr">
                <div className="rot-yr-head">
                  <b>{ly.year}{ly.year === data.current_year ? " YTD" : ""}</b>
                  <span className="muted small">sector {pct(ly.sector, 0)} · market {pct(ly.market, 0)}</span>
                </div>
                <ol className="rot-top">
                  {ly.top.map((t) => (
                    <li key={t.symbol} onClick={() => chart(t.symbol, `${selected.label} ${ly.year}: ${pct(t.ret)}`)}>
                      <StockLogo symbol={t.symbol} />
                      <span className="rot-top-sym">{t.symbol}</span>
                      <span className={tone(t.ret)}>{pct(t.ret, 0)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="card">
        <div className="dash-card-head">
          <div>
            <h2>Every year, sectors ranked</h2>
            <p className="muted small">
              Best on top. {data.current_year} is year to date (to {new Date(`${data.as_of}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}).
              Point at a sector to follow it; click to open it above.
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
                          onClick={() => pick(s.key)}
                          title={`${s.label} ${y}: ${pct(s.years[y])}${beat ? " - beat the market" : ""}`}
                        >
                          <SectorLogo sectorKey={s.key} size={18} />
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

      <section className="card">
        <div className="act-top">
          <div>
            <h2 className="rot-h2">Steady leaders in today's leading sectors</h2>
            <p className="muted small" style={{ margin: 0 }}>The 4 sectors with the best 3 months, and the stocks that ran ahead most often when each was bullish.</p>
          </div>
        </div>
        <div className="act-grid">
          {leadingNow.slice(0, 4).map((s) => (
            <div key={s.key} className="act-box" style={{ ["--act" as string]: COLOR[s.key] ?? "#64748b" }}>
              <div className="act-head">
                <span className="act-name rot-act-name"><SectorLogo sectorKey={s.key} size={22} />{s.label}</span>
                <span className="act-count">{pct(s.now.m3, 0)}</span>
              </div>
              <p className="act-note">3 months {pct(s.now.m3)} · bullish in {s.outperform_years.length} years</p>
              {s.consistent.length === 0 ? (
                <p className="act-empty">Not enough history.</p>
              ) : (
                <ul className="act-items">
                  {s.consistent.slice(0, 5).map((c) => (
                    <li key={c.symbol} className="rot-act-li" onClick={() => chart(c.symbol, `${s.label}: ahead of the sector in ${c.hits} of ${c.years} bullish years`)}>
                      <span className="act-main rot-act-main"><StockLogo symbol={c.symbol} />{c.symbol}</span>
                      <span className="act-sub">ahead {c.hits} of {c.years} · {pct(c.avg_excess, 0)} over sector</span>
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
