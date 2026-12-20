import { useEffect, useMemo, useState } from "react";
import { PageHero } from "../components/PageHero";
import { StockLogo } from "../components/StockLogo";
import { useChart } from "../chart/ChartContext";
import type { ChartSignalContext } from "../chart/chartTypes";
import { eodBust, eodFetch, useEodTick } from "../hooks/useEodTick";

const STRONG = 60;
const WEAK = 40;
type Verdict = "Risk-on" | "Neutral" | "Risk-off";
type Rsi = { d: number | null; w: number | null; m: number | null };

/**
 * Market Weather (2026-12-20, owner: "top down approach ... pehle world market kya behave kar rahe hai, fir hamara
 * indices, fir sector, fir stocks", "hame rsi se hi pehchanna hai", "world me china us ese", "trading signals chahiye").
 * Four levels, top to bottom, each read by its RSI(14): World (country by country + the macro drivers), India
 * (indices + breadth), Sectors, then the trading signals: a stock's daily RSI crossing above 60 while India is not
 * Risk-off and its sector is not weak (BUY), or falling below 40 (EXIT), graded by World + India + Sector.
 * Data: eod/market.json (backend/eod/world.py) from the evening job - world from Yahoo Finance, India / sectors /
 * stocks from NSE's own daily files; Nifty, Bank Nifty and the sector charts open live from Angel One.
 */

type Row = {
  key: string; label: string; chart: string; close: number; as_of: string; r1d: number | null; r1w: number | null; r1m: number | null;
  rsi: Rsi; rsi_w_prev: number | null; favour?: number; inverse?: boolean; counted?: boolean; stale?: boolean;
  country?: string; flag?: string; region?: string; quadrant?: string | null; index?: string;
};
type Level = { verdict: Verdict; favour: number; against: number; counted: number; rows: Row[] };
type Market = {
  as_of: string | null; generated_at: string;
  rules: { strong: number; weak: number };
  world: Level & { regions: Record<string, string> };
  india: Level & { breadth: { stocks: number; d_strong: number | null; d_weak: number | null; w_strong: number | null; w_weak: number | null }; breadth_favour: number };
  sectors: { rows: Row[] };
  signals?: { buy: Sig[]; exit: Sig[]; blocked: number };
};
type Sig = {
  symbol: string; close: number; change_pct: number; rsi_d: number; rsi_d_prev: number; rsi_w: number | null; sector: string | null;
  sector_rsi_w: number | null; turnover_cr: number; grade?: "A" | "B" | "C"; score?: number; stop?: number; risk_pct?: number | null;
  checks?: { world: number; india: number; sector: number };
};

function useEodJson<T>(name: string): T | null | undefined {
  const [data, setData] = useState<T | null | undefined>(undefined);
  const tick = useEodTick();
  useEffect(() => {
    let alive = true;
    eodFetch(`${name}?${eodBust()}`, { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (alive) setData((cur) => (j ?? (tick ? cur : null))); })
      .catch(() => { if (alive) setData((cur) => (tick ? cur : null)); });
    return () => { alive = false; };
  }, [name, tick]);
  return data;
}

const num = (v: number | null | undefined, d = 0) => (v == null ? "—" : v.toFixed(d));
const pct = (v: number | null | undefined) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`);
const price = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const zone = (r: number | null | undefined) => (r == null ? "na" : r >= STRONG ? "strong" : r <= WEAK ? "weak" : "neutral");
const fav = (f: number | undefined) => (f === 1 ? "for" : f === -1 ? "against" : "flat");
const arrow = (now: number | null, prev: number | null) => (now == null || prev == null ? "" : now - prev >= 2 ? "↑" : prev - now >= 2 ? "↓" : "→");

// country flags from flagcdn.com (Windows shows flag emoji as two letters)
const ISO: Record<string, string> = { SPX: "US", NDX: "US", DJI: "US", SHCOMP: "CN", HSI: "HK", NIKKEI: "JP", KOSPI: "KR", TAIEX: "TW", FTSE: "GB", DAX: "DE", CAC: "FR", NIFTY: "IN", BANKNIFTY: "IN", MIDCAP: "IN", SMALLCAP: "IN", VIX: "IN" };

function Flag({ k, emoji }: { k: string; emoji?: string }) {
  const [bad, setBad] = useState(false);
  const iso = ISO[k];
  if (!iso || bad) return emoji ? <span className="mw-flag" aria-hidden="true">{emoji}</span> : null;
  return <img className="mw-flag-img" src={`https://flagcdn.com/${iso.toLowerCase()}.svg`} alt="" loading="lazy" onError={() => setBad(true)} />;
}

