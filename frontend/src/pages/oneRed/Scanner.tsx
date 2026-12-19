import { useMemo, useState } from "react";
import { useEodResult } from "../../hooks/useEodResult";

/**
 * One Red scanner (owner, 19 Dec 2026: "scanner me one red lao jaise ki bhot acha badi rally chal rahi ho or fir one
 * red aaye ... jaise abhi sunpharma ... pollymed ... wockpharma", then "strong sector", "isko dalo abb"). Every NSE stock
 * from the evening NSE bhavcopy (eod/one_red.json, built by the cloud EOD job) - nothing runs on the server.
 */

type Base = {
  symbol: string; close: number; change_pct: number; rsi: number | null; above_sma20: boolean; rise_20d_pct: number;
  turnover_cr: number; greens: number; rally_from: string; rally_pct: number; a_group: boolean; strong_sector: boolean;
  sector: string | null; fno?: boolean;
};
type Signal = Base & {
  status: "new" | "waiting" | "triggered"; red_date: string; sessions_ago: number; red: [number, number, number, number];
  entry: number; stop: number; risk_pct: number; rsi_at_red: number | null; triggered_on: string | null;
};
type Watch = Base & { day_high: number; day_low: number };
type Payload = {
  rules: { min_greens: number; min_move_pct: number; min_turnover_cr: number; min_price: number; lookback_sessions: number };
  strong_sectors?: { key: string; label: string; rsi: { d: number | null; w: number | null; m: number | null } }[];
  signals: Signal[]; watch: Watch[];
};

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (s: string) => `${Number(s.slice(8, 10))} ${MON[Number(s.slice(5, 7)) - 1]}`;
const price = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const STATUS: Record<Signal["status"], { label: string; hint: string }> = {
  new: { label: "New red", hint: "The red candle came on the last session" },
  waiting: { label: "Waiting", hint: "Red came earlier; price has not gone above its high yet, and no second red closed" },
  triggered: { label: "Entry today", hint: "Price went above the red high on the last session" },
};

