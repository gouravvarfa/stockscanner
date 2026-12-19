import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { EquitySearchBox } from "../topBottom/EquitySearchBox";
import { OneRedChart } from "./OneRedChart";
import { oneRedStockApi, stockTradesCsv, type StockResult, type StockTf, type StockTrade } from "../../services/oneRedApi";

/**
 * One Red backtest on one stock (owner, 19 Dec 2026: "mujhe backtesting banana hai iska ... stock ko search karke ...
 * top bottom hai gfs hai like that"). Pick a stock, a timeframe, dates and any filters; real Angel One candles; Rs 1
 * crore at 1% risk. Historical only — nothing here places an order.
 */

const TFS: { id: StockTf; label: string }[] = [{ id: "15m", label: "15 minute" }, { id: "1h", label: "1 hour" }, { id: "1d", label: "Daily" }];
const MIN_STOP: Record<StockTf, number> = { "15m": 0.4, "1h": 0.6, "1d": 2 };
const CHARGE_NAME: Record<string, string> = { stt: "STT", exchange: "Exchange", gst: "GST", stamp: "Stamp duty", brokerage: "Brokerage", sebi: "SEBI", dp: "DP (depository)" };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return iso(d); };
/** The full history the backend allows: 3 years of 15-minute candles, 15 years of daily. */
const fullFrom = (tf: StockTf) => { const d = new Date(); d.setFullYear(d.getFullYear() - (tf === "1d" ? 15 : 3)); d.setDate(d.getDate() + 1); return iso(d); };
const rs = (v: number | null | undefined) => (v == null ? "—" : `${v < 0 ? "-" : ""}₹${Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`);
const pnl = (v: number | null | undefined) => (v == null || v === 0 ? undefined : v > 0 ? "var(--success)" : "var(--danger)");
const pct = (v: number | null | undefined) => (v == null ? "—" : `${v.toFixed(1)}%`);
const when = (s: string | null, tf: StockTf) => {
  if (!s) return "—";
  const day = `${Number(s.slice(8, 10))} ${MON[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
  return tf === "1d" ? day : `${day} ${s.slice(11, 16)}`;
};
const REASON: Record<string, string> = { STOP: "Stop", TRAIL: "Trailed stop", "15:15 EXIT": "15:15 square-off", OPEN_AT_END: "Open at end" };

/** The "Backtest a stock" tab of the One Red page (owner: "one red alag hi karo ek side bar me"). */
export function OneRedStockBacktest() {
  const [params, setParams] = useSearchParams();
  const symbol = params.get("symbol") ?? "";
  const tf = (params.get("tf") as StockTf) || "15m";
  const fromDate = params.get("from") ?? fullFrom(tf);
  const toDate = params.get("to") ?? yesterday();
  // a new timeframe goes back to its full history (owner: "jaise hi stocks search kiya uska poora history")
  const setParam = (k: string, v: string) => setParams((p) => { const n = new URLSearchParams(p); n.set(k, v); if (k === "tf") n.delete("from"); return n; }, { replace: true });

  const [rsi, setRsi] = useState(false);
  const [sma, setSma] = useState(false);
  const [minStopOn, setMinStopOn] = useState(false);
  const [minStop, setMinStop] = useState(MIN_STOP[tf]);
  const [max3, setMax3] = useState(false);
  const [zones, setZones] = useState(false);
  const [slip, setSlip] = useState(0.05);

  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<StockResult | null>(null);
  const [show, setShow] = useState<"all" | "win" | "loss">("all");
  const [focus, setFocus] = useState<StockTrade | null>(null);
  const chartBox = useRef<HTMLDivElement>(null);
  useEffect(() => { setFocus(null); }, [result]);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => { setMinStop(MIN_STOP[tf]); }, [tf]);

  const invalidRange = fromDate > toDate;
  const busy = progress !== null;

  // Runs by itself as soon as a stock is picked, and again when the timeframe, dates or filters change (like Top
  // Bottom). The backend keeps the last candles, so a filter change re-tests in a moment. One run at a time: a change
  // during a run is queued and run right after.
  const running = useRef(false);
  const queued = useRef(false);
  const latest = useRef<() => void>(() => {});
  useEffect(() => {
    if (!symbol.trim() || fromDate > toDate) return;
    const t = setTimeout(() => latest.current(), 350);
    return () => clearTimeout(t);
  }, [symbol, tf, fromDate, toDate, rsi, sma, minStopOn, minStop, max3, zones, slip]);

  async function run() {
    if (running.current) { queued.current = true; return; }
    running.current = true;
    setError(null); setProgress(`Loading ${symbol} history…`);
    try {
      const job = await oneRedStockApi.start(symbol, tf, fromDate, toDate, {
        rsi, above_sma20: sma, min_stop_pct: minStopOn ? minStop : 0, max_per_day: max3 ? 3 : null, time_zones: zones && tf !== "1d",
        capital: 1e7, risk_pct: 1, slippage_pct: slip,
      });
      for (;;) {
        await new Promise((r) => setTimeout(r, 1500));
        if (!alive.current) return;
        const j = await oneRedStockApi.job(job.id);
        if (j.state === "error") throw new Error(j.error ?? "The backtest failed");
        if (j.state === "done") { setResult(await oneRedStockApi.result(job.id)); break; }
        setProgress(j.phase === "testing" ? "Testing…" : `Loading ${symbol} history… ${j.done} of ${j.total || "…"}`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      running.current = false;
      if (alive.current) setProgress(null);
      if (queued.current && alive.current) { queued.current = false; latest.current(); }
    }
  }
  latest.current = () => { void run(); };

  function downloadCsv() {
    if (!result) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([stockTradesCsv(result)], { type: "text/csv" }));
    a.download = `one-red_${result.symbol}_${result.timeframe}_${result.from}_${result.to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const s = result?.summary;
  const trades = useMemo(() => {
    const t = result?.trades ?? [];
    return show === "win" ? t.filter((x) => x.net > 0) : show === "loss" ? t.filter((x) => x.net <= 0) : t;
  }, [result, show]);
  const chips: [string, boolean, (v: boolean) => void, boolean][] = [
    ["(a) RSI(14) 58-65 at the red candle", rsi, setRsi, true],
    ["(b) Red candle above the 20 SMA", sma, setSma, true],
    ["(c) Minimum stop size", minStopOn, setMinStopOn, true],
    ["(d) Max 3 trades a day", max3, setMax3, true],
    ["(e) Entries 09:30-11:30 and 13:30-15:15", zones, setZones, tf !== "1d"],
  ];

  return (
    <>
      <details className="rules-details or-rules">
        <summary>How this backtest works</summary>
        <ul>
          <li><b>Setup</b> - one or more green candles, then one red candle. Its high and low are kept.</li>
          <li><b>Entry</b> - buy when price goes above the red high: at the high + 5 paise, or at the open if a candle opens above it.</li>
          <li><b>Cancel</b> - if a second red candle closes before the entry, the setup is dropped; a fresh green run is needed.</li>
          <li><b>Stop</b> - the red candle&apos;s low. R = entry minus stop.</li>
          <li><b>Trail</b> - at entry + 1.5R the stop moves up to 1.5R, then to 2R, 3R, 4R and on. No fixed target; the trade ends only when the stop is hit. Inside a candle the stop is taken before the high (worst case).</li>
          <li><b>15 minute and 1 hour</b> - no new setup or entry after 15:00; an open trade is closed at 15:15. Daily trades carry over days.</li>
          <li><b>Size</b> - quantity = ₹1,00,000 ÷ (entry − stop), but never more than ₹1 crore of shares.</li>
          <li><b>Costs</b> - brokerage, STT, exchange, SEBI, stamp duty and GST (intraday rates for 15 minute and 1 hour, delivery for daily), plus slippage on both sides.</li>
        </ul>
      </details>

      <div className="card">
        <div className="run-row">
          <div className="tb-config-grid">
            <EquitySearchBox selected={symbol} onSelect={(v) => setParam("symbol", v)} />
            <div className="tb-field">
              <label>
                Timeframe
                <select value={tf} onChange={(e) => setParam("tf", e.target.value)} disabled={busy}>
                  {TFS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
              </label>
            </div>
            <div className="tb-field">
              <label>From Date<input type="date" value={fromDate} onChange={(e) => setParam("from", e.target.value)} /></label>
            </div>
            <div className="tb-field">
              <label>To Date<input type="date" value={toDate} max={yesterday()} onChange={(e) => setParam("to", e.target.value)} /></label>
            </div>
          </div>
          <div className="tb-actions">
            <button type="button" className="tb-btn tb-btn-primary" onClick={run} disabled={busy || !symbol.trim() || invalidRange}>
              {busy && <span className="tb-spinner" aria-hidden="true" />}
              {busy ? "Running…" : result ? "Run again" : "Run Backtest"}
            </button>
            {result && <button type="button" className="tb-btn tb-btn-secondary" onClick={downloadCsv}>Export trades (CSV)</button>}
            {invalidRange && <span className="tb-config-hint">From Date must not be after To Date.</span>}
          </div>
        </div>
        <div className="ors-filters ors-filters-run">
          <span className="ors-filters-label">Filters</span>
          {chips.filter(([, , , show]) => show).map(([label, on, set]) => (
            <button key={label} type="button" className={`ors-chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => set(!on)} disabled={busy}>
              <span className="ors-check" aria-hidden="true">{on ? "✓" : ""}</span>{label}
            </button>
          ))}
          {minStopOn && (
            <label className="ors-inline">at least
              <input type="number" min={0.05} max={20} step={0.05} value={minStop} onChange={(e) => setMinStop(Number(e.target.value))} disabled={busy} />% of price
            </label>
          )}
          <label className="ors-inline ors-slip">Slippage
            <input type="number" min={0} max={2} step={0.01} value={slip} onChange={(e) => setSlip(Number(e.target.value))} disabled={busy} />% each side
          </label>
        </div>
        {progress && <p className="or-progress"><span className="tb-spinner" aria-hidden="true" /> {progress}</p>}
      </div>

      {error && !busy && (
        <div className="card state-block">
          <div className="state-title">Backtest could not run</div>
          <div className="state-subtitle">{error}</div>
        </div>
      )}

      {!result && !busy && !error && (
        <div className="card state-block">
          <div className="state-title">Search a stock</div>
          <div className="state-subtitle">The backtest runs on its own over the stock&apos;s full history: 3 years of 15 minute and 1 hour candles, 15 years of daily.</div>
        </div>
      )}

      {result && s && (
        <div className={busy ? "or-stale" : undefined}>
          <div className="card">
            <h2 style={{ marginTop: 0 }}>
              {result.symbol} · {TFS.find((t) => t.id === result.timeframe)?.label} · {when(result.from, "1d")} – {when(result.to, "1d")}
            </h2>
            <div className="tb-summary-grid">
              <Tile label="Total Trades" value={`${s.trades}`} sub={`${s.trail_exits} reached the 1.5R trail`} />
              <Tile label="Net P&L" value={rs(s.net)} color={pnl(s.net)} sub="after charges and slippage" />
              <Tile label="Win Rate" value={pct(s.win_rate)} />
              <Tile label="Average R" value={s.avg_r == null ? "—" : s.avg_r.toFixed(2)} sub="before costs" />
              <Tile label="Gross" value={rs(s.gross)} color={pnl(s.gross)} sub="price move only" />
              <Tile label="Charges" value={rs(s.charges)} />
              <Tile label="Slippage" value={rs(s.slippage)} />
              <Tile label="Max Drawdown" value={rs(s.max_drawdown)} />
              <Tile label="Months in Profit" value={`${s.months_positive} of ${s.months}`} />
            </div>
            {s.trades > 0 && s.trades < 30 && (
              <p className="tb-config-hint" style={{ marginBottom: 0 }}>Only {s.trades} trades — too few to judge the strategy from these numbers alone.</p>
            )}
          </div>

          <div className="card" ref={chartBox}>
            <div className="dash-card-head">
              <h2 style={{ margin: 0 }}>Chart</h2>
              {focus && <button type="button" className="tb-btn tb-btn-secondary" onClick={() => setFocus(null)}>Show latest</button>}
            </div>
            <OneRedChart result={result} focus={focus} />
          </div>

          <div className="ors-grid ors-grid-cards">
            <div className="card">
              <h2 style={{ marginTop: 0 }}>First half vs second half</h2>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Period</th><th className="num-cell">Trades</th><th className="num-cell">Win %</th><th className="num-cell">Avg R</th><th className="num-cell">Net</th></tr></thead>
                  <tbody>
                    {result.halves.map((h) => (
                      <tr key={h.half}>
                        <td>{h.half === "First half" ? `First half (to ${when(result.split_date, "1d")})` : "Second half"}</td>
                        <td className="num-cell">{h.trades}</td><td className="num-cell">{pct(h.win_rate)}</td>
                        <td className="num-cell">{h.avg_r == null ? "—" : h.avg_r.toFixed(2)}</td>
                        <td className="num-cell" style={{ color: pnl(h.net) }}>{rs(h.net)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="card">
              <h2 style={{ marginTop: 0 }}>Where the costs went</h2>
              <div className="table-wrap">
                <table>
                  <tbody>
                    {Object.entries(s.charges_by_type).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                      <tr key={k}><td>{CHARGE_NAME[k] ?? k}</td><td className="num-cell">{rs(v)}</td></tr>
                    ))}
                    <tr><td>Slippage</td><td className="num-cell">{rs(s.slippage)}</td></tr>
                    <tr className="ors-total"><td>Total costs</td><td className="num-cell">{rs(s.charges + s.slippage)}</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="card">
            <h2 style={{ marginTop: 0 }}>Year-wise (by entry year)</h2>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Year</th><th className="num-cell">Trades</th><th className="num-cell">Win %</th><th className="num-cell">Avg R</th><th className="num-cell">Net P&amp;L</th><th className="num-cell">Max drawdown</th></tr></thead>
                <tbody>
                  {result.years.map((y) => (
                    <tr key={y.year}>
                      <td>{y.year}</td><td className="num-cell">{y.trades}</td><td className="num-cell">{pct(y.win_rate)}</td>
                      <td className="num-cell">{y.avg_r == null ? "—" : y.avg_r.toFixed(2)}</td>
                      <td className="num-cell" style={{ color: pnl(y.net) }}>{rs(y.net)}</td><td className="num-cell">{rs(y.max_drawdown)}</td>
                    </tr>
                  ))}
                  {result.years.length === 0 && <tr><td colSpan={6} className="muted">No trades in this range.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="dash-card-head">
              <h2 style={{ margin: 0 }}>Trades ({trades.length})</h2>
              <div className="aw-seg" role="tablist" aria-label="Trades" style={{ marginBottom: 0 }}>
                {(["all", "win", "loss"] as const).map((k) => (
                  <button key={k} type="button" role="tab" aria-selected={show === k} className={show === k ? "active" : ""} onClick={() => setShow(k)}>
                    {k === "all" ? "All" : k === "win" ? "Winners" : "Losers"}
                  </button>
                ))}
              </div>
            </div>
            <div className="table-wrap or-trades">
              <table>
                <thead>
                  <tr>
                    <th>Entry</th><th className="num-cell">Entry price</th><th className="num-cell">Stop</th><th>Exit</th><th className="num-cell">Exit price</th>
                    <th>Reason</th><th className="num-cell">R</th><th className="num-cell">Qty</th><th className="num-cell">Costs</th><th className="num-cell">Net</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.slice(0, 1500).map((t) => (
                    <tr key={t.entry_time + t.setup_time} className={`or-row-click${focus === t ? " or-row-now" : ""}`} title="Show on the chart"
                      onClick={() => { setFocus(focus === t ? null : t); chartBox.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>
                      <td>{when(t.entry_time, result.timeframe)}</td>
                      <td className="num-cell">{t.entry.toFixed(2)}</td>
                      <td className="num-cell">{t.stop0.toFixed(2)}</td>
                      <td>{when(t.exit_time, result.timeframe)}</td>
                      <td className="num-cell">{t.exit == null ? "—" : t.exit.toFixed(2)}</td>
                      <td>{REASON[t.reason] ?? t.reason}{t.levels > 0 ? ` (${t.levels === 1 ? "1.5" : t.levels}R)` : ""}</td>
                      <td className="num-cell" style={{ color: pnl(t.r) }}>{t.r.toFixed(2)}</td>
                      <td className="num-cell">{t.qty.toLocaleString("en-IN")}</td>
                      <td className="num-cell">{rs(t.slippage + Object.values(t.charges).reduce((a, b) => a + b, 0))}</td>
                      <td className="num-cell" style={{ color: pnl(t.net) }}>{rs(t.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {trades.length > 1500 && <p className="muted small">Showing the first 1,500 — the CSV has all {trades.length}.</p>}
            </div>
            <p className="tb-config-hint" style={{ marginBottom: 0 }}>
              Real Angel One candles ({result.bars.toLocaleString("en-IN")}), adjusted for splits and bonuses. Historical backtest only — no orders are placed.
            </p>
          </div>
        </div>
      )}
    </>
  );
}

function Tile({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <div className="tb-summary-tile">
      <div className="tb-summary-label">{label}</div>
      <div className="tb-summary-value" style={{ color }}>{value}</div>
      {sub && <div className="tb-config-hint" style={{ margin: 0 }}>{sub}</div>}
    </div>
  );
}