/** A top KPI card: which markets of a level are strong (weekly RSI 60+) and which are weak (40 and below). A chip is
 *  green when it helps an Indian long and amber when it works against it - so a strong dollar sits in amber. */
function Kpi({ n, title, verdict, rows, name, limit = 6 }: { n: number; title: string; verdict?: Verdict; rows: Row[]; name: (r: Row) => string; limit?: number }) {
  const strong = rows.filter((r) => zone(r.rsi.w) === "strong").sort((a, b) => (b.rsi.w ?? 0) - (a.rsi.w ?? 0));
  const weak = rows.filter((r) => zone(r.rsi.w) === "weak").sort((a, b) => (a.rsi.w ?? 0) - (b.rsi.w ?? 0));
  const chip = (r: Row) => {
    const good = (zone(r.rsi.w) === "strong") !== !!r.inverse;
    return <span key={r.key} className={`mw-chip ${r.key === "GOLD" ? "" : good ? "mw-chip-for" : "mw-chip-against"}`}>{name(r)} {num(r.rsi.w)}</span>;
  };
  const list = (xs: Row[]) => xs.length ? <>{xs.slice(0, limit).map(chip)}{xs.length > limit && <span className="mw-chip">+{xs.length - limit}</span>}</> : <span className="muted">none</span>;
  return (
    <div className="mw-kpi">
      <div className="mw-kpi-head"><span className="mw-step-n">{n}</span>{title}{verdict && <VerdictPill v={verdict} />}</div>
      <div className="mw-kpi-big"><b className="wk-up">{strong.length}</b> strong <span className="mw-kpi-dot">·</span> <b className="mw-amber">{weak.length}</b> weak <span className="mw-kpi-dot">·</span> <span className="muted">{rows.length - strong.length - weak.length} neutral</span></div>
      <div className="mw-kpi-line"><span className="mw-kpi-tag">Strong</span><span className="mw-chips">{list(strong)}</span></div>
      <div className="mw-kpi-line"><span className="mw-kpi-tag">Weak</span><span className="mw-chips">{list(weak)}</span></div>
    </div>
  );
}

function VerdictPill({ v }: { v: Verdict | undefined }) {
  if (!v) return null;
  return <span className={`mw-verdict mw-v-${v === "Risk-on" ? "on" : v === "Risk-off" ? "off" : "mid"}`}>{v}</span>;
}

function Tile({ r, sub, onOpen }: { r: Row; sub?: string; onOpen: (r: Row) => void }) {
  const f = r.favour ?? (zone(r.rsi.w) === "strong" ? 1 : zone(r.rsi.w) === "weak" ? -1 : 0);
  return (
    <button type="button" className={`mw-tile mw-${fav(f)}`} onClick={() => onOpen(r)} title="Open the chart">
      <span className="mw-tile-head">
        <Flag k={r.key} emoji={r.flag} />
        <span className="mw-tile-name">{r.country && r.region !== "Macro" ? r.country : r.label}</span>
        {r.stale && <span className="mw-stale" title="Could not be updated today - last known values">old</span>}
      </span>
      <span className="mw-tile-label">{r.country && r.region !== "Macro" ? r.label : r.inverse ? "Up is bad for India" : " "}</span>
      <span className="mw-rsi">
        <b>{num(r.rsi.w)}</b><span className="mw-arrow">{arrow(r.rsi.w, r.rsi_w_prev)}</span>
        <span className="mw-rsi-tag">W-RSI</span>
      </span>
      <span className="mw-tile-foot">D {num(r.rsi.d)} · M {num(r.rsi.m)} · <span className={r.r1w == null ? "" : r.r1w >= 0 ? "wk-up" : "wk-down"}>{pct(r.r1w)} wk</span></span>
      {sub && <span className="mw-tile-sub">{sub}</span>}
    </button>
  );
}

