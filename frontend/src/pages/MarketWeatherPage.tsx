import { useEffect, useMemo, useState, type ReactNode } from "react";
import { PageHero } from "../components/PageHero";
import { StockLogo } from "../components/StockLogo";
import { MarketTabs, inMarket, isFno, type Market as FnoMarket } from "../components/MarketTabs";
import { useChart } from "../chart/ChartContext";
import { NiftyMovers } from "../chart/NiftyMovers";
import type { ChartSignalContext } from "../chart/chartTypes";
import { eodBust, eodFetch, useEodTick } from "../hooks/useEodTick";

const STRONG = 60;
const WEAK = 40;
type Verdict = "Risk-on" | "Neutral" | "Risk-off";
type Rsi = { d: number | null; w: number | null; m: number | null };

/**
 * Top Down Approach (2026-12-20, first called Market Weather; owner: "top down approach ... pehle world market kya behave kar rahe hai, fir hamara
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
  stocks?: number; aligned?: number; beating?: number;
};
type Member = { symbol: string; close: number; r1d: number | null; r1m: number | null; r3m: number | null; rsi: Rsi; align: number; rs: number | null; rs1m: number | null; turnover_cr: number };
type Level = { verdict: Verdict; favour: number; against: number; counted: number; rows: Row[] };
type Market = {
  as_of: string | null; generated_at: string;
  rules: { strong: number; weak: number };
  world: Level & { regions: Record<string, string> };
  india: Level & { breadth: { stocks: number; d_strong: number | null; d_weak: number | null; w_strong: number | null; w_weak: number | null }; breadth_favour: number };
  sectors: { rows: Row[]; members?: Record<string, Member[]>; rs_days?: number };
  signals?: { buy: Sig[]; exit: Sig[]; blocked: number };
  history?: History;
  leaders?: Leaders;
};
type LeadCheck = "rs" | "rsi_m" | "rsi_w" | "rsi_d" | "near_high" | "above_low";
type Leader = { symbol: string; close: number; r3m: number; r6m: number; r12m: number; rsi: Rsi; from_high: number | null; above_low: number | null;
  sector: string | null; turnover_cr: number; rs: number; checks: Record<LeadCheck, boolean>; passed: number; stage: number | null;
  groups?: Partial<Record<LeadGroup, string>> };
type LeadGroup = "strong" | "leading";
type Leaders = { rows: Leader[]; universe: number; sectors?: Record<LeadGroup, string[]> | string[]; stages: Record<string, number>; leaders: number | Record<LeadGroup, number>; rules: { rs: number; from_high: number; above_low: number } };
type LevelKey = "world" | "india" | "sectors" | "stocks";
type FlowSum = { day: number | null; week: number | null; month: number | null; year: number | null };
type Flows = {
  daily: { date: string; fii_net: number | null; dii_net: number | null; fii_buy?: number | null; fii_sell?: number | null; dii_buy?: number | null; dii_sell?: number | null }[];
  summary?: { date: string; first: string; fii: FlowSum; dii: FlowSum; week_days: number };
  fpi?: { year: number; months: Record<string, number | null>; upto: string | null } | null;
  oi: { date: string; fii_long: number; fii_short: number; fii_long_pct: number | null; client_long?: number; client_short?: number }[];
};
type HPoint = { date: string; world: Tone; india: Tone; sectors: Tone; stocks: Tone; ups: number; downs: number };
type History = { weeks: HPoint[]; prev: HPoint; now: HPoint; flips: { level: LevelKey; from: Tone; to: Tone }[] };
type Sig = {
  symbol: string; close: number; change_pct: number; rsi_d: number; rsi_d_prev: number; rsi_w: number | null; sector: string | null;
  sector_rsi_w: number | null; turnover_cr: number; grade?: "A" | "B" | "C"; score?: number; stop?: number; risk_pct?: number | null;
  checks?: { world: number; india: number; sector: number }; rs?: number | null;
};

function useEodJson<T>(name: string): T | null | undefined {
  const [data, setData] = useState<T | null | undefined>(undefined);
  const tick = useEodTick();
  useEffect(() => {
    let alive = true;
    // GitHub's copy is the fresh one after the evening job, but GitHub serves a cached copy for ~5 minutes after a
    // push - so the site's own copy is read too and the newer of the two (by generated_at) is shown.
    const read = (p: Promise<Response>) => p.then((r) => (r.ok ? r.json() : null)).catch(() => null);
    Promise.all([read(eodFetch(`${name}?${eodBust()}`, { cache: "no-cache" })), read(fetch(`/eod/${name}?${eodBust()}`, { cache: "no-cache" }))])
      .then(([a, b]) => {
        const at = (j: { generated_at?: string } | null) => j?.generated_at ?? "";
        const j = a && b ? (at(b) > at(a) ? b : a) : a ?? b;
        if (alive) setData((cur) => (j ?? (tick ? cur : null)));
      });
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
const ISO: Record<string, string> = { SPX: "US", NDX: "US", DJI: "US", SHCOMP: "CN", HSI: "HK", NIKKEI: "JP", KOSPI: "KR", TAIEX: "TW", FTSE: "GB", DAX: "DE", CAC: "FR", NIFTY: "IN", SENSEX: "IN", BANKNIFTY: "IN", MIDCAP: "IN", SMALLCAP: "IN", VIX: "IN" };

// macro drivers: one line-icon set in a tinted tile instead of emoji (owner: "macro ke logo ko ache karo", "proffesional")
const MACRO: Record<string, { c: string; d: ReactNode }> = {
  DXY: { c: "#16a34a", d: <><circle cx="12" cy="12" r="8.5" /><path d="M14.6 9.2c-.5-.9-1.5-1.4-2.6-1.4-1.5 0-2.6.8-2.6 2 0 2.8 5.4 1.5 5.4 4.3 0 1.2-1.2 2.1-2.8 2.1-1.2 0-2.3-.6-2.8-1.5M12 6.2v1.6M12 16.2v1.6" /></> },
  US10Y: { c: "#2563eb", d: <><path d="M4 19h16" /><path d="M5 15.5l4-4 3 2.5 6.5-7" /><path d="M14.5 7h4v4" /></> },
  CRUDE: { c: "#1f2937", d: <><path d="M12 3.5c3 3.8 5.5 7 5.5 10a5.5 5.5 0 0 1-11 0c0-3 2.5-6.2 5.5-10z" /><path d="M9.5 14.5a2.6 2.6 0 0 0 2.5 2.4" /></> },
  USDINR: { c: "#0891b2", d: <><path d="M7 5.5h10M7 9.5h10M9.5 5.5c3.6 0 5 1.6 5 4s-1.9 4-5 4H8l7 5.5" /></> },
  GOLD: { c: "#d97706", d: <><path d="M3.5 18.5l2.2-6h12.6l2.2 6z" /><path d="M8 12.5l1.4-5h5.2l1.4 5" /></> },
  SILVER: { c: "#7c8aa0", d: <><path d="M3.5 18.5l2.2-6h12.6l2.2 6z" /><path d="M8 12.5l1.4-5h5.2l1.4 5" /></> },
  BTC: { c: "#f7931a", d: <><circle cx="12" cy="12" r="8.5" /><path d="M9.5 7.5v9M9.5 7.5h3.3a2 2 0 0 1 0 4.2H9.5M9.5 11.7h3.8a2.2 2.2 0 0 1 0 4.8H9.5M11 6v1.5M11 16.5V18M13 6v1.5M13 16.5V18" /></> },
};

function Flag({ k, emoji }: { k: string; emoji?: string }) {
  const [bad, setBad] = useState(false);
  const m = MACRO[k];
  if (m) {
    return (
      <span className="mw-macro-ic" style={{ ["--mc" as string]: m.c }} aria-hidden="true">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{m.d}</svg>
      </span>
    );
  }
  const iso = ISO[k];
  if (!iso || bad) return emoji ? <span className="mw-flag" aria-hidden="true">{emoji}</span> : null;
  return <img className="mw-flag-img" src={`https://flagcdn.com/${iso.toLowerCase()}.svg`} alt="" loading="lazy" onError={() => setBad(true)} />;
}


type Tone = "good" | "mixed" | "bad";
const TONE_WORD: Record<Tone, string> = { good: "Strong", mixed: "Mixed", bad: "Weak" };
const toneOf = (v: Verdict | undefined): Tone => (v === "Risk-on" ? "good" : v === "Risk-off" ? "bad" : "mixed");
const byW = (rows: Row[]) => [...rows].filter((r) => r.rsi.w != null).sort((x, y) => (y.rsi.w ?? 0) - (x.rsi.w ?? 0));

type Step = { n: number; key: LevelKey; view: string; level: string; tone: Tone; say: string; sub: ReactNode; target: string };

/** The top-down funnel (owner: "top down approach ka ui proper karo or easy karo ki world market abhi acha nhi hai",
 *  with a Satellite / Helicopter / Aerial / Microscopic view picture). One plain sentence per level, widest first,
 *  then a one-line "what to do" from the World + India verdicts. A row scrolls to its detail section. */
