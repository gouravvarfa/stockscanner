import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PageHero } from "../components/PageHero";
import { StockLogo } from "../components/StockLogo";
import { useChart } from "../chart/ChartContext";
import { useLiveStrategies } from "../context/LiveStrategiesContext";
import { useWeeklyReport } from "../context/WeeklyReportContext";
import { SectorLogo } from "../components/SectorIcon";
import { StrategyBadge } from "../components/StrategyBadge";
import { MarketTabs, inMarket, isFno, type Market } from "../components/MarketTabs";
import {
  LIVE_STRATEGIES, MINOR_RULES, MINOR_STRATEGIES,
  type BaseStock, type EodRow, type LiveBase, type LiveStrategy, type MinorStrategy, type Reading, type Row,
} from "../services/liveStrategies";

/**
 * Live Strategies (2026-12-21, owner: "Strategy One, GFS, Advanced GFS, 50 GFS ... live ... or prd karo or nrd bhi ...
 * leading or strong sector ke chahiye ... alag alag tab ... frontend pehle jaisa na rahe ... proper"). One tab per
 * strategy over the stocks of strong and leading sectors. The four RSI strategies move with the live price; PRD and NRD
 * show the evening result. Cup, Value Buy, Weekly Sectors and Top Down stay on their end-of-day pages.
 */

