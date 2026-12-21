import { useMemo, useState } from "react";
import { useEodResult } from "../../hooks/useEodResult";
import { useChart } from "../../chart/ChartContext";
import { StockLogo } from "../../components/StockLogo";
import type { ChartSignalContext } from "../../chart/chartTypes";
import { NSE_HOLIDAYS, istToday } from "../../data/nseHolidays";
import { useOneRedLive } from "../../context/OneRedLiveContext";

/**
 * One Red scanner (owner, 19 Dec 2026: "scanner me one red lao jaise ki bhot acha badi rally chal rahi ho or fir one
 * red aaye ... jaise abhi sunpharma ... pollymed ... wockpharma", then "strong sector", "isko dalo abb"). Every NSE stock
 * from the evening NSE bhavcopy (eod/one_red.json, built by the cloud EOD job) - nothing runs on the server.
 */

type Base = {
  symbol: string; close: number; change_pct: number; rsi: number | null; above_sma20: boolean; rise_20d_pct: number;
  turnover_cr: number; greens: number; rally_from: string; rally_pct: number; a_group: boolean; strong_sector: boolean;
  sector: string | null; fno?: boolean; leading_sector?: boolean;
};
type Signal = Base & {
  status: "new" | "waiting" | "triggered"; red_date: string; sessions_ago: number; red: [number, number, number, number];
  entry: number; stop: number; risk_pct: number; rsi_at_red: number | null; triggered_on: string | null; tf?: Tf;
};
type Tf = "1d" | "1w" | "1M";
type Watch = Base & { day_high: number; day_low: number };
type Payload = {
  rules: { min_greens: number; min_move_pct: number; min_turnover_cr: number; min_price: number; lookback_sessions: number;
    higher?: Record<"1w" | "1M", { min_move_pct: number; lookback: number }> };
  strong_sectors?: { key: string; label: string; rsi: { d: number | null; w: number | null; m: number | null } }[];
  leading_sectors?: { key: string; label: string }[];
  signals: Signal[]; watch: Watch[];
};

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (s: string) => `${Number(s.slice(8, 10))} ${MON[Number(s.slice(5, 7)) - 1]}`;
const price = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SECTOR_LABEL = { both: "Strong + Leading", strong: "Strong", leading: "Leading", any: "Any sector" } as const;
const TF_LABEL = { "1d": "Daily", "1w": "Weekly", "1M": "Monthly" } as const;
const UNIT = { "1d": "session", "1w": "week", "1M": "month" } as const;
const redLabel = (r: Signal) => r.tf === "1M" ? `${MON[Number(r.red_date.slice(5, 7)) - 1]} ${r.red_date.slice(0, 4)}` : r.tf === "1w" ? `Week to ${day(r.red_date)}` : day(r.red_date);
const STATUS: Record<Signal["status"], { label: string; hint: string }> = {
  new: { label: "New red", hint: "The red candle came on the last session" },
  waiting: { label: "Waiting", hint: "Red came earlier; price has not gone above its high yet, and no second red closed" },
  triggered: { label: "Breakout", hint: "Price went above the red high on the last candle" },
};

const CHART_TF = { "1d": "1D", "1w": "1W", "1M": "1M" } as const;

/** The site's chart for a scanner row, on the One Red's own timeframe (owner, 19 Dec 2026: "inke logo or chart bhi wahi
 * open hojaye", "jis time frame ka one red hai by defalt ussi ka ho"). */
function chartContext(r: Base & Partial<Signal>): ChartSignalContext {
  const tf = r.tf ?? "1d";
  return {
    strategy: "One Red", daily_rsi: tf === "1d" ? r.rsi : null, weekly_rsi: tf === "1w" ? r.rsi : null, monthly_rsi: tf === "1M" ? r.rsi : null,
    signal_date: r.red_date ?? null, divergence_timeframe: TF_LABEL[tf], timeframe: CHART_TF[tf],
    explanation: r.red
      ? `One Red (${TF_LABEL[tf].toLowerCase()}): ${r.greens} greens, +${r.rally_pct}% from ${day(r.rally_from)}, then red ${redLabel(r as Signal)}. Entry above ${price(r.entry!)}, stop ${price(r.stop!)}.`
      : `Rally running: ${r.greens} green days in a row, +${r.rally_pct}% from ${day(r.rally_from)} — waiting for the first red candle.`,
  };
}