/** How many week closes in a row (counting back from today) the level has been in today's state. */
function heldFor(h: History, k: LevelKey): number {
  let n = 0;
  for (let i = h.weeks.length - 1; i >= 0 && h.weeks[i][k] === h.now[k]; i--) n++;
  return n;
}

function Funnel({ steps, plan, asOf, history }: { steps: Step[]; plan: { tone: Tone; text: string }; asOf: string | null; history?: History }) {
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const strong = steps.filter((s) => s.tone === "good").length;
  const K = 11; // each level is K% narrower on both sides - the last one ends almost in a point
  return (
    <section className="card mw-fn-card" aria-label="Top down at a glance">
      <div className="mw-fn-top">
        <div><h2>Top down at a glance</h2><span className="muted small">Read from the top — world first, stocks last · NSE data to {asOf ? day(asOf) : "—"}</span></div>
        <span className={`mw-fn-score mw-fn-${strong >= 3 ? "good" : strong <= 1 ? "bad" : "mixed"}`}><b>{strong}</b> of 4 levels strong</span>
      </div>
      {history && (history.flips.length > 0 ? (
        <div className="mw-fn-alert" role="status">
          <span className="mw-fn-alert-tag">Changed on {day(history.now.date)}</span>
          {history.flips.map((f) => {
            const st = steps.find((x) => x.key === f.level);
            return <span key={f.level} className="mw-fn-flip"><b>{st?.view ?? f.level}</b> <span className={`mw-fn-t mw-fn-${f.from}`}>{TONE_WORD[f.from]}</span> → <span className={`mw-fn-t mw-fn-${f.to}`}>{TONE_WORD[f.to]}</span></span>;
          })}
        </div>
      ) : <div className="mw-fn-alert mw-fn-calm"><span className="mw-fn-alert-tag">No change</span>No level changed its state on {day(history.now.date)}.</div>)}
      <div className="mw-fn-body">
        {steps.map((s, i) => (
          <button key={s.n} type="button" className={`mw-fn-row mw-fn-${s.tone}`} onClick={() => go(s.target)} title="Show the details">
            <span className="mw-fn-shape" aria-hidden="true">
              <span className="mw-fn-slice" style={{ clipPath: `polygon(${i * K}% 0, ${100 - i * K}% 0, ${100 - (i + 1) * K}% 100%, ${(i + 1) * K}% 100%)` }}>{s.n}</span>
            </span>
            <span className="mw-fn-view"><b>{s.view}</b><small>{s.level}</small></span>
            <span className="mw-fn-say">
              <span className="mw-fn-line"><span className="mw-fn-word">{TONE_WORD[s.tone]}</span>{s.say}</span>
              <small>{s.sub}</small>
            </span>
            {history ? (
              <span className="mw-fn-hist" title="Last 12 week closes, then today">
                <span className="mw-fn-cells">
                  {[...history.weeks, history.now].map((p, j, all) => (
                    <i key={p.date} className={`mw-fn-${p[s.key]}${j === all.length - 1 ? " now" : ""}`} title={`${j === all.length - 1 ? "Today" : `Week to ${day(p.date)}`}: ${TONE_WORD[p[s.key]]}`} />
                  ))}
                </span>
                <small>{(() => { const n = heldFor(history, s.key); return n >= history.weeks.length ? `${TONE_WORD[s.tone]} all 12 weeks` : n === 0 ? `New this week` : `${TONE_WORD[s.tone]} ${n + 1} week${n ? "s" : ""}`; })()}</small>
              </span>
            ) : <span />}
            <span className="mw-fn-go" aria-hidden="true">›</span>
          </button>
        ))}
      </div>
      <div className={`mw-fn-plan mw-fn-${plan.tone}`}><span className="mw-fn-plan-tag">What to do</span><span>{plan.text}</span></div>
    </section>
  );
}