const TABS = [...LIVE_STRATEGIES, "PRD", "NRD"] as const;
type Tab = (typeof TABS)[number];
const isLive = (t: Tab): t is LiveStrategy => (LIVE_STRATEGIES as readonly string[]).includes(t);

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (s: string) => `${Number(s.slice(8, 10))} ${MON[Number(s.slice(5, 7)) - 1]}`;
const price = (v: number | null) => (v == null ? "—" : v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const r1 = (v: number | null) => (v == null ? "—" : v.toFixed(1));

function ruleText(t: Tab, rules: LiveBase["rules"]): string {
  if (t === "Strategy One") {
    const s = rules["Strategy One"];
    return `Weekly RSI ${s.weekly_min}–${s.weekly_max} · Monthly RSI ${s.monthly_min}+ · no bearish divergence`;
  }
  if (t === "PRD") return `Positive reversal divergence, both legs' RSI above ${rules.PRD.leg_rsi_min} · evening result`;
  if (t === "NRD") return `Negative reversal divergence, both legs' RSI below ${rules.NRD.leg_rsi_max} · evening result`;
  const b = rules[t];
  const band = t === "GFS" ? `between ${b.daily_min} and ${b.daily_max}` : `${b.daily_min}–${b.daily_max}`;
  return `Daily RSI ${band} · Weekly above ${b.weekly_min} · Monthly above ${b.monthly_min}`;
}

function Motif() {
  const pts = [[-90, 30], [-60, 18], [-30, 26], [0, -2], [30, 8], [60, -24], [90, -36]];
  return (
    <svg viewBox="-110 -80 220 160" className="motif-svg">
      <line x1={-100} y1={-12} x2={100} y2={-12} className="m-dash" />
      <line x1={-100} y1={20} x2={100} y2={20} className="m-dash" />
      <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke="currentColor" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={90} cy={-36} r={7} style={{ fill: "#16a34a" }} />
    </svg>
  );
}

function Tags({ s, noFno }: { s: BaseStock; noFno?: boolean }) {
  return (
    <span className="ls-tags">
      {s.strong && <span className="ls-tag ls-tag-strong">Strong</span>}
      {s.leading && <span className="ls-tag ls-tag-lead">Leading</span>}
      {s.fno && !noFno && <span className="ls-tag">F&amp;O</span>}
    </span>
  );
}


export function LiveStrategiesPage() {
  const live = useLiveStrategies();
  const base = live.base;
  return (
    <div className="ls-page">
      <PageHero
        tone="dash"
        eyebrow="Live · strong and leading sectors"
        title="Live Strategies"
        subtitle="Strategy One and the three GFS screens, worked out from the live price as the market moves. PRD and NRD show the evening scan."
        motif={<Motif />}
      >
        {base && <span className="hero-pill">{Object.keys(base.stocks).length} stocks · base {day(base.data_as_of)}</span>}
      </PageHero>
      <LiveStrategiesBoard />
    </div>
  );
}

/** The tabs, the live table and the action boxes - on the Live Strategies page and, with no scan run, on the Setup
 *  Scanner (owner, 2026-12-21: "yaha kaha show horaha hai"). */
export function LiveStrategiesBoard() {
  const live = useLiveStrategies();
  const { openChart } = useChart();
  // owner, 2026-12-21: "live stretegies me bhi future ka alg aye" - All / F&O / Equity like One Red
  const [market, setMarket] = useState<Market>("all");
  const mk = <T extends { symbol: string }>(rows: T[]) => rows.filter((r) => inMarket(r.symbol, market));
  // owner, 2026-12-21: "jo strong sector psu bank wagera aarahe hai unke chart bhi open hojaye": a sector chip opens
  // its index chart (the index name from the Weekly Sectors report; TradingView when the index is not on Angel One)
  const { report: weekly } = useWeeklyReport();
  const sectorKey = (label: string) => {
    const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
    return weekly?.sectors?.find((x) => norm(x.label) === norm(label))?.key ?? norm(label);
  };
  const openSector = (label: string) => {
    const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
    const s = weekly?.sectors?.find((x) => norm(x.label) === norm(label));
    if (s?.equal_weight || (s && !s.index_label)) {
      if (s.tv_symbol) window.open(`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(s.tv_symbol)}`, "_blank", "noopener");
      return;
    }
    openChart(s?.index_label ?? `NIFTY ${label.toUpperCase()}`, {
      strategy: "Strong sector", daily_rsi: s?.rsi.d ?? null, weekly_rsi: s?.rsi.w ?? null, monthly_rsi: s?.rsi.m ?? null,
      signal_date: null, indicators: { rsi: true, volume: true, bollinger: true },
    });
  };
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get("tab") as Tab | null;
  const tab: Tab = fromUrl && (TABS as readonly string[]).includes(fromUrl) ? fromUrl : "Strategy One";
  const setTab = (t: Tab) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", t); return n; }, { replace: true });
  const { watch } = live;
  useEffect(() => watch(), [watch]);
  const [perm, setPerm] = useState(() => (typeof Notification === "undefined" ? "unsupported" : Notification.permission));

  const base = live.base;
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    if (live.lists) for (const n of LIVE_STRATEGIES) c[n] = live.lists[n].now.length;
    if (base) {
      c.PRD = (base.eod.PRD?.length ?? 0) + (base.eod["PRD Forming"]?.length ?? 0);
      c.NRD = (base.eod.NRD?.length ?? 0) + (base.eod["NRD Forming"]?.length ?? 0);
    }
    return c;
  }, [live.lists, base]);

  const chart = (symbol: string, strategy: string, r: { d: number | null; w: number | null; m: number | null }, explanation: string) =>
    openChart(symbol, { strategy, daily_rsi: r.d, weekly_rsi: r.w, monthly_rsi: r.m, signal_date: null, timeframe: "1D", divergence_timeframe: "Daily", explanation });

  const stateText = live.status === "live" ? "Live — RSI moves with every price"
    : live.status === "closed" ? (live.closeDay ? `Market closed — showing today's close (${day(live.closeDay)})` : `Market closed — showing the close of ${base ? day(base.data_as_of) : "the last day"}`)
    : live.status === "error" ? "Live prices unavailable — showing the evening result"
    : live.status === "off" ? "Showing the evening result"
    : null; // connecting: shown in the navbar only

  return (
    <div className="ls-board">
      {base && (
        <div className="ls-sectors" aria-label="Sectors these stocks come from">
          <div className="ls-sec-row">
            <span className="ls-sec-kind ls-sec-strong">Strong sectors</span>
            <span className="ls-sec-note">Index RSI above 60 on D · W · M</span>
            <span className="ls-sec-list">{base.strong_sectors.length ? base.strong_sectors.map((x) => <button type="button" key={x} className="ls-sec-chip ls-chip-strong" title={`Open the ${x} index chart`} onClick={() => openSector(x)}><SectorLogo sectorKey={sectorKey(x)} size={22} />{x}</button>) : <span className="muted small">None today</span>}</span>
          </div>
          <div className="ls-sec-row">
            <span className="ls-sec-kind ls-sec-lead">Leading sectors</span>
            <span className="ls-sec-note">Leading quadrant · Weekly Sectors</span>
            <span className="ls-sec-list">{base.leading_sectors.length ? base.leading_sectors.map((x) => <button type="button" key={x} className="ls-sec-chip ls-chip-lead" title={`Open the ${x} index chart`} onClick={() => openSector(x)}><SectorLogo sectorKey={sectorKey(x)} size={22} />{x}</button>) : <span className="muted small">None this week</span>}</span>
          </div>
        </div>
      )}
      <div className="ls-tabs" role="tablist" aria-label="Strategy">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={`ls-tab${tab === t ? " active" : ""}`} onClick={() => setTab(t)}>
            <span className="ls-tab-top"><StrategyBadge name={t} size={38} /><span className="ls-count">{counts[t] ?? "·"}</span></span>
            <span className="ls-tab-foot"><span className="ls-tab-name">{t}</span>
            {isLive(t) ? <span className="ls-mode ls-mode-live" title="Moves with the live price">Live</span> : <span className="ls-mode" title="Evening result">EOD</span>}</span>
          </button>
        ))}
      </div>

      <div className="ls-filter-row">
      <MarketTabs value={market} onChange={setMarket} symbols={base ? (isLive(tab) && live.lists ? live.lists[tab].now : [...(base.eod[tab] ?? []), ...(base.eod[`${tab} Forming`] ?? [])]).map((r) => r.symbol) : []} />
      <div className="ls-bar">
        {stateText && <span className={`or-live-state or-live-${live.status}`}><span className="or-live-dot" aria-hidden="true" />{stateText}</span>}
        <span className="ls-bar-gap" />
        <button type="button" className={`ors-chip${live.enabled ? " on" : ""}`} aria-pressed={live.enabled} onClick={() => live.setEnabled(!live.enabled)}>
          <span className="ors-check" aria-hidden="true">{live.enabled ? "✓" : ""}</span>Alerts for new stocks
        </button>
        {live.enabled && perm === "default" && (
          <button type="button" className="ors-link" onClick={() => void Notification.requestPermission().then(setPerm)}>Allow desktop notifications</button>
        )}
      </div>
      </div>

      {base === undefined && <div className="card ls-empty">Loading…</div>}
      {base === null && <div className="card ls-empty">The evening base is not ready yet. It is built after the market closes.</div>}
      {base && (
        <div className="card ls-card">
          <div className="ls-card-head">
            <h2 className="ls-title-badge"><StrategyBadge name={tab} size={30} />{tab}</h2>
            <span className="muted small">{ruleText(tab, base.rules)}</span>
          </div>
          {isLive(tab) && live.lists
            ? <LiveTable name={tab} rows={mk(live.lists[tab].now)} since={live.since} asOf={base.data_as_of} onChart={chart} />
            : <EodTable tab={tab} base={base} market={market} onChart={chart} />}
        </div>
      )}
      {/* owner, 2026-12-21: "new today close to it or dropped today ... scanner wale result ke niche karo" */}
      {base && isLive(tab) && live.lists && (
        <div className="act-grid ls-act">
          <ActBox cls="act-watch" title="New today" note="Qualify now, not in the evening list" rows={mk(live.lists[tab].now.filter((r) => !r.wasIn))}
            val={(r) => (live.since[`${tab}:${r.symbol}`] ? `since ${live.since[`${tab}:${r.symbol}`]}` : price(r.ltp))} onPick={(r) => chart(r.symbol, tab, r.r, `${tab}: qualifies live.`)} />
          <ActBox cls="act-near" title="Close to it" note="Within 2 RSI points of the rule" rows={mk(live.lists[tab].near)}
            val={(r) => `${(r as Row & { gap: number }).gap.toFixed(1)} away`} onPick={(r) => chart(r.symbol, tab, r.r, `${tab}: close to qualifying.`)} />
          <ActBox cls="act-weak" title="Dropped today" note="In the evening list, out at the live price" rows={mk(live.lists[tab].dropped)}
            val={(r) => `D ${r1(r.r.d)}`} onPick={(r) => chart(r.symbol, tab, r.r, `${tab}: dropped out at the live price.`)} />
        </div>
      )}

      {base && <MinorSection />}
    </div>
  );
}