/** The last trading day whose evening update should be in by now (weekdays; the cloud job runs at 7:15 pm IST, so
 * allow until 9 pm). NSE holidays come from data/nseHolidays.ts. */
export function expectedDay(now = new Date()): string {
  const ist = istToday(now);
  const d = new Date(ist);
  if (ist.getHours() < 21) d.setDate(d.getDate() - 1);
  const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  // weekends and NSE holidays have no update ("jis din chutti hai uska dhyan rakhna")
  while (d.getDay() === 0 || d.getDay() === 6 || NSE_HOLIDAYS.has(iso(d))) d.setDate(d.getDate() - 1);
  return iso(d);
}

/** How good a setup looks (owner, 19 Dec 2026: "ek best stock ka bhi dedo sab me best yah hai"): a bigger rally, a strong
 * (or leading) sector, A Group / F&O, a fresh red and a tight stop score higher. Risk above 8% is left out. */
export function bestScore(r: Signal): number {
  // a setup that already broke out is never the best pick (owner, 19 Dec 2026, on Glenmark weekly: "usko fir best me mat karo")
  // only a New red is the best pick ("best me bus jo one red hai wahi aaye"): no waiting ones, no breakouts
  if (r.risk_pct > 8 || r.status !== "new") return -Infinity;
  return r.rally_pct + r.greens + (r.strong_sector ? 10 : r.leading_sector ? 5 : 0) + (r.a_group ? 3 : 0) + (r.fno ? 3 : 0)
    + (r.status === "new" ? 4 : 0) - Math.max(0, r.risk_pct - 5) * 2;
}
function bestReasons(r: Signal): string[] {
  const out = [`+${r.rally_pct}% rally, ${r.greens} greens`];
  if (r.strong_sector) out.push("Strong sector"); else if (r.leading_sector) out.push("Leading sector");
  if (r.a_group) out.push("A Group");
  if (r.fno) out.push("F&O");
  out.push("New red")
  out.push(`${r.risk_pct.toFixed(1)}% risk`);
  return out;
}