function names(rows: Row[], name: (r: Row) => string) {
  return rows.map(name).join(", ");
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
      <span className="mw-tile-label">{r.country && r.region !== "Macro" ? r.label : r.inverse ? "Up is bad for India" : r.counted ? " " : "Shown, not counted"}</span>
      <span className="mw-rsi">
        <b>{num(r.rsi.w)}</b><span className="mw-arrow">{arrow(r.rsi.w, r.rsi_w_prev)}</span>
        <span className="mw-rsi-tag">W-RSI</span>
      </span>
      <span className="mw-tile-foot">D {num(r.rsi.d)} · M {num(r.rsi.m)} · <span className={r.r1w == null ? "" : r.r1w >= 0 ? "wk-up" : "wk-down"}>{pct(r.r1w)} wk</span></span>
      {sub && <span className="mw-tile-sub">{sub}</span>}
    </button>
  );
}

type DrillTab = "lead" | "lag" | "aligned" | "all";

/** Aerial -> Microscopic drill-down (owner: "kisi strong sector pe click karo to uske andar ke leader aur laggard stocks
 *  dikhein: RSI, Nifty ke mukable relative strength, D/W/M teeno 60 ke upar hai ya nahi (3/3 alignment)"). */
function SectorDrill({ sec, rows, onStock, onChart, onClose }: {
  sec: Row; rows: Member[]; onStock: (m: Member) => void; onChart: () => void; onClose: () => void;
}) {
  const [tab, setTab] = useState<DrillTab>("lead");
  useEffect(() => setTab("lead"), [sec.key]);
  const lead = rows.filter((m) => (m.rs ?? 0) > 0);
  const lag = rows.filter((m) => (m.rs ?? 0) < 0).reverse();
  const aligned = rows.filter((m) => m.align === 3);
  const list = tab === "lead" ? lead : tab === "lag" ? lag : tab === "aligned" ? aligned : rows;
  const maxRs = Math.max(1, ...rows.map((m) => Math.abs(m.rs ?? 0)));
  const z = zone(sec.rsi.w);
  return (
    <div className={`mw-dd mw-z-${z}`}>
      <div className="mw-dd-head">
        <div>
          <h3>{sec.label} <span className="mw-dd-rsi">W-RSI <b>{num(sec.rsi.w)}</b></span></h3>
          <span className="muted small">{rows.length} stocks · <b>{lead.length}</b> beat Nifty over 3 months · <b>{aligned.length}</b> with D, W and M RSI all {STRONG}+</span>
        </div>
        <div className="mw-dd-actions">
          <button type="button" className="mw-dd-chart" onClick={onChart}>Sector chart ›</button>
          <button type="button" className="mw-dd-x" onClick={onClose} aria-label="Close">×</button>
        </div>
      </div>
      <div className="aw-seg mw-seg" role="tablist" aria-label="Stocks">
        {([["lead", `Leaders (${lead.length})`], ["lag", `Laggards (${lag.length})`], ["aligned", `3/3 aligned (${aligned.length})`], ["all", `All (${rows.length})`]] as const).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {list.length === 0 ? <p className="act-empty">{tab === "aligned" ? `No stock here has all three RSIs at ${STRONG}+.` : "No stock in this list."}</p> : (
        <div className="mw-dd-table" role="table">
          <div className="mw-dd-row mw-dd-th" role="row">
            <span>Stock</span><span title="Daily · weekly · monthly RSI(14)">RSI D · W · M</span><span>Align</span><span title="3-month return minus Nifty's">vs Nifty 3M</span><span className="mw-dd-hide">1M</span>
          </div>
          {list.map((m) => {
            const rs = m.rs ?? 0;
            return (
              <button key={m.symbol} type="button" className="mw-dd-row" role="row" onClick={() => onStock(m)} title="Open the chart">
                <span className="logo-line"><span className="wk-logo"><StockLogo symbol={m.symbol} /></span><b>{m.symbol}</b></span>
                <span className="mw-dd-rsis">{(["d", "w", "m"] as const).map((k) => <span key={k} className={`mw-dd-r mw-z-${zone(m.rsi[k])}`}>{num(m.rsi[k])}</span>)}</span>
                <span className="mw-dd-align" title={`${m.align} of 3 timeframes at ${STRONG}+`}>{[0, 1, 2].map((i) => <i key={i} className={i < m.align ? "on" : ""} />)}<small>{m.align}/3</small></span>
                <span className="mw-dd-rs">
                  <span className="mw-dd-rsbar"><i className={rs >= 0 ? "up" : "down"} style={{ width: `${Math.min(50, (Math.abs(rs) / maxRs) * 50)}%`, [rs >= 0 ? "left" : "right"]: "50%" }} /></span>
                  <b className={rs >= 0 ? "wk-up" : "wk-down"}>{m.rs == null ? "—" : `${rs > 0 ? "+" : ""}${rs.toFixed(1)}%`}</b>
                </span>
                <span className={`mw-dd-hide ${(m.r1m ?? 0) >= 0 ? "wk-up" : "wk-down"}`}>{pct(m.r1m)}</span>
              </button>
            );
          })}
        </div>
      )}
      <p className="muted small mw-foot">Leaders beat Nifty over the last 3 months (stock return minus Nifty's), strongest first; laggards trail it, weakest first. Align = how many of the daily, weekly and monthly RSI are {STRONG} or above.</p>
    </div>
  );
}

const cr = (v: number | null | undefined) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")} Cr`);
const flowCls = (v: number | null | undefined) => (v == null ? "" : v >= 0 ? "wk-up" : "wk-down");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function oiWord(p: number | null | undefined) {
  if (p == null) return "—";
  return p < 30 ? "Heavily short" : p < 45 ? "More short than long" : p <= 55 ? "Balanced" : p <= 70 ? "More long than short" : "Heavily long";
}

/** FII / DII money flow (owner: "FII / DII ka roz ka paisa", "week or month or year ka paisa bhi dikhna chahiye"). */
function MoneyFlow({ f }: { f: Flows }) {
  const s = f.summary;
  const last = f.daily[f.daily.length - 1];
  const oi = f.oi[f.oi.length - 1];
  const oiSeries = f.oi.slice(-120);
  const fpiMonths = f.fpi ? Object.entries(f.fpi.months).filter(([k]) => k.startsWith(String(f.fpi!.year))).sort() : [];
  const fpiYear = fpiMonths.reduce((a, [, v]) => a + (v ?? 0), 0);
  const [fpiView, setFpiView] = useState<"months" | "years">("months");
  const years = useMemo(() => {
    const by: Record<string, number> = {};
    for (const [k, v] of Object.entries(f.fpi?.months ?? {})) by[k.slice(0, 4)] = (by[k.slice(0, 4)] ?? 0) + (v ?? 0);
    return Object.entries(by).sort().slice(-6);
  }, [f.fpi]);
  const since = (start: string) => (s && s.first > start ? ` (since ${day(s.first)})` : "");
  const W = 260, H = 54;
  const pts = oiSeries.map((r, i) => `${(i / Math.max(1, oiSeries.length - 1)) * W},${H - ((r.fii_long_pct ?? 0) / 100) * H}`).join(" ");
  return (
    <section className="card" id="td-flows">
      <div className="mw-head">
        <h2><span className="mw-step-n">2</span>Money flow · FII / DII</h2>
        <span className="muted small">Cash market, ₹ crore · NSE provisional figures after the close{s ? ` · last ${day(s.date)}` : ""}</span>
      </div>
      {s && last ? (
        <div className="mf-grid">
          {(["fii", "dii"] as const).map((w) => (
            <div key={w} className="mf-card">
              <span className="mf-who">{w === "fii" ? "FII / FPI" : "DII"}<small>{w === "fii" ? "Foreign investors" : "Mutual funds, insurers, banks"}</small></span>
              <b className={`mf-big ${flowCls(s[w].day)}`}>{cr(s[w].day)}</b>
              <span className="mf-bs">Bought ₹{Math.round((last[`${w}_buy`] ?? 0)).toLocaleString("en-IN")} · Sold ₹{Math.round((last[`${w}_sell`] ?? 0)).toLocaleString("en-IN")} Cr</span>
              <div className="mf-periods">
                {([["Week", s[w].week, s.week_days < 5 ? ` (${s.week_days} day${s.week_days > 1 ? "s" : ""})` : ""], ["Month", s[w].month, since(s.date.slice(0, 7) + "-01")], ["Year", s[w].year, since(s.date.slice(0, 4) + "-01-01")]] as const).map(([l, v, note]) => (
                  <span key={l}><small>{l}{note}</small><b className={flowCls(v)}>{cr(v)}</b></span>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : <p className="act-empty">FII / DII figures come with this evening's update.</p>}
      <div className="mf-grid">
        {fpiMonths.length > 0 && (
          <div className="mf-card">
            <div className="mf-card-top">
              <span className="mf-who">FPI investment · NSDL<small>Custodian-confirmed equity flow{f.fpi!.upto ? ` · up to ${f.fpi!.upto}` : ""}</small></span>
              <div className="aw-seg mw-seg mf-seg" role="tablist" aria-label="Period">
                {([["months", `${f.fpi!.year} by month`], ["years", `Last ${years.length} years`]] as const).map(([k, l]) => (
                  <button key={k} type="button" role="tab" aria-selected={fpiView === k} className={fpiView === k ? "active" : ""} onClick={() => setFpiView(k)}>{l}</button>
                ))}
              </div>
            </div>
            {(() => {
              const bars: [string, number, string][] = fpiView === "months"
                ? fpiMonths.map(([k, v]) => [MON[Number(k.slice(5)) - 1][0], v ?? 0, `${MON[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}`])
                : years.map(([y, v]) => [`'${y.slice(2)}`, v, `${y}${y === String(f.fpi!.year) ? " so far" : ""}`]);
              const max = Math.max(1, ...bars.map(([, v]) => Math.abs(v)));
              return (
                <div className={`mf-months ${fpiView === "years" ? "mf-years" : ""}`}>
                  {bars.map(([l, v, t]) => (
                    <span key={t} className="mf-mon" title={`${t}: ${cr(v)}`}>
                      {fpiView === "years" && <em className={flowCls(v)}>{v >= 0 ? "+" : "−"}{Math.abs(v) >= 10000 ? `${(Math.abs(v) / 100000).toFixed(2)}L` : `₹${Math.round(Math.abs(v)).toLocaleString("en-IN")} Cr`}</em>}
                      <span className="mf-mon-bar"><i className={v >= 0 ? "up" : "down"} style={{ height: `${(Math.abs(v) / max) * 50}%`, [v >= 0 ? "bottom" : "top"]: "50%" }} /></span>
                      <small>{l}</small>
                    </span>
                  ))}
                </div>
              );
            })()}
            {fpiView === "months"
              ? <span className="mf-bs">This month <b className={flowCls(f.fpi!.months[fpiMonths[fpiMonths.length - 1][0]])}>{cr(f.fpi!.months[fpiMonths[fpiMonths.length - 1][0]])}</b> · {f.fpi!.year} so far <b className={flowCls(fpiYear)}>{cr(fpiYear)}</b></span>
              : <span className="mf-bs">L = ₹ lakh crore · {years.length} years together <b className={flowCls(years.reduce((a, [, v]) => a + v, 0))}>{cr(years.reduce((a, [, v]) => a + v, 0))}</b></span>}
          </div>
        )}
        {oi && (
          <div className="mf-card">
            <span className="mf-who">FII index futures<small>Share of FII index-future contracts that are long · {day(oi.date)}</small></span>
            <b className="mf-big">{num(oi.fii_long_pct, 1)}% long <span className="mf-oi-word">{oiWord(oi.fii_long_pct)}</span></b>
            <svg className="mf-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="FII long share over the last months">
              <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="mf-mid" />
              <polyline points={pts} fill="none" />
            </svg>
            <span className="mf-bs">{num(oi.fii_long, 0)} long · {num(oi.fii_short, 0)} short contracts · line = last {oiSeries.length} sessions, middle = 50%</span>
          </div>
        )}
      </div>
      <p className="muted small mw-foot">FII selling with DII buying is common; what moves the market is a big, steady flow one way. Exchanges publish these figures only after the close — no source has them live.</p>
    </section>
  );
}

const STAGE_NAME: Record<number, string> = { 1: "Stage 1 · base", 2: "Stage 2 · uptrend", 3: "Stage 3 · topping", 4: "Stage 4 · downtrend" };

/** Leaders (owner: Minervini / O'Neil leaders, "apne ko rsi ke based par karna hai or percentage"): RS rating 1-99 from
 *  % returns, then RSI and % checks in place of moving averages. */
function LeadersSection({ L, onStock }: { L: Leaders; onStock: (r: Leader) => void }) {
  const [group, setGroup] = useState<LeadGroup>("strong");
  const [tab, setTab] = useState<"6" | "5">("6");
  const [all, setAll] = useState(false);
  const [mkt, setMkt] = useState<FnoMarket>("all");
  const grouped = Array.isArray(L.sectors) || !L.sectors ? null : L.sectors;
  const inGroup = L.rows.filter((r) => !grouped || r.groups?.[group]);
  const full = inGroup.filter((r) => r.passed === 6);
  const near = inGroup.filter((r) => r.passed === 5);
  const base = tab === "6" ? full : near;
  const list = base.filter((r) => inMarket(r.symbol, mkt));
  const shown = all ? list : list.slice(0, 25);
  const secName = (r: Leader) => (grouped ? r.groups?.[group] : r.sector) ?? "—";
  const GROUP_TEXT: Record<LeadGroup, ReactNode> = {
    strong: <>Stocks of <b>strong</b> sectors — weekly RSI 60+</>,
    leading: <>Stocks of <b>Leading</b> sectors — Sector Rotation's leading quadrant</>,
  };
  const CHECK: [LeadCheck, string][] = [["rs", `RS ${L.rules.rs}+`], ["rsi_m", "M-RSI 60+"], ["rsi_w", "W-RSI 60+"], ["rsi_d", "D-RSI 50+"], ["near_high", `≤${L.rules.from_high}% off high`], ["above_low", `${L.rules.above_low}%+ above low`]];
  return (
    <section className="card" id="td-leaders">
      <div className="mw-head">
        <h2><span className="mw-step-n">4</span>Leaders · RS rating</h2>
        {grouped && (
          <div className="aw-seg mw-seg" role="tablist" aria-label="Sector group">
            {([["strong", "Strong sectors"], ["leading", "Leading sectors"]] as const).map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={group === k} className={group === k ? "active" : ""} onClick={() => { setGroup(k); setAll(false); }}>
                {l} ({L.rows.filter((r) => r.groups?.[k] && r.passed === 6).length})</button>
            ))}
          </div>
        )}
      </div>
      <div className="ld-bar">
        <p className="ld-secs">{grouped ? <>{GROUP_TEXT[group]}: {grouped[group].length ? grouped[group].join(", ") : "none today"}</> : <>Strong and leading sectors: {(L.sectors as string[] | undefined)?.join(", ")}</>}</p>
        <div className="aw-seg mw-seg" role="tablist" aria-label="Checks passed">
          {([["6", `All 6 checks (${full.length})`], ["5", `5 of 6 (${near.length})`]] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "active" : ""} onClick={() => { setTab(k); setAll(false); }}>{l}</button>
          ))}
        </div>
      </div>
      <p className="muted small mw-foot"><b>RS rating</b> ranks all {L.universe} liquid stocks 1–99 by their % gain (last 3 months counted twice, plus 6, 9 and 12 months) — 99 beat everyone.
        A leader passes all six: {CHECK.map(([, l]) => l).join(" · ")}.
        Stages by RSI: {[1, 2, 3, 4].map((k) => `${STAGE_NAME[k].split(" · ")[1]} ${L.stages[String(k)] ?? 0}`).join(" · ")}.</p>
      {/* owner, 22 Dec: "isme future ka alag se karo" + "cup me kaise box me ate hai waise karo" */}
      <MarketTabs value={mkt} onChange={(m) => { setMkt(m); setAll(false); }} symbols={base.map((r) => r.symbol)} />
      {list.length === 0 ? <p className="act-empty">No stock in this list today.</p> : (
        <div className="cup-strong-grid">
          {shown.map((r) => (
            <button key={r.symbol} type="button" className="cup-strong-card ld-card" onClick={() => onStock(r)} title="Open the chart">
              <span className="vb-best-top">
                <span className="wk-logo"><StockLogo symbol={r.symbol} /></span>
                <span className="vb-best-name"><b>{r.symbol}{isFno(r.symbol) && <span className="or-tag-a" title="F&O stock">F&O</span>}</b>
                  <small>{secName(r)}{r.stage ? ` · ${STAGE_NAME[r.stage]}` : ""}</small></span>
                <span className="ld-card-rs" title="RS rating 1-99"><small>RS</small><b>{r.rs}</b></span>
              </span>
              <span className="ld-rsbar ld-card-bar"><i style={{ width: `${r.rs}%` }} /></span>
              <span className="ld-card-line"><small>RSI D · W · M</small>
                <span className="mw-dd-rsis">{(["d", "w", "m"] as const).map((k) => <span key={k} className={`mw-dd-r mw-z-${zone(r.rsi[k])}`}>{num(r.rsi[k])}</span>)}</span></span>
              <span className="vb-best-meta">
                <span>Off high <b>{r.from_high == null ? "—" : `${r.from_high.toFixed(1)}%`}</b> · 3M <b className={r.r3m >= 0 ? "wk-up" : "wk-down"}>{pct(r.r3m)}</b> · 12M <b className={r.r12m >= 0 ? "wk-up" : "wk-down"}>{pct(r.r12m)}</b></span>
              </span>
              <span className="ld-checks">{CHECK.map(([k, l]) => <i key={k} className={r.checks[k] ? "on" : ""} title={`${l}: ${r.checks[k] ? "yes" : "no"}`} />)}</span>
            </button>
          ))}
        </div>
      )}
      {list.length > 25 && <button type="button" className="btn-link mw-more" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show all ${list.length}`}</button>}
    </section>
  );
}

const MOOD: Record<string, string> = { strong: "strong", weak: "weak", mixed: "mixed", neutral: "neutral", supportive: "supportive", against: "against", unknown: "—" };

export function MarketWeatherPage() {
  const market = useEodJson<Market>("market.json");
  const flows = useEodJson<Flows>("flows.json");
  const { openChart } = useChart();
  const [showAll, setShowAll] = useState(false);
  const [gradePick, setGradePick] = useState<"all" | "A" | "AB">("all");
  const [drillKey, setDrillKey] = useState<string | null>(null);

  const openIndex = (r: Row) => openChart(r.chart, {
    strategy: "Top Down", title: r.label, timeframe: "1W", daily_rsi: r.rsi.d, weekly_rsi: r.rsi.w, monthly_rsi: r.rsi.m, signal_date: null,
  } as ChartSignalContext);
  const openMember = (m: Member) => openChart(m.symbol, {
    strategy: "Top-down", timeframe: "1D", daily_rsi: m.rsi.d, weekly_rsi: m.rsi.w, monthly_rsi: m.rsi.m, signal_date: market?.as_of ?? null,
  } as ChartSignalContext);
  const openStock = (s: Sig) => openChart(s.symbol, {
    strategy: "Top-down", timeframe: "1D", daily_rsi: s.rsi_d, weekly_rsi: s.rsi_w, monthly_rsi: null, signal_date: market?.as_of ?? null,
  } as ChartSignalContext);

  const buys = market?.signals?.buy ?? [];
  const exits = market?.signals?.exit ?? [];
  const counts = { A: buys.filter((s) => s.grade === "A").length, B: buys.filter((s) => s.grade === "B").length };
  const picked = useMemo(() => buys.filter((s) => gradePick === "all" || (gradePick === "A" ? s.grade === "A" : s.grade !== "C")), [buys, gradePick]);
  const shown = showAll ? picked : picked.slice(0, 15);

  if (market === undefined) return <div className="page mw-page"><p className="muted">Loading Top Down Approach…</p></div>;
  if (market === null) return <div className="page mw-page"><div className="card"><p>Top Down Approach has not been built yet — it comes with this evening's update.</p></div></div>;

  const world = market.world;
  // US: S&P 500, Nasdaq 100 and Dow Jones each in its own card (owner: "dow jones bhi add karo"); only the S&P counts
  const us = world.rows.filter((r) => r.country === "US");
  const regionRows = (reg: string) => world.rows.filter((r) => r.region === reg && r.country !== "US");
  const china = world.rows.find((r) => r.key === "SHCOMP");
  const hk = world.rows.find((r) => r.key === "HSI");
  const chinaWeak = china && hk && zone(china.rsi.w) === "weak" && zone(hk.rsi.w) === "weak";
  const b = market.india.breadth;

  const drillSec = drillKey ? market.sectors.rows.find((r) => r.key === drillKey) ?? null : null;

  // the funnel: one plain sentence per level
  const wMarkets = byW(world.rows.filter((r) => r.region !== "Macro" && (r.counted || r.country === "US")));
  const wName = (r: Row) => (r.country === "US" ? `US ${r.label}` : r.country ?? r.label);
  const wStrong = wMarkets.filter((r) => zone(r.rsi.w) === "strong");
  const wWeak = wMarkets.filter((r) => zone(r.rsi.w) === "weak");
  const wTone = toneOf(world.verdict);
  const helpers = world.rows.filter((r) => r.counted && (r.favour ?? 0) > 0);
  const hurts = world.rows.filter((r) => r.counted && r.region === "Macro" && (r.favour ?? 0) < 0);
  const nifty = market.india.rows.find((r) => r.key === "NIFTY");
  const iTone = toneOf(market.india.verdict);
  const secs = byW(market.sectors.rows);
  const sStrong = secs.filter((r) => zone(r.rsi.w) === "strong");
  const sWeak = secs.filter((r) => zone(r.rsi.w) === "weak");
  const sTone: Tone = sStrong.length >= 3 && sStrong.length > sWeak.length ? "good" : sWeak.length > sStrong.length ? "bad" : "mixed";
  const kTone: Tone = market.history?.now?.stocks ?? (exits.length > buys.length * 1.5 ? "bad" : buys.length > exits.length * 1.5 && counts.A > 0 ? "good" : "mixed");
  const steps: Step[] = [
    { n: 1, key: "world", view: "Satellite view", level: "World markets", tone: wTone, target: "td-world",
      say: wTone === "bad" ? `Not good right now — ${world.against} of ${world.counted} work against India, only ${helpers.length} helps.`
        : wTone === "good" ? `Supportive — ${helpers.length} of ${world.counted} help India, ${world.against} against.`
        : `Mixed — ${helpers.length} of ${world.counted} help India, ${world.against} work against it.`,
      sub: <>{wWeak.length > 0 && <>Weak: {names(wWeak, wName)}</>}{wStrong.length > 0 && <>{wWeak.length > 0 && " · "}Strong: {names(wStrong, wName)}</>}
        {hurts.length > 0 && <> · Against India: {names(hurts, (r) => r.label)}</>}{helpers.length > 0 && <> · Helps: {names(helpers, wName)}</>}</> },
    { n: 2, key: "india", view: "Helicopter view", level: "Indian market", tone: iTone, target: "td-india",
      say: iTone === "good" ? "Strong — the Indian market is in an uptrend." : iTone === "bad" ? "Weak — protect capital." : "In between — no clear trend.",
      sub: <>Nifty weekly RSI {num(nifty?.rsi.w)} · {num(b.w_strong)}% of stocks strong · VIX {num(market.india.rows.find((r) => r.key === "VIX")?.rsi.w)}{flows?.summary && <> · FII <span className={flowCls(flows.summary.fii.day)}>{cr(flows.summary.fii.day)}</span>, DII <span className={flowCls(flows.summary.dii.day)}>{cr(flows.summary.dii.day)}</span></>}</> },
    { n: 3, key: "sectors", view: "Aerial view", level: "Sectors", tone: sTone, target: "td-sectors",
      say: `${sStrong.length} of ${secs.length} sectors strong, ${sWeak.length} weak.`,
      sub: <>{sStrong.length > 0 && <>Lead: {names(sStrong.slice(0, 3), (r) => r.label)}</>}{sStrong.length > 0 && sWeak.length > 0 && " · "}{sWeak.length > 0 && <>Avoid: {names(sWeak.slice(-3), (r) => r.label)}</>}</> },
    { n: 4, key: "stocks", view: "Microscopic view", level: "Stocks", tone: kTone, target: "td-stocks",
      say: `${buys.length} BUY signals, ${exits.length} EXIT${counts.A === 0 ? " — no A-grade buy yet" : ""}.`,
      sub: <>Best A {counts.A} · Good B {counts.B} · C {buys.length - counts.A - counts.B}{market.leaders && <> · leaders: <b>{typeof market.leaders.leaders === "number" ? market.leaders.leaders : market.leaders.leaders.strong}</b> in strong sectors{typeof market.leaders.leaders === "number" ? "" : <>, <b>{market.leaders.leaders.leading}</b> in leading</>}</>}</> },
  ];
  const plan: { tone: Tone; text: string } =
    iTone === "bad" ? { tone: "bad", text: "India is weak — no new buys; protect open trades and follow the EXIT list." }
    : iTone === "mixed" ? { tone: "mixed", text: "Be choosy — take only A-grade signals in strong sectors, with a smaller size." }
    : wTone === "bad" ? { tone: "mixed", text: "India is strong but the world is weak — buy only in the strongest sectors, smaller size, tight stops." }
    : wTone === "good" ? { tone: "good", text: "Everything lines up — A and B signals in strong sectors are fair game." }
    : { tone: "good", text: "India is strong — prefer A and B signals in strong sectors." };

  return (
    <div className="page mw-page">
      <PageHero
        tone="rotation"
        eyebrow="Top down · World → India → Sectors → Signals"
        title="Top Down Approach"
        subtitle={<>Every level read by its RSI(14): <b>{STRONG}+ strong</b>, <b>{WEAK} and below weak</b>. Green means it helps an Indian long trade, amber means it works against it.</>}
        motif={<WeatherMotif />}
      />

      <Funnel steps={steps} plan={plan} asOf={market.as_of} history={market.history?.now ? market.history : undefined} />

      <section className="card" id="td-world">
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
          <div className="mw-grid">{us.map((r) => <Tile key={r.key} r={r} onOpen={openIndex} />)}</div></div>
        <div className="mw-region"><span className="mw-region-name">Asia</span>
          <div className="mw-grid">{regionRows("Asia").map((r) => <Tile key={r.key} r={r} onOpen={openIndex} />)}</div></div>
        <div className="mw-region"><span className="mw-region-name">Europe</span>
          <div className="mw-grid">{regionRows("Europe").map((r) => <Tile key={r.key} r={r} onOpen={openIndex} />)}</div></div>
        <div className="mw-region"><span className="mw-region-name">Macro</span>
          <div className="mw-grid">{regionRows("Macro").map((r) => <Tile key={r.key} r={r} onOpen={openIndex} />)}</div></div>
        <p className="muted small mw-foot">Dollar, US yield, crude, USD/INR: a <b>low</b> RSI is good for India. Gold, silver and bitcoin are shown, not counted; of the US indices only the S&P 500 counts. World closes are from the last session of each market (the US closes after our evening update).</p>
      </section>

      <section className="card" id="td-india">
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

      <NiftyMovers />

      {flows && <MoneyFlow f={flows} />}

      <section className="card" id="td-sectors">
        <div className="mw-head">
          <h2><span className="mw-step-n">3</span>Sectors</h2>
          <span className="muted small">Strongest weekly RSI first · click a sector to see its leader and laggard stocks</span>
        </div>
        <div className="mw-sectors">
          {market.sectors.rows.map((s) => (
            <button key={s.key} type="button" className={`mw-sec mw-z-${zone(s.rsi.w)}${drillKey === s.key ? " mw-sec-on" : ""}`} aria-expanded={drillKey === s.key}
              onClick={() => setDrillKey((k) => (k === s.key ? null : s.key))} title="Show its stocks">
              <span className="mw-sec-name">{s.label}</span>
              <span className="mw-bar"><i style={{ width: `${Math.max(0, Math.min(100, s.rsi.w ?? 0))}%` }} /><em style={{ left: `${STRONG}%` }} /><em style={{ left: `${WEAK}%` }} /></span>
              <span className="mw-sec-rsi"><b>{num(s.rsi.w)}</b>{arrow(s.rsi.w, s.rsi_w_prev)}</span>
              <span className="mw-sec-meta">D {num(s.rsi.d)}{s.quadrant ? ` · ${s.quadrant}` : ""}{s.stocks ? ` · ${s.beating}/${s.stocks} beat Nifty` : ""}</span>
            </button>
          ))}
        </div>
        {drillSec && <SectorDrill sec={drillSec} rows={market.sectors.members?.[drillSec.key] ?? []} onStock={openMember} onChart={() => openIndex(drillSec)} onClose={() => setDrillKey(null)} />}
      </section>

      {market.leaders && <LeadersSection L={market.leaders} onStock={(r) => openChart(r.symbol, {
        strategy: "Top-down", timeframe: "1D", daily_rsi: r.rsi.d, weekly_rsi: r.rsi.w, monthly_rsi: r.rsi.m, signal_date: market.as_of ?? null,
      } as ChartSignalContext)} />}

      <section className="card" id="td-stocks">
        <div className="mw-head">
          <h2><span className="mw-step-n">4</span>Trading signals · BUY</h2>
          <div className="aw-seg mw-seg" role="tablist" aria-label="Grade">
            {([["all", `All (${buys.length})`], ["AB", `Best + Good · A+B (${counts.A + counts.B})`], ["A", `Best · A (${counts.A})`]] as const).map(([k, l]) => (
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
                    {s.sector && <span className="mw-tag">{s.sector} · W-RSI {num(s.sector_rsi_w)}</span>}
                    {s.rs != null && <span className={`mw-tag ${s.rs >= 70 ? "mw-tag-rs" : ""}`} title="RS rating 1-99">RS {s.rs}</span>}</span>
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