function LiveTable({ name, rows, since, asOf, onChart }: {
  name: LiveStrategy; rows: Row[]; since: Record<string, string>; asOf: string;
  onChart: (symbol: string, strategy: string, r: Reading, explanation: string) => void;
}) {
  // stock cards like Cup's "Strong sector cups" (owner, 2026-12-21: "cup pattern me kaise box me stocks dikhrahe hai
  // waisa system chahiye mujhe")
  if (rows.length === 0) return <p className="muted ls-none">No stock of a strong or leading sector qualifies right now.</p>;
  return (
    <div className="cup-strong-grid ls-grid">
      {rows.map((x) => (
        <button key={x.symbol} type="button" className="cup-strong-card ls-card-stock" title="Open the chart"
          onClick={() => onChart(x.symbol, name, x.r, `${name}: RSI D ${r1(x.r.d)} · W ${r1(x.r.w)} · M ${r1(x.r.m)}${x.r.live ? " (live)" : ""}.`)}>
          <span className="vb-best-top">
            <span className="wk-logo"><StockLogo symbol={x.symbol} /></span>
            <span className="vb-best-name"><b>{x.symbol}{isFno(x.symbol) && <span className="or-tag-a" title="F&O stock">F&O</span>}</b><small>{x.stock.sector ?? ""}</small></span>
          </span>
          <span className="ls-card-tags">
            {x.wasIn
              ? <span className="ls-since ls-since-old">Since {day(asOf)}</span>
              : <span className="ls-since ls-since-new">New{since[`${name}:${x.symbol}`] ? ` · ${since[`${name}:${x.symbol}`]}` : " today"}</span>}
            <Tags s={x.stock} noFno />
          </span>
          <span className="ls-card-price">
            <b>{price(x.ltp ?? x.stock.close)}</b>
            <span className={x.chg == null ? "muted" : x.chg >= 0 ? "text-success" : "text-danger"}>{x.chg == null ? "—" : `${x.chg >= 0 ? "+" : ""}${x.chg.toFixed(2)}%`}</span>
          </span>
          <span className="ls-card-rsi"><span>D <b>{r1(x.r.d)}</b></span><span>W <b>{r1(x.r.w)}</b></span><span>M <b>{r1(x.r.m)}</b></span></span>
        </button>
      ))}
    </div>
  );
}