export function OneRedScanner({ onBacktest }: { onBacktest: (symbol: string) => void }) {
  const data = useEodResult<Payload>("one_red");
  const { openChart } = useChart();
  const chart = (r: Base & Partial<Signal>) => openChart(r.symbol, chartContext(r));
  // owner, 19 Dec 2026: "strong sector", then "leading sector ke bhi lao"
  const [sectors, setSectors] = useState<"both" | "strong" | "leading" | "any">("both");
  const [aGroup, setAGroup] = useState(false);
  // 6% by default again (owner, 19 Dec 2026: "pehle iplac bhi araraha tha" -> "hnn default wapas"); 10%+ is one click
  const [minRally, setMinRally] = useState(6);
  // "one red weekly or monthly me bhi aye toh usse show karna"
  // "daily or monthly alag alag aaye ek me nhi aaye": one timeframe at a time, Daily first
  const [tfPick, setTfPick] = useState<Tf>("1d");
  const [minGreens, setMinGreens] = useState(3);
  // owner, 19 Dec 2026: "f&o alag dikhenge or equity alag alag dikhe tab me"
  // "neuland wale bhi do": All (F&O and cash-only together) opens first
  const [market, setMarket] = useState<"all" | "fno" | "equity">("all");

  const inMarket = (r: Base) => market === "all" || (market === "fno") === !!r.fno;
  const inSector = (r: Base) => sectors === "any" || (sectors === "strong" ? r.strong_sector
    : sectors === "leading" ? !!r.leading_sector : r.strong_sector || !!r.leading_sector);
  const pass = (r: Base) => inSector(r) && (!aGroup || r.a_group) && r.rally_pct >= minRally && r.greens >= minGreens;
  const keep = (r: Base) => inMarket(r) && pass(r);
  const onTf = (r: Signal) => (r.tf ?? "1d") === tfPick;
  const marketCount = useMemo(() => {
    const c = { all: 0, fno: 0, equity: 0 };
    const rows: Base[] = [...(data?.signals ?? []).filter(onTf), ...(tfPick === "1d" ? data?.watch ?? [] : [])];
    for (const r of rows) if (pass(r)) { c.all++; c[r.fno ? "fno" : "equity"]++; }
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, sectors, aGroup, minRally, minGreens, tfPick]);
  const tfCount = useMemo(() => {
    const c = { "1d": 0, "1w": 0, "1M": 0 };
    for (const r of data?.signals ?? []) if (keep(r)) c[r.tf ?? "1d"]++;
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, sectors, aGroup, minRally, minGreens, market]);
  const signals = useMemo(() => (data?.signals ?? []).filter((r) => keep(r) && onTf(r)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, sectors, aGroup, minRally, minGreens, market, tfPick]);
  const fresh = signals.filter((r) => r.status !== "triggered");
  const broke = signals.filter((r) => r.status === "triggered");
  const freshNew = fresh.filter((r) => r.status === "new");
  const freshWait = fresh.filter((r) => r.status === "waiting");
  const best = signals.reduce<Signal | null>((b, r) => (bestScore(r) > (b ? bestScore(b) : -Infinity) ? r : b), null);
  const watch = useMemo(() => (data?.watch ?? []).filter(keep),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, sectors, aGroup, minRally, minGreens, market]);

  if (data === undefined) return <div className="card state-block"><div className="state-title">Loading the scanner…</div></div>;
  if (data === null) {
    return (
      <div className="card state-block">
        <div className="state-title">No scanner result yet</div>
        <div className="state-subtitle">It is built every evening after the NSE close.</div>
      </div>
    );
  }

  const strong = data.strong_sectors ?? [];
  const leading = data.leading_sectors ?? [];
  return (
    <>
      {/* owner, 19 Dec 2026: "roj update hona chahiye jis din update na ho uss din message aajaye ki apke developer se contact kare" */}
      {data.data_as_of < expectedDay() && (
        <div className="or-stale" role="alert">
          <b>Today&apos;s update has not come in.</b> The scanner still shows data to {day(data.data_as_of)} {data.data_as_of.slice(0, 4)}.
          Please contact your developer once.
        </div>
      )}
      <div className="card">
        <div className="dash-card-head">
          <h2 style={{ margin: 0 }}>One Red scanner</h2>
          <span className="muted small">Every NSE stock · daily, weekly and monthly candles to {day(data.data_as_of)} {data.data_as_of.slice(0, 4)} · updates every evening</span>
        </div>
        <p className="muted small" style={{ margin: "8px 0 0" }}>
          A big rally of {data.rules.min_greens} or more green candles in a row, then the first red candle. Buy above the red high, stop at the
          red low. Stocks trading at least ₹{data.rules.min_turnover_cr} crore a day. Filters are at the bottom of the page.
        </p>
        <LiveAlertsBar />
        <FormingToday onChart={(sym) => openChart(sym)} />
        <div className="or-tabs-row">
          <div className="aw-seg or-market or-tf" role="tablist" aria-label="Timeframe">
            {(["1d", "1w", "1M"] as const).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={tfPick === k} className={tfPick === k ? "active" : ""} onClick={() => setTfPick(k)}>
                {TF_LABEL[k]} <span className="or-market-n">{tfCount[k]}</span>
              </button>
            ))}
          </div>
        <div className="aw-seg or-market" role="tablist" aria-label="F&O or equity">
          {(["all", "fno", "equity"] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={market === k} className={market === k ? "active" : ""} onClick={() => setMarket(k)}>
              {k === "all" ? "All" : k === "fno" ? "F&O" : "Equity"} <span className="or-market-n">{marketCount[k]}</span>
            </button>
          ))}
        </div>
        </div>
      </div>

      <div key={`${tfPick}-${market}`} className="or-fade">
      {best && (
        <div className="card or-pick" onClick={(e) => { if (!(e.target as HTMLElement).closest("button")) chart(best); }} title="Open the chart">
          <div className="or-pick-head">
            <span className="or-pick-badge">Best pick · {TF_LABEL[tfPick]}</span>
            <span className="muted small">The strongest New red here: rally, sector, group and risk together.</span>
          </div>
          <div className="or-pick-body">
            <div className="or-stock or-pick-name">
              <span className="wk-logo"><StockLogo symbol={best.symbol} /></span>
              <div>
                <b>{best.symbol}</b>{best.a_group && <span className="or-tag-a">A</span>}
                {best.sector && <div className="muted small">{best.sector}</div>}
              </div>
            </div>
            <div className="or-pick-nums">
              <div><span className="muted small">Entry above</span><b>{price(best.entry)}</b></div>
              <div><span className="muted small">Stop</span><b>{price(best.stop)}</b></div>
              <div><span className="muted small">Red candle</span><b>{redLabel(best)}</b></div>
              <div><span className="muted small">Status</span><b>{STATUS[best.status].label}</b></div>
            </div>
            <button type="button" className="ors-link" onClick={() => onBacktest(best.symbol)}>Backtest</button>
          </div>
          <div className="or-pick-why">{bestReasons(best).map((x) => <span key={x}>{x}</span>)}</div>
        </div>
      )}

      {/* owner, 19 Dec 2026: "neuland jaise alag se dikhe kyoki abhi fresh hua hai or koi breakout nhi hua hai" */}
      <div className="card">
        <div className="dash-card-head">
          <h2 style={{ margin: 0 }}>Fresh {TF_LABEL[tfPick].toLowerCase()} One Red — no breakout yet{market === "all" ? "" : market === "fno" ? " · F&O" : " · Equity"} ({fresh.length})</h2>
          <span className="muted small">The red candle is in; price has not gone above its high yet. Buy only above the entry.</span>
        </div>
        {/* "fresh daily wale card me hi waiting ka ek alag kardo": new reds and waiting ones apart, in the same card */}
        <div className="or-sub-head">
          <span className="or-status or-status-new">New red</span>
          <span className="muted small">The red candle came on the last {tfPick === "1d" ? "session" : tfPick === "1w" ? "week" : "month"} ({freshNew.length})</span>
        </div>
        <SignalTable rows={freshNew} onBacktest={onBacktest} onChart={chart} empty="No new red with these filters." />
        <div className="or-sub-head">
          <span className="or-status or-status-waiting">Waiting</span>
          <span className="muted small">Red came earlier; no breakout and no second red yet ({freshWait.length})</span>
        </div>
        <SignalTable rows={freshWait} onBacktest={onBacktest} onChart={chart} empty="Nothing waiting with these filters." />
      </div>

      {/* the running rallies sit in the middle (owner, 19 Dec 2026: "rally wala ... bich me rakho"), in the action-list box style */}
      {tfPick === "1d" && <div className="card">
        <div className="act-top">
          <h2 style={{ margin: 0 }}>Rally running — waiting for the red</h2>
          <span className="muted small">These move to One Red the day a red candle comes.</span>
        </div>
        <div className="act-box act-watch">
          <div className="act-head"><span className="act-name">Rallies to watch{market === "all" ? "" : market === "fno" ? " · F&O" : " · Equity"}</span><span className="act-count">{watch.length}</span></div>
          <p className="act-note">Daily green candles in a row up to the last session, biggest rally first.</p>
          {watch.length === 0 ? <p className="act-empty">No rally with these filters.</p> : (
            <ul className="act-items or-watch-items">
              {watch.map((r) => (
                <li key={r.symbol} onClick={() => chart(r)} title="Open the chart">
                  <span className="act-main logo-line"><span className="wk-logo"><StockLogo symbol={r.symbol} /></span>{r.symbol}{r.a_group && <span className="or-tag-a">A</span>}</span>
                  <span className="act-sub">{r.greens} greens from {day(r.rally_from)} · RSI {r.rsi == null ? "—" : r.rsi.toFixed(0)}{r.sector ? ` · ${r.sector}` : ""}</span>
                  <span className="act-val" style={{ color: "var(--success)" }}>+{r.rally_pct}%</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>}

      <div className="card">
        <div className="dash-card-head">
          <h2 style={{ margin: 0 }}>{TF_LABEL[tfPick]} breakout{market === "all" ? "" : market === "fno" ? " · F&O" : " · Equity"} ({broke.length})</h2>
          <span className="muted small">Price went above the red high on the last candle (today, this week or this month).</span>
        </div>
        <SignalTable rows={broke} onBacktest={onBacktest} onChart={chart} empty="No breakout with these filters." />
        <p className="tb-config-hint" style={{ marginBottom: 0 }}>
          A fresh setup stays until price goes above the red high (it then shows under Breakout for that candle) or a second red candle closes first.
          Weekly needs a rally of at least {data.rules.higher?.["1w"].min_move_pct ?? 12}%, monthly {data.rules.higher?.["1M"].min_move_pct ?? 20}%; this month's candle is still forming. End-of-day data, not advice — no orders are placed.
        </p>
      </div>

      </div>

      {/* owner, 19 Dec 2026: "isko proper align karke sabse niche" - the filters, one aligned row each, at the bottom */}
      <div className="card">
        <div className="dash-card-head"><h2 style={{ margin: 0 }}>Filters</h2></div>
        <div className="or-filter-grid">
            <span className="ors-row-label">Sectors</span>
            <span className="aw-seg" role="radiogroup" aria-label="Sectors">
              {([["both", "Strong + Leading"], ["strong", "Strong"], ["leading", "Leading"], ["any", "Any sector"]] as const).map(([v]) => v).map((v) => (
                <button key={String(v)} type="button" role="radio" aria-checked={sectors === v} className={sectors === v ? "active" : ""} onClick={() => setSectors(v)}>{SECTOR_LABEL[v]}</button>
              ))}
            </span>
            <span className="ors-row-label">Rally at least</span>
            <span className="aw-seg" role="radiogroup" aria-label="Rally at least">
              {[6, 10, 15, 20].map((v) => (
                <button key={String(v)} type="button" role="radio" aria-checked={minRally === v} className={minRally === v ? "active" : ""} onClick={() => setMinRally(v)}>{v}%</button>
              ))}
            </span>
            <span className="ors-row-label">Green candles</span>
            <span className="aw-seg" role="radiogroup" aria-label="Green candles in the rally">
              {[3, 4, 5, 6].map((v) => (
                <button key={String(v)} type="button" role="radio" aria-checked={minGreens === v} className={minGreens === v ? "active" : ""} onClick={() => setMinGreens(v)}>{v}+</button>
              ))}
            </span>
            <span className="ors-row-label">Group</span>
            <span>
              <button type="button" className={`ors-chip${aGroup ? " on" : ""}`} aria-pressed={aGroup} onClick={() => setAGroup(!aGroup)}>
                <span className="ors-check" aria-hidden="true">{aGroup ? "✓" : ""}</span>A Group only
              </button>
            </span>
        </div>
        {sectors !== "any" && (
          <p className="muted small" style={{ margin: "14px 0 0" }}>
            {sectors !== "leading" && <>Strong (daily, weekly and monthly RSI above 60): {strong.length ? strong.map((x) => x.label).join(", ") : "none today"}.</>}
            {sectors === "both" && " "}
            {sectors !== "strong" && <>Leading this week (Weekly Sectors): {leading.length ? leading.map((x) => x.label).join(", ") : "none"}.</>}
          </p>
        )}
      </div>
    </>
  );
}

/** Live entry alerts for the list (2026-12-21, owner: "Entry ka trigger ... live ... alret tayar karo"): the switch,
 * what the stream is doing, and the browser's desktop-notification permission. */
/** One Red candles forming today, live from Angel One (owner, 2026-12-21: "one red angel one se leliya karo update
 * kardiya karo market ke dauran hi jaise live stretegies horahi hai"): stocks whose rally was running at the last
 * close and whose candle is red right now. Final only after the close; the evening NSE file then confirms them. */
function FormingToday({ onChart }: { onChart: (symbol: string) => void }) {
  const live = useOneRedLive();
  if (!live.enabled || (!live.forming.length && live.status !== "live")) return null;
  return (
    <section className="card or-forming">
      <div className="or-forming-head">
        <b>{live.formingFinal ? "Today's One Red (Angel One, closed)" : "One Red forming today · live"}</b>
        <span className="muted small">
          {live.formingFinal ? "Red candles of today after a running rally — the evening NSE list confirms them"
            : "Rally stocks of strong and leading sectors trading red right now — final at 3:30"}
        </span>
      </div>
      {!live.forming.length ? <div className="muted small">No rally stock is red right now.</div> : (
        <div className="table-scroll">
          <table className="data-table">
            <thead><tr><th>Stock</th><th className="num-cell">Greens</th><th className="num-cell">Rally</th><th className="num-cell">Live</th>
              <th className="num-cell">Entry above</th><th className="num-cell">Stop</th><th className="num-cell">Risk</th><th>Sector</th></tr></thead>
            <tbody>
              {live.forming.map((r) => (
                <tr key={r.symbol}>
                  <td><button type="button" className="ors-link" onClick={() => onChart(r.symbol)}>{r.symbol}</button></td>
                  <td className="num-cell">{r.greens ?? "—"}</td>
                  <td className="num-cell">{r.rally_pct != null ? `${r.rally_pct}%` : "—"}</td>
                  <td className="num-cell">{price(r.ltp)}</td>
                  <td className="num-cell">{price(r.entry)}</td>
                  <td className="num-cell">{price(r.stop)}</td>
                  <td className="num-cell">{r.risk_pct}%</td>
                  <td className="muted small">{r.sector ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function LiveAlertsBar() {
  const live = useOneRedLive();
  const [perm, setPerm] = useState(() => (typeof Notification === "undefined" ? "unsupported" : Notification.permission));
  const text = !live.enabled ? "Off — no popups"
    : live.status === "live" ? `Watching ${live.setups} setups of strong and leading sectors — a popup comes the moment a price crosses its entry`
    : live.status === "closed" ? "Market closed — alerts start at 9:15 on the next trading day"
    : live.status === "error" ? "The One Red list could not be loaded for live alerts"
    : null; // still connecting: the connection itself shows in the navbar only (owner, 2026-12-21)
  return (
    <div className="or-live-bar">
      <button type="button" className={`ors-chip${live.enabled ? " on" : ""}`} aria-pressed={live.enabled} onClick={() => live.setEnabled(!live.enabled)}>
        <span className="ors-check" aria-hidden="true">{live.enabled ? "✓" : ""}</span>Live entry alerts
      </button>
      {text && <span className={`or-live-state or-live-${live.enabled ? live.status : "off"}`}><span className="or-live-dot" aria-hidden="true" />{text}</span>}
      {live.enabled && perm === "default" && (
        <button type="button" className="ors-link" onClick={() => void Notification.requestPermission().then(setPerm)}>Allow desktop notifications</button>
      )}
    </div>
  );
}

function SignalTable({ rows, onBacktest, onChart, empty }: { rows: Signal[]; onBacktest: (symbol: string) => void; onChart: (r: Signal) => void; empty: string }) {
  const live = useOneRedLive();
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Stock</th><th>Status</th><th>Red candle</th><th className="num-cell">Greens</th><th className="num-cell">Rally</th>
            <th className="num-cell">Entry above</th><th className="num-cell">Stop</th><th className="num-cell">Risk</th>
            <th className="num-cell">RSI</th><th className="num-cell">₹ cr / day</th><th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.symbol}-${r.tf ?? "1d"}`} className="wk-click" title="Open the chart" onClick={(e) => { if (!(e.target as HTMLElement).closest("button")) onChart(r); }}>
              <td>
                <div className="or-stock">
                  <span className="wk-logo"><StockLogo symbol={r.symbol} /></span>
                  <div>
                    <b>{r.symbol}</b>{r.a_group && <span className="or-tag-a" title="A Group">A</span>}
                                        {r.sector && <div className="muted small">{r.sector}</div>}
                  </div>
                </div>
              </td>
              <td><span className={`or-status or-status-${r.status}`} title={STATUS[r.status].hint}>{STATUS[r.status].label}</span>
                {r.status === "waiting" && <div className="muted small">{r.sessions_ago} {UNIT[r.tf ?? "1d"]}{r.sessions_ago > 1 ? "s" : ""} ago</div>}
                {live.triggers[`${r.symbol}:${r.tf ?? "1d"}`] && r.status !== "triggered" && (
                  <div><span className="or-live-hit" title="Price reached the entry today (live)">Triggered {live.triggers[`${r.symbol}:${r.tf ?? "1d"}`].at.slice(0, 5)}</span></div>
                )}</td>
              <td>{redLabel(r)}<div className="muted small">H {price(r.red[1])} · L {price(r.red[2])}</div></td>
              <td className="num-cell">{r.greens}</td>
              <td className="num-cell">+{r.rally_pct}%<div className="muted small">from {day(r.rally_from)}</div></td>
              <td className="num-cell"><b>{price(r.entry)}</b>
                {r.status !== "triggered" && live.quotes[r.symbol] != null && (
                  <div className={`small ${live.quotes[r.symbol] >= r.entry ? "or-live-up" : "muted"}`} title="Live price">
                    Live {price(live.quotes[r.symbol])}{live.quotes[r.symbol] < r.entry ? ` · ${((r.entry / live.quotes[r.symbol] - 1) * 100).toFixed(1)}% away` : ""}
                  </div>
                )}</td>
              <td className="num-cell">{price(r.stop)}</td>
              <td className="num-cell">{r.risk_pct.toFixed(1)}%</td>
              <td className="num-cell">{r.rsi_at_red == null ? "—" : r.rsi_at_red.toFixed(0)}</td>
              <td className="num-cell">{r.turnover_cr.toLocaleString("en-IN")}</td>
              <td><button type="button" className="ors-link" onClick={() => onBacktest(r.symbol)}>Backtest</button></td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={11} className="muted">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
