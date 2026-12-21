import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { PageHero } from "../components/PageHero";
import { StockLogo } from "../components/StockLogo";
import { useChart } from "../chart/ChartContext";
import { useLiveStrategies } from "../context/LiveStrategiesContext";
import { LIVE_STRATEGIES, type BaseStock, type EodRow, type LiveBase, type LiveStrategy, type Reading, type Row } from "../services/liveStrategies";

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

function Tags({ s }: { s: BaseStock }) {
  return (
    <span className="ls-tags">
      {s.strong && <span className="ls-tag ls-tag-strong">Strong</span>}
      {s.leading && <span className="ls-tag ls-tag-lead">Leading</span>}
      {s.fno && <span className="ls-tag">F&amp;O</span>}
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
    : live.status === "closed" ? `Market closed — showing the close of ${base ? day(base.data_as_of) : "the last day"}`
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
            <span className="ls-sec-list">{base.strong_sectors.length ? base.strong_sectors.map((x) => <span key={x} className="ls-sec-chip ls-chip-strong">{x}</span>) : <span className="muted small">None today</span>}</span>
          </div>
          <div className="ls-sec-row">
            <span className="ls-sec-kind ls-sec-lead">Leading sectors</span>
            <span className="ls-sec-note">Leading quadrant · Weekly Sectors</span>
            <span className="ls-sec-list">{base.leading_sectors.length ? base.leading_sectors.map((x) => <span key={x} className="ls-sec-chip ls-chip-lead">{x}</span>) : <span className="muted small">None this week</span>}</span>
          </div>
        </div>
      )}
      <div className="ls-tabs" role="tablist" aria-label="Strategy">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={`ls-tab${tab === t ? " active" : ""}`} onClick={() => setTab(t)}>
            <span>{t}</span>
            <span className="ls-count">{counts[t] ?? "·"}</span>
            {isLive(t) ? <span className="ls-mode ls-mode-live" title="Moves with the live price">Live</span> : <span className="ls-mode" title="Evening result">EOD</span>}
          </button>
        ))}
      </div>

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

      {base === undefined && <div className="card ls-empty">Loading…</div>}
      {base === null && <div className="card ls-empty">The evening base is not ready yet. It is built after the market closes.</div>}
      {base && (
        <div className="card ls-card">
          <div className="ls-card-head">
            <h2>{tab}</h2>
            <span className="muted small">{ruleText(tab, base.rules)}</span>
          </div>
          {isLive(tab) && live.lists
            ? <LiveTable name={tab} rows={live.lists[tab].now} since={live.since} asOf={base.data_as_of} onChart={chart} />
            : <EodTable tab={tab} base={base} onChart={chart} />}
        </div>
      )}

      {base && isLive(tab) && live.lists && (
        <div className="act-grid ls-act">
          <ActBox cls="act-watch" title="New today" note="Qualify now, not in the evening list" rows={live.lists[tab].now.filter((r) => !r.wasIn)}
            val={(r) => (live.since[`${tab}:${r.symbol}`] ? `since ${live.since[`${tab}:${r.symbol}`]}` : price(r.ltp))} onPick={(r) => chart(r.symbol, tab, r.r, `${tab}: qualifies live.`)} />
          <ActBox cls="act-near" title="Close to it" note="Within 2 RSI points of the rule" rows={live.lists[tab].near}
            val={(r) => `${(r as Row & { gap: number }).gap.toFixed(1)} away`} onPick={(r) => chart(r.symbol, tab, r.r, `${tab}: close to qualifying.`)} />
          <ActBox cls="act-weak" title="Dropped today" note="In the evening list, out at the live price" rows={live.lists[tab].dropped}
            val={(r) => `D ${r1(r.r.d)}`} onPick={(r) => chart(r.symbol, tab, r.r, `${tab}: dropped out at the live price.`)} />
        </div>
      )}
    </div>
  );
}

const arrow = (v: number | null, ref: number | null) => (v == null || ref == null || Math.abs(v - ref) < 0.5 ? "→" : v > ref ? "↑" : "↓");
const pct = (v: number | null) => (v == null ? "" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);

/** One stock as a tile (owner, 2026-12-21: Top Down's cards as the reference, "bhot proffessional ho"): the strategy's
 *  deciding RSI large, the other two and the day's move underneath. */