function EodTable({ tab, base, market, onChart }: {
  tab: Tab; base: LiveBase; market: Market; onChart: (symbol: string, strategy: string, r: { d: number | null; w: number | null; m: number | null }, explanation: string) => void;
}) {
  const rows: (EodRow & { kind: string })[] = [
    ...(base.eod[tab] ?? []).map((r) => ({ ...r, kind: "Confirmed" })),
    ...(base.eod[`${tab} Forming`] ?? []).map((r) => ({ ...r, kind: "Forming" })),
  ].filter((r) => inMarket(r.symbol, market));
  return (
    <>
      <p className="ls-note">Divergences need the full swing structure, so this tab shows the scan of {day(base.data_as_of)}'s close. A live version is coming next.</p>
      {rows.length === 0 ? <p className="muted ls-none">No {tab} among strong and leading sector stocks at the last close.</p> : (
        <div className="cup-strong-grid ls-grid">
          {rows.map((r) => {
            const s = base.stocks[r.symbol];
            return (
              <button key={`${r.kind}-${r.symbol}`} type="button" className="cup-strong-card ls-card-stock" title={r.explanation}
                onClick={() => onChart(r.symbol, tab, { d: r.daily_rsi, w: r.weekly_rsi, m: r.monthly_rsi }, r.explanation)}>
                <span className="vb-best-top">
                  <span className="wk-logo"><StockLogo symbol={r.symbol} /></span>
                  <span className="vb-best-name"><b>{r.symbol}{isFno(r.symbol) && <span className="or-tag-a" title="F&O stock">F&O</span>}</b><small>{s?.sector ?? ""}</small></span>
                </span>
                <span className="ls-card-tags">
                  <span className={`ls-since ${r.kind === "Confirmed" ? "ls-since-new" : "ls-since-old"}`}>{r.kind}</span>
                  {s && <Tags s={s} noFno />}
                </span>
                <span className="ls-card-price"><span className="muted">Timeframe</span><b>{r.timeframes.length ? r.timeframes.join(", ") : "—"}</b></span>
                <span className="ls-card-rsi"><span>D <b>{r1(r.daily_rsi)}</b></span><span>W <b>{r1(r.weekly_rsi)}</b></span><span>M <b>{r1(r.monthly_rsi)}</b></span></span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

function ActBox<T extends Row>({ cls, title, note, rows, val, onPick }: {
  cls: string; title: string; note: string; rows: T[]; val: (r: T) => string; onPick: (r: T) => void;
}) {
  return (
    <div className={`act-box ${cls}`}>
      <div className="act-head"><span className="act-name">{title}</span><span className="act-count">{rows.length}</span></div>
      <p className="act-note">{note}</p>
      {rows.length === 0 ? <p className="act-empty">None right now.</p> : (
        <ul className="act-items act-items-logo">
          {rows.map((r) => (
            <li key={r.symbol} onClick={() => onPick(r)} title="Open the chart">
              <span className="act-logo"><StockLogo symbol={r.symbol} /></span>
              <span className="act-main">{r.symbol}</span>
              <span className="act-sub">{r.stock.sector ?? ""}</span>
              <span className="act-val">{val(r)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Minor GFS (2026-12-21, owner: "minor gfs ka bhi karna hai ... uska section alag banana uske niche"): daily and hourly
 *  RSI above 60 with the 15-minute RSI in the GFS band (38-45) or, for Minor Advanced GFS, 58-65. Intraday, so live
 *  in market hours only. */
function MinorSection() {
  const live = useLiveStrategies();
  const { openChart } = useChart();
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get("minor") as MinorStrategy | null;
  const tab: MinorStrategy = fromUrl && (MINOR_STRATEGIES as readonly string[]).includes(fromUrl) ? fromUrl : "Minor GFS";
  const setTab = (t: MinorStrategy) => setParams((p) => { const n = new URLSearchParams(p); n.set("minor", t); return n; }, { replace: true });
  const [market, setMarket] = useState<Market>("all");
  const allRows = live.minor?.[tab] ?? [];
  const rows = allRows.filter((r) => inMarket(r.symbol, market));
  const it = live.intraday;
  const band = MINOR_RULES[tab];
  const rule = `Daily RSI above ${MINOR_RULES.daily_min} · Hourly above ${MINOR_RULES.hourly_min} · 15-min ${tab === "Minor GFS" ? `between ${band.m15_min} and ${band.m15_max}` : `${band.m15_min}–${band.m15_max}`}`;
  const state = live.status === "closed" ? "Intraday strategy — it runs in market hours, 9:15 to 3:30."
    : live.status === "error" || live.status === "off" ? "Live prices are needed for the hourly and 15-minute RSI."
    : !it ? "Getting hourly and 15-minute candles…"
    : it.loading || it.loaded < it.total ? `Getting hourly and 15-minute candles — ${it.loaded} of ${it.total} stocks ready` : null;
  return (
    <section className="ls-minor" id="minor" aria-labelledby="ls-minor-title">
      <div className="ls-minor-head">
        <div>
          <h2 id="ls-minor-title">Minor GFS</h2>
          <p className="muted small">Hourly and 15-minute RSI, live · stocks of strong and leading sectors with a daily RSI above 60</p>
        </div>
        {it && <span className="hero-pill ls-minor-pill">{it.loaded} stocks watched</span>}
      </div>
      <div className="ls-tabs" role="tablist" aria-label="Minor strategy">
        {MINOR_STRATEGIES.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={`ls-tab${tab === t ? " active" : ""}`} onClick={() => setTab(t)}>
            <StrategyBadge name={t} size={26} />
            <span>{t}</span>
            <span className="ls-count">{live.minor ? live.minor[t].length : "·"}</span>
            <span className="ls-mode ls-mode-live">15m</span>
          </button>
        ))}
      </div>
      <MarketTabs value={market} onChange={setMarket} symbols={allRows.map((r) => r.symbol)} />
      <div className="card ls-card">
        <div className="ls-card-head">
          <h2>{tab}</h2>
          <span className="muted small">{rule}</span>
        </div>
        {state && <p className="ls-note">{state}</p>}
        <div className="table-wrap">
          <table className="ls-table">
            <thead>
              <tr>
                <th>Stock</th><th>Since</th><th className="num-cell">Price</th><th className="num-cell">Day</th>
                <th className="num-cell">Daily RSI</th><th className="num-cell">Hourly RSI</th><th className="num-cell">15-min RSI</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.symbol} className="wk-click" title="Open daily, hourly and 15-minute charts side by side"
                  onClick={() => openChart(x.symbol, {
                    strategy: tab, daily_rsi: x.r.d, weekly_rsi: null, monthly_rsi: null, signal_date: null, timeframe: "15m", multi: ["15m", "1H", "1D"],
                    divergence_timeframe: "15 min", explanation: `${tab}: RSI D ${r1(x.r.d)} · 1H ${r1(x.r.h)} · 15m ${r1(x.r.m15)} (live).`,
                  })}>
                  <td>
                    <div className="or-stock">
                      <span className="wk-logo"><StockLogo symbol={x.symbol} /></span>
                      <div><b>{x.symbol}</b> <Tags s={x.stock} />{x.stock.sector && <div className="muted small">{x.stock.sector}</div>}</div>
                    </div>
                  </td>
                  <td><span className="ls-since ls-since-new">{live.since[`${tab}:${x.symbol}`] ? `Since ${live.since[`${tab}:${x.symbol}`]}` : "Now"}</span></td>
                  <td className="num-cell">{price(x.ltp ?? x.stock.close)}</td>
                  <td className={`num-cell ${x.chg == null ? "muted" : x.chg >= 0 ? "text-success" : "text-danger"}`}>
                    {x.chg == null ? "—" : `${x.chg >= 0 ? "+" : ""}${x.chg.toFixed(2)}%`}
                  </td>
                  <td className="num-cell"><span className="ls-rsi">{r1(x.r.d)}</span></td>
                  <td className="num-cell"><span className="ls-rsi">{r1(x.r.h)}</span></td>
                  <td className="num-cell"><span className="ls-rsi">{r1(x.r.m15)}</span></td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={7} className="muted">{live.status === "live" && it && !it.loading ? `No stock is in ${tab} right now.` : "—"}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