const MOOD: Record<string, string> = { strong: "strong", weak: "weak", mixed: "mixed", neutral: "neutral", supportive: "supportive", against: "against", unknown: "—" };

export function MarketWeatherPage() {
  const market = useEodJson<Market>("market.json");
  const { openChart } = useChart();
  const [showAll, setShowAll] = useState(false);
  const [gradePick, setGradePick] = useState<"all" | "A" | "AB">("all");

  const openIndex = (r: Row) => openChart(r.chart, {
    strategy: "Market Weather", title: r.label, timeframe: "1W", daily_rsi: r.rsi.d, weekly_rsi: r.rsi.w, monthly_rsi: r.rsi.m, signal_date: null,
  } as ChartSignalContext);
  const openStock = (s: Sig) => openChart(s.symbol, {
    strategy: "Top-down", timeframe: "1D", daily_rsi: s.rsi_d, weekly_rsi: s.rsi_w, monthly_rsi: null, signal_date: market?.as_of ?? null,
  } as ChartSignalContext);

  const buys = market?.signals?.buy ?? [];
  const exits = market?.signals?.exit ?? [];
  const counts = { A: buys.filter((s) => s.grade === "A").length, B: buys.filter((s) => s.grade === "B").length };
  const picked = useMemo(() => buys.filter((s) => gradePick === "all" || (gradePick === "A" ? s.grade === "A" : s.grade !== "C")), [buys, gradePick]);
  const shown = showAll ? picked : picked.slice(0, 15);

  if (market === undefined) return <div className="page mw-page"><p className="muted">Loading Market Weather…</p></div>;
  if (market === null) return <div className="page mw-page"><div className="card"><p>Market Weather has not been built yet — it comes with this evening's update.</p></div></div>;

  const world = market.world;
  const us = world.rows.filter((r) => r.country === "US");
  const usMain = us.find((r) => r.counted);
  const usSub = us.filter((r) => !r.counted).map((r) => `${r.label} ${num(r.rsi.w)}`).join(" · ");
  const regionRows = (reg: string) => world.rows.filter((r) => r.region === reg && r.country !== "US");
  const china = world.rows.find((r) => r.key === "SHCOMP");
  const hk = world.rows.find((r) => r.key === "HSI");
  const chinaWeak = china && hk && zone(china.rsi.w) === "weak" && zone(hk.rsi.w) === "weak";
  const b = market.india.breadth;

  return (
    <div className="page mw-page">
      <PageHero
        tone="rotation"
        eyebrow="Top down · World → India → Sectors → Signals"
        title="Market Weather"
        subtitle={<>Every level read by its RSI(14): <b>{STRONG}+ strong</b>, <b>{WEAK} and below weak</b>. Green means it helps an Indian long trade, amber means it works against it.</>}
        motif={<WeatherMotif />}
      />

      <div className="mw-kpis">
        <Kpi n={1} title="World" verdict={world.verdict} rows={world.rows.filter((r) => r.counted || r.key === "GOLD")} name={(r) => r.region === "Macro" ? r.label : r.country ?? r.label} />
        <Kpi n={2} title="India" verdict={market.india.verdict} rows={market.india.rows} name={(r) => r.label} />
        <Kpi n={3} title="Sectors" rows={market.sectors.rows} name={(r) => r.label} limit={5} />
        <div className="mw-kpi">
          <div className="mw-kpi-head"><span className="mw-step-n">4</span>Signals</div>
          <div className="mw-kpi-big"><b className="wk-up">{buys.length}</b> BUY <span className="mw-kpi-dot">·</span> <b className="mw-amber">{exits.length}</b> EXIT</div>
          <div className="mw-kpi-line"><span className="mw-kpi-tag">Grades</span><span>A {counts.A} · B {counts.B} · C {buys.length - counts.A - counts.B}</span></div>
          <div className="mw-kpi-line"><span className="mw-kpi-tag">Data</span><span>NSE to {market.as_of ? day(market.as_of) : "—"}</span></div>
        </div>
      </div>

      <section className="card">
        <div className="mw-head">
          <h2><span className="mw-step-n">1</span>World</h2>
          <VerdictPill v={world.verdict} />
          <span className="muted small">{world.favour} for India · {world.against} against · {world.counted - world.favour - world.against} neutral</span>
        </div>
        <p className="mw-mood">
          {["America", "Asia", "Europe", "Macro"].map((reg, i) => (
            <span key={reg}>{i > 0 && " · "}{reg} <b className={`mw-mood-${world.regions[reg]}`}>{MOOD[world.regions[reg]] ?? world.regions[reg]}</b></span>
          ))}
        </p>
        {chinaWeak && <p className="mw-note">China and Hong Kong are both weak — Asia and metal stocks can feel it.</p>}
        <div className="mw-region"><span className="mw-region-name">America</span>
          <div className="mw-grid">{usMain && <Tile r={usMain} sub={usSub} onOpen={openIndex} />}</div></div>
        <div className="mw-region"><span className="mw-region-name">Asia</span>
          <div className="mw-grid">{regionRows("Asia").map((r) => <Tile key={r.key} r={r} onOpen={openIndex} />)}</div></div>
        <div className="mw-region"><span className="mw-region-name">Europe</span>
          <div className="mw-grid">{regionRows("Europe").map((r) => <Tile key={r.key} r={r} onOpen={openIndex} />)}</div></div>
        <div className="mw-region"><span className="mw-region-name">Macro</span>
          <div className="mw-grid">{regionRows("Macro").map((r) => <Tile key={r.key} r={r} onOpen={openIndex} />)}</div></div>
        <p className="muted small mw-foot">Dollar, US yield, crude, USD/INR: a <b>low</b> RSI is good for India. Gold is shown, not counted. World closes are from the last session of each market (the US closes after our evening update).</p>
      </section>

      <section className="card">
        <div className="mw-head">
          <h2><span className="mw-step-n">2</span>India</h2>
          <VerdictPill v={market.india.verdict} />
          <span className="muted small">{market.india.favour} for · {market.india.against} against</span>
        </div>
        <div className="mw-grid">
          {market.india.rows.map((r) => <Tile key={r.key} r={r} onOpen={openIndex} />)}
          <div className={`mw-tile mw-${fav(market.india.breadth_favour)} mw-static`}>
            <span className="mw-tile-head"><span className="mw-tile-name">Breadth</span></span>
            <span className="mw-tile-label">{b.stocks} liquid stocks</span>
            <span className="mw-rsi"><b>{num(b.w_strong)}%</b><span className="mw-rsi-tag">W-RSI {STRONG}+</span></span>
            <span className="mw-tile-foot">{num(b.w_weak)}% weak · daily {num(b.d_strong)}% strong</span>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="mw-head">
          <h2><span className="mw-step-n">3</span>Sectors</h2>
          <span className="muted small">Strongest weekly RSI first · click for the sector index chart</span>
        </div>
        <div className="mw-sectors">
          {market.sectors.rows.map((s) => (
            <button key={s.key} type="button" className={`mw-sec mw-z-${zone(s.rsi.w)}`} onClick={() => openIndex(s)} title="Open the chart">
              <span className="mw-sec-name">{s.label}</span>
              <span className="mw-bar"><i style={{ width: `${Math.max(0, Math.min(100, s.rsi.w ?? 0))}%` }} /><em style={{ left: `${STRONG}%` }} /><em style={{ left: `${WEAK}%` }} /></span>
              <span className="mw-sec-rsi"><b>{num(s.rsi.w)}</b>{arrow(s.rsi.w, s.rsi_w_prev)}</span>
              <span className="mw-sec-meta">D {num(s.rsi.d)}{s.quadrant ? ` · ${s.quadrant}` : ""}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="card">
        <div className="mw-head">
          <h2><span className="mw-step-n">4</span>Trading signals · BUY</h2>
          <div className="or-market" role="tablist" aria-label="Grade">
            {([["all", `All (${buys.length})`], ["AB", `A + B (${counts.A + counts.B})`], ["A", `A only (${counts.A})`]] as const).map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={gradePick === k} className={gradePick === k ? "active" : ""} onClick={() => setGradePick(k)}>{l}</button>
            ))}
          </div>
        </div>
        <p className="muted small mw-foot">The stock's <b>daily RSI crossed above {STRONG}</b> on the last session, India is not Risk-off and its sector is not weak.
          Grade = World + India + Sector, each for (+1), neutral (0) or against (−1): <b>A</b> 2 or more, <b>B</b> 1, <b>C</b> 0 or less.
          Stop = the lowest low of the last 10 sessions; exit when the RSI falls below {WEAK}.</p>
        {picked.length === 0 ? <p className="act-empty">No BUY signal with this grade on the last session.</p> : (
          <div className="mw-signals">
            {shown.map((s) => (
              <button key={s.symbol} type="button" className={`mw-signal mw-g-${s.grade}`} onClick={() => openStock(s)} title="Open the chart">
                <span className="mw-grade">{s.grade}</span>
                <span className="mw-sig-main">
                  <span className="logo-line"><span className="wk-logo"><StockLogo symbol={s.symbol} /></span><b>{s.symbol}</b>
                    {s.sector && <span className="mw-tag">{s.sector} · W-RSI {num(s.sector_rsi_w)}</span>}</span>
                  <span className="mw-checks">
                    {s.checks && ([["World", s.checks.world], ["India", s.checks.india], ["Sector", s.checks.sector]] as const).map(([l, v]) => (
                      <span key={l} className={`mw-check mw-c${v}`}>{v > 0 ? "✓" : v < 0 ? "✗" : "–"} {l}</span>
                    ))}
                    <span className="mw-check mw-c1">RSI {num(s.rsi_d_prev)} → {num(s.rsi_d)}</span>
                  </span>
                </span>
                <span className="mw-levels">
                  <span><small>Close</small>{price(s.close)}</span>
                  <span><small>Stop</small>{s.stop == null ? "—" : price(s.stop)}</span>
                  <span><small>Risk</small>{s.risk_pct == null ? "—" : `${s.risk_pct.toFixed(1)}%`}</span>
                  <span><small>W-RSI</small>{num(s.rsi_w)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
        {picked.length > 15 && (
          <button type="button" className="btn-link mw-more" onClick={() => setShowAll((v) => !v)}>{showAll ? "Show fewer" : `Show all ${picked.length}`}</button>
        )}
        {(market.signals?.blocked ?? 0) > 0 && <p className="muted small mw-foot">{market.signals?.blocked} more crossed {STRONG} but were left out — India Risk-off or their sector weak.</p>}
        <p className="muted small mw-foot">Mechanical RSI signals for your own study, not advice.</p>
      </section>

      <div className="act-box act-weak">
        <div className="act-head"><span className="act-name">EXIT · RSI fell below {WEAK}</span><span className="act-count">{exits.length}</span></div>
        <p className="act-note">Daily RSI dropped under {WEAK} on the last session — if you hold one of these, the top-down rule says exit. Biggest traded value first.</p>
        {exits.length === 0 ? <p className="act-empty">No stock fell below {WEAK}.</p> : (
          <ul className="act-items or-watch-items">
            {exits.slice(0, 30).map((r) => (
              <li key={r.symbol} onClick={() => openStock(r)} title="Open the chart">
                <span className="act-main logo-line"><span className="wk-logo"><StockLogo symbol={r.symbol} /></span>{r.symbol}</span>
                <span className="act-sub">RSI {num(r.rsi_d_prev)} → {num(r.rsi_d)}{r.sector ? ` · ${r.sector}` : ""}</span>
                <span className="act-val" style={{ color: r.change_pct >= 0 ? "var(--success)" : "var(--danger)" }}>{pct(r.change_pct)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function WeatherMotif() {
  return (
    <svg width="170" height="120" viewBox="0 0 170 120" fill="none" stroke="currentColor" strokeWidth="2" opacity=".75">
      <circle cx="60" cy="58" r="34" opacity=".55" />
      <path d="M26 58h68M60 24c-12 12-12 56 0 68M60 24c12 12 12 56 0 68M32 42h56M32 74h56" opacity=".4" />
      <path d="M112 92V70M126 92V54M140 92V62M154 92V40" strokeWidth="6" strokeLinecap="round" opacity=".7" />
    </svg>
  );
}