export function OneRedScanner({ onBacktest }: { onBacktest: (symbol: string) => void }) {
  const data = useEodResult<Payload>("one_red");
  const [strongOnly, setStrongOnly] = useState(true);
  const [aGroup, setAGroup] = useState(false);
  const [minRally, setMinRally] = useState(6);
  const [minGreens, setMinGreens] = useState(3);
  const [status, setStatus] = useState<"all" | Signal["status"]>("all");
  // owner, 19 Dec 2026: "f&o alag dikhenge or equity alag alag dikhe tab me"
  const [market, setMarket] = useState<"fno" | "equity">("fno");

  const inMarket = (r: Base) => (market === "fno") === !!r.fno;
  const pass = (r: Base) => (!strongOnly || r.strong_sector) && (!aGroup || r.a_group) && r.rally_pct >= minRally && r.greens >= minGreens;
  const keep = (r: Base) => inMarket(r) && pass(r);
  const marketCount = useMemo(() => {
    const c = { fno: 0, equity: 0 };
    for (const r of [...(data?.signals ?? []), ...(data?.watch ?? [])]) if (pass(r)) c[r.fno ? "fno" : "equity"]++;
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, strongOnly, aGroup, minRally, minGreens, market]);
  const signals = useMemo(() => (data?.signals ?? []).filter((r) => keep(r) && (status === "all" || r.status === status)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, strongOnly, aGroup, minRally, minGreens, status, market]);
  const watch = useMemo(() => (data?.watch ?? []).filter(keep),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, strongOnly, aGroup, minRally, minGreens, market]);
  const counts = useMemo(() => {
    const c = { all: 0, new: 0, waiting: 0, triggered: 0 };
    for (const r of data?.signals ?? []) if (keep(r)) { c.all++; c[r.status]++; }
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, strongOnly, aGroup, minRally, minGreens, market]);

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
  return (
    <>
      <div className="card">
        <div className="dash-card-head">
          <h2 style={{ margin: 0 }}>One Red scanner</h2>
          <span className="muted small">Every NSE stock · daily candles to {day(data.data_as_of)} {data.data_as_of.slice(0, 4)} · updates every evening</span>
        </div>
        <p className="muted small" style={{ margin: "8px 0 0" }}>
          A rally of {data.rules.min_greens} or more green candles in a row (at least {data.rules.min_move_pct}% from its low to its high), then the
          first red candle. Buy above the red high, stop at the red low. Stocks trading at least ₹{data.rules.min_turnover_cr} crore a day.
        </p>
        <div className="aw-seg or-market" role="tablist" aria-label="F&O or equity">
          <button type="button" role="tab" aria-selected={market === "fno"} className={market === "fno" ? "active" : ""} onClick={() => setMarket("fno")}>
            F&amp;O stocks <span className="or-market-n">{marketCount.fno}</span>
          </button>
          <button type="button" role="tab" aria-selected={market === "equity"} className={market === "equity" ? "active" : ""} onClick={() => setMarket("equity")}>
            Equity (cash only) <span className="or-market-n">{marketCount.equity}</span>
          </button>
        </div>
        <div className="ors-filters ors-filters-run">
          <span className="ors-filters-label">Show</span>
          <button type="button" className={`ors-chip${strongOnly ? " on" : ""}`} aria-pressed={strongOnly} onClick={() => setStrongOnly(!strongOnly)}>
            <span className="ors-check" aria-hidden="true">{strongOnly ? "✓" : ""}</span>Strong sectors only
          </button>
          <button type="button" className={`ors-chip${aGroup ? " on" : ""}`} aria-pressed={aGroup} onClick={() => setAGroup(!aGroup)}>
            <span className="ors-check" aria-hidden="true">{aGroup ? "✓" : ""}</span>A Group only
          </button>
          <span className="ors-inline">Rally at least
            <span className="aw-seg or-greens" role="radiogroup" aria-label="Rally at least">
              {[6, 10, 15, 20].map((v) => (
                <button key={v} type="button" role="radio" aria-checked={minRally === v} className={minRally === v ? "active" : ""} onClick={() => setMinRally(v)}>{v}%</button>
              ))}
            </span>
          </span>
          <span className="ors-inline">Greens
            <span className="aw-seg or-greens" role="radiogroup" aria-label="Green candles in the rally">
              {[3, 4, 5, 6].map((v) => (
                <button key={v} type="button" role="radio" aria-checked={minGreens === v} className={minGreens === v ? "active" : ""} onClick={() => setMinGreens(v)}>{v}+</button>
              ))}
            </span>
          </span>
        </div>
        {strongOnly && (
          <p className="muted small" style={{ margin: "10px 0 0" }}>
            {strong.length
              ? <>Strong sectors today (daily, weekly and monthly RSI above 60): {strong.map((x) => x.label).join(", ")}.</>
              : "No sector is strong today."}
          </p>
        )}
      </div>

      <div className="card">
        <div className="dash-card-head">
          <h2 style={{ margin: 0 }}>One Red · {market === "fno" ? "F&O" : "Equity"} ({counts.all})</h2>
          <div className="aw-seg" role="tablist" aria-label="Status" style={{ marginBottom: 0 }}>
            {(["all", "new", "waiting", "triggered"] as const).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={status === k} className={status === k ? "active" : ""} onClick={() => setStatus(k)}
                title={k === "all" ? undefined : STATUS[k].hint}>
                {k === "all" ? "All" : STATUS[k].label} {counts[k]}
              </button>
            ))}
          </div>
        </div>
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
              {signals.map((r) => (
                <tr key={r.symbol}>
                  <td>
                    <b>{r.symbol}</b>{r.a_group && <span className="or-tag-a" title="A Group">A</span>}
                    {r.sector && <div className="muted small">{r.sector}</div>}
                  </td>
                  <td><span className={`or-status or-status-${r.status}`} title={STATUS[r.status].hint}>{STATUS[r.status].label}</span>
                    {r.status === "waiting" && <div className="muted small">{r.sessions_ago} session{r.sessions_ago > 1 ? "s" : ""} ago</div>}</td>
                  <td>{day(r.red_date)}<div className="muted small">H {price(r.red[1])} · L {price(r.red[2])}</div></td>
                  <td className="num-cell">{r.greens}</td>
                  <td className="num-cell">+{r.rally_pct}%<div className="muted small">from {day(r.rally_from)}</div></td>
                  <td className="num-cell"><b>{price(r.entry)}</b></td>
                  <td className="num-cell">{price(r.stop)}</td>
                  <td className="num-cell">{r.risk_pct.toFixed(1)}%</td>
                  <td className="num-cell">{r.rsi_at_red == null ? "—" : r.rsi_at_red.toFixed(0)}</td>
                  <td className="num-cell">{r.turnover_cr.toLocaleString("en-IN")}</td>
                  <td><button type="button" className="ors-link" onClick={() => onBacktest(r.symbol)}>Backtest</button></td>
                </tr>
              ))}
              {signals.length === 0 && <tr><td colSpan={11} className="muted">No One Red with these filters.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="tb-config-hint" style={{ marginBottom: 0 }}>
          A setup stays here until price goes above the red high (shown as &quot;Entry today&quot; on that day) or a second red candle closes first. End-of-day data, not advice — no orders are placed.
        </p>
      </div>

      {/* the watch list at the bottom, in the action-list box style */}
      <div className="card">
        <div className="act-top">
          <h2 style={{ margin: 0 }}>Rally running — waiting for the red</h2>
          <span className="muted small">These move to One Red the day a red candle comes.</span>
        </div>
        <div className="act-box act-watch">
          <div className="act-head"><span className="act-name">Rallies to watch · {market === "fno" ? "F&O" : "Equity"}</span><span className="act-count">{watch.length}</span></div>
          <p className="act-note">Green candles in a row up to the last session, biggest rally first.</p>
          {watch.length === 0 ? <p className="act-empty">No rally with these filters.</p> : (
            <ul className="act-items or-watch-items">
              {watch.map((r) => (
                <li key={r.symbol} onClick={() => onBacktest(r.symbol)} title="Backtest One Red on this stock">
                  <span className="act-main">{r.symbol}{r.a_group && <span className="or-tag-a">A</span>}</span>
                  <span className="act-sub">{r.greens} greens from {day(r.rally_from)} · RSI {r.rsi == null ? "—" : r.rsi.toFixed(0)}{r.sector ? ` · ${r.sector}` : ""}</span>
                  <span className="act-val" style={{ color: "var(--success)" }}>+{r.rally_pct}%</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </>
  );
}