function Tile({ symbol, s, big, bigTag, ref0, foot, chg, flag, title, onOpen }: {
  symbol: string; s?: BaseStock; big: number | null; bigTag: string; ref0: number | null; foot: string; chg?: number | null;
  flag?: string | null; title: string; onOpen: () => void;
}) {
  return (
    <button type="button" className={`ls-tile${flag ? " ls-tile-flag" : ""}`} onClick={onOpen} title={title}>
      <span className="ls-tile-head">
        <span className="ls-tile-logo"><StockLogo symbol={symbol} /></span>
        <span className="ls-tile-name">{symbol}</span>
        {flag && <span className="ls-tile-badge">{flag}</span>}
      </span>
      <span className="ls-tile-label">{s?.sector ?? " "}{s && <Tags s={s} />}</span>
      <span className="ls-tile-rsi">
        <b>{big == null ? "—" : big.toFixed(1)}</b>
        <span className="ls-tile-arrow">{arrow(big, ref0)}</span>
        <span className="ls-tile-tag">{bigTag}</span>
      </span>
      <span className="ls-tile-foot">
        {foot}
        {chg != null && <> · <span className={chg >= 0 ? "wk-up" : "wk-down"}>{pct(chg)} day</span></>}
      </span>
    </button>
  );
}

function Group({ name, children, count }: { name: string; count: number; children: ReactNode }) {
  return (
    <div className="ls-group">
      <span className="ls-group-name">{name}<em>{count}</em></span>
      <div className="ls-grid">{children}</div>
    </div>
  );
}

function LiveTable({ name, rows, since, asOf, onChart }: {
  name: LiveStrategy; rows: Row[]; since: Record<string, string>; asOf: string;
  onChart: (symbol: string, strategy: string, r: Reading, explanation: string) => void;
}) {
  if (!rows.length) return <p className="ls-none">No stock of a strong or leading sector qualifies right now.</p>;
  // Strategy One is decided on the weekly RSI, the GFS screens on the daily
  const weekly = name === "Strategy One";
  const tile = (x: Row) => {
    const big = weekly ? x.r.w : x.r.d;
    const ref0 = weekly ? x.stock.w?.cur?.rsi ?? null : x.stock.d.rsi;
    const foot = weekly ? `D ${r1(x.r.d)} · M ${r1(x.r.m)}` : `W ${r1(x.r.w)} · M ${r1(x.r.m)}`;
    const at = since[`${name}:${x.symbol}`];
    return (
      <Tile key={x.symbol} symbol={x.symbol} s={x.stock} big={big} bigTag={weekly ? "W-RSI" : "D-RSI"} ref0={ref0}
        foot={`${foot} · ${price(x.ltp ?? x.stock.close)}`} chg={x.chg} flag={x.wasIn ? null : at ? `New ${at}` : "New"}
        title="Open the chart"
        onOpen={() => onChart(x.symbol, name, x.r, `${name}: RSI D ${r1(x.r.d)} · W ${r1(x.r.w)} · M ${r1(x.r.m)}${x.r.live ? " (live)" : ""}.`)} />
    );
  };
  const fresh = rows.filter((x) => !x.wasIn);
  const old = rows.filter((x) => x.wasIn);
  return (
    <div className="ls-groups">
      {fresh.length > 0 && <Group name="New today" count={fresh.length}>{fresh.map(tile)}</Group>}
      {old.length > 0 && <Group name={`In since ${day(asOf)}`} count={old.length}>{old.map(tile)}</Group>}
    </div>
  );
}

function EodTable({ tab, base, onChart }: {
  tab: Tab; base: LiveBase; onChart: (symbol: string, strategy: string, r: { d: number | null; w: number | null; m: number | null }, explanation: string) => void;
}) {
  const conf = base.eod[tab] ?? [];
  const forming = base.eod[`${tab} Forming`] ?? [];
  const tile = (r: EodRow) => (
    <Tile key={r.symbol} symbol={r.symbol} s={base.stocks[r.symbol]} big={r.daily_rsi} bigTag="D-RSI" ref0={null}
      foot={`W ${r1(r.weekly_rsi)} · M ${r1(r.monthly_rsi)}${r.timeframes.length ? ` · ${r.timeframes.join(", ")}` : ""}`}
      title={r.explanation} onOpen={() => onChart(r.symbol, tab, { d: r.daily_rsi, w: r.weekly_rsi, m: r.monthly_rsi }, r.explanation)} />
  );
  return (
    <>
      <p className="ls-note">Divergences need the full swing structure, so this tab shows the scan of {day(base.data_as_of)}&apos;s close. A live version is coming next.</p>
      {!conf.length && !forming.length ? <p className="ls-none">No {tab} among strong and leading sector stocks at the last close.</p> : (
        <div className="ls-groups">
          {conf.length > 0 && <Group name="Confirmed" count={conf.length}>{conf.map(tile)}</Group>}
          {forming.length > 0 && <Group name="Forming" count={forming.length}>{forming.map(tile)}</Group>}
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
