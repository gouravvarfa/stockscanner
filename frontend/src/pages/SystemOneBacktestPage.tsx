import { Fragment, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { EquitySearchBox } from "./topBottom/EquitySearchBox";
import { SystemOneChart } from "./systemOne/SystemOneChart";
import { EquityCurve } from "./systemOne/EquityCurve";
import { DEFAULT_TIMEFRAME, SYSTEM_ONE_TIMEFRAMES, isIntraday, timeframeNoun } from "./systemOne/timeframes";
import {
  runSystemOneBacktest,
  systemOneExportUrl,
  type SystemOneBacktest,
} from "../services/systemOneBacktestApi";

function fmtMoney(v: number | null | undefined): string {
  return v === null || v === undefined || Number.isNaN(v)
    ? "—"
    : v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function fmtRupees(v: number | null | undefined): string {
  // "-₹9,965.50", not "₹-9,965.50"
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  return `${v < 0 ? "-" : ""}₹${fmtMoney(Math.abs(v))}`;
}
function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}
// Hourly candles keep their time of day; daily/weekly candles are just dates.
function fmtWhen(iso: string | null, intraday: boolean): string {
  if (!iso) return "—";
  if (!intraday) return fmtDate(iso);
  return new Date(iso).toLocaleString("en-IN", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  });
}
function pnlColor(v: number | null | undefined): string | undefined {
  if (v === null || v === undefined || v === 0) return undefined;
  return v > 0 ? "var(--success)" : "var(--danger)";
}

const TODAY = new Date().toISOString().slice(0, 10);

export function SystemOneBacktestPage() {
  // Inputs live in the URL so a refresh or a shared link keeps the same stock and dates.
  const [params, setParams] = useSearchParams();
  const symbol = params.get("symbol") ?? "ADANIGREEN";
  const timeframe = params.get("tf") ?? DEFAULT_TIMEFRAME;
  const fromDate = params.get("from") ?? "2020-01-01";
  const toDate = params.get("to") ?? TODAY;
  const pyramiding = params.get("pyr") === "1";
  function setParam(key: string, value: string) {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set(key, value);
        return next;
      },
      { replace: true },
    );
  }

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SystemOneBacktest | null>(null);
  const [focusedTrade, setFocusedTrade] = useState<number | null>(null);

  const invalidRange = fromDate > toDate;

  async function handleRun() {
    setError(null);
    setResult(null);
    setFocusedTrade(null);
    setLoading(true);
    try {
      setResult(
        await runSystemOneBacktest({
          symbol: symbol.trim().toUpperCase(),
          timeframe,
          from_date: `${fromDate}T00:00:00`,
          to_date: `${toDate}T23:59:59`,
          pyramiding,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Backtest failed.");
    } finally {
      setLoading(false);
    }
  }

  const s = result?.summary;
  const intraday = result ? isIntraday(result.timeframe) : false;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <Link to="/strategies" className="so-back-link">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M19 12H5" />
              <path d="m12 19-7-7 7-7" />
            </svg>
            Backtesting
          </Link>
          <h1>System One</h1>
          <p className="page-subtitle">
            Trend-following backtest on the timeframe you pick (default weekly). Buy when RSI(14) crosses above 60 and
            enter at the next candle&apos;s close. The 20 MA on the entry candle sizes the trade. After entry the stop is the
            previous candle&apos;s 20 MA: exit at the open if a candle opens below it, otherwise at the stop when the low
            touches it. One trade at a time. Risk is 1% of ₹10,00,000 (₹10,000) per trade. All P&amp;L is gross.
          </p>
          <p className="page-subtitle">
            <b>Pyramiding</b> (optional): while a trade is open, once the 20 MA has climbed up to the last buy price, buy
            again at that candle&apos;s close with 1% risk (quantity = ₹10,000 ÷ (close − 20 MA)). The next add waits for
            the MA to reach that new buy. Every part exits together at the same MA stop.
          </p>
        </div>
      </div>

      <div className="card">
        <div className="run-row">
        <div className="tb-config-grid">
          <EquitySearchBox selected={symbol} onSelect={(v) => setParam("symbol", v)} />
          <div className="tb-field">
            <label>
              From Date
              <input type="date" value={fromDate} onChange={(e) => setParam("from", e.target.value)} />
            </label>
          </div>
          <div className="tb-field">
            <label>
              To Date
              <input type="date" value={toDate} onChange={(e) => setParam("to", e.target.value)} />
            </label>
          </div>
          <div className="tb-field">
            <label>
              Timeframe
              <select value={timeframe} onChange={(e) => setParam("tf", e.target.value)}>
                {SYSTEM_ONE_TIMEFRAMES.map((tf) => (
                  <option key={tf.value} value={tf.value}>
                    {tf.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="tb-field">
            <label title="Buy again (1% risk) each time the 20 MA climbs to the last buy price; every part exits together">
              Pyramiding
              <select value={pyramiding ? "1" : "0"} onChange={(e) => setParam("pyr", e.target.value)}>
                <option value="0">Off</option>
                <option value="1">On</option>
              </select>
            </label>
          </div>
        </div>
        <div className="tb-actions">
          <button
            type="button"
            className="tb-btn tb-btn-primary"
            onClick={handleRun}
            disabled={loading || !symbol.trim() || invalidRange}
          >
            {loading && <span className="tb-spinner" aria-hidden="true" />}
            {loading ? "Running…" : "Run Backtest"}
          </button>
          {result && (
            <a href={systemOneExportUrl(result.backtest_id)}>
              <button type="button" className="tb-btn tb-btn-secondary">
                Download Excel
              </button>
            </a>
          )}
          {invalidRange && <span className="tb-config-hint">From Date must not be after To Date.</span>}
        </div>
        </div>
      </div>

      {loading && (
        <div className="card state-block">
          <div className="state-title">Running System One backtest…</div>
          <div className="state-subtitle">Fetching weekly candles and simulating trades</div>
        </div>
      )}

      {error && !loading && (
        <div className="card state-block">
          <div className="state-title">Backtest could not run</div>
          <div className="state-subtitle">{error}</div>
        </div>
      )}

      {!result && !loading && !error && (
        <div className="card state-block">
          <div className="state-title">Pick a stock and a date range</div>
          <div className="state-subtitle">Run the backtest to see the chart, trades and results here.</div>
        </div>
      )}

      {result && s && !loading && (
        <>
          {result.warnings.map((w) => (
            <div key={w} className="error-banner small">
              {w}
            </div>
          ))}

          <div className="card">
            <h2 style={{ marginTop: 0 }}>
              {result.symbol} · {result.timeframe} · {fmtDate(result.from_date)} – {fmtDate(result.to_date)}
              {result.pyramiding ? " · Pyramiding on" : ""}
            </h2>
            <div className="tb-summary-grid">
              <Tile label="Total Trades" value={`${s.total_trades}`} sub={`${s.closed_trades} closed · ${s.open_trades} open`} />
              <Tile label="Net Realised P&L" value={fmtRupees(s.net_realized_pnl)} color={pnlColor(s.net_realized_pnl)} />
              <Tile label="Win Rate" value={s.win_rate === null ? "—" : `${s.win_rate.toFixed(1)}%`} sub={`${s.winning_trades}W · ${s.losing_trades}L`} />
              <Tile label="Profit Factor" value={s.profit_factor === null ? "—" : s.profit_factor.toFixed(2)} />
              <Tile label="Average Win" value={fmtRupees(s.average_win)} color={pnlColor(s.average_win)} />
              <Tile label="Average Loss" value={fmtRupees(s.average_loss)} color={pnlColor(s.average_loss)} />
              <Tile label="Best Trade" value={fmtRupees(s.best_trade)} color={pnlColor(s.best_trade)} />
              <Tile label="Worst Trade" value={fmtRupees(s.worst_trade)} color={pnlColor(s.worst_trade)} />
              <Tile label="Max Drawdown" value={fmtRupees(s.max_drawdown)} sub="realised, peak to trough" />
              <Tile label="Longest Losing Streak" value={`${s.longest_losing_streak}`} />
              <Tile label="Unrealised P&L (open)" value={fmtRupees(s.unrealized_pnl)} color={pnlColor(s.unrealized_pnl)} sub="not in realised total" />
            </div>
            {s.closed_trades > 0 && s.closed_trades < 30 && (
              <p className="tb-config-hint" style={{ marginBottom: 0 }}>
                Only {s.closed_trades} closed trade{s.closed_trades === 1 ? "" : "s"} — too few to judge the strategy from
                these statistics alone.
              </p>
            )}
          </div>

          <div className="card">
            <h2 style={{ marginTop: 0 }}>Chart</h2>
            <SystemOneChart key={result.backtest_id} result={result} focusedTradeNumber={focusedTrade} />
          </div>

          <div className="card">
            <h2 style={{ marginTop: 0 }}>Equity Curve</h2>
            <EquityCurve points={result.equity_curve} />
          </div>

          <div className="card">
            <h2 style={{ marginTop: 0 }}>Year-wise (by exit year)</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Year</th>
                    <th className="num-cell">Trades</th>
                    <th className="num-cell">Wins</th>
                    <th className="num-cell">Losses</th>
                    <th className="num-cell">Gross Profit</th>
                    <th className="num-cell">Gross Loss</th>
                    <th className="num-cell">Net P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  {result.yearly.map((y) => (
                    <tr key={y.year}>
                      <td>{y.year}</td>
                      <td className="num-cell">{y.trades}</td>
                      <td className="num-cell">{y.wins}</td>
                      <td className="num-cell">{y.losses}</td>
                      <td className="num-cell" style={{ color: pnlColor(y.gross_profit) }}>{fmtMoney(y.gross_profit)}</td>
                      <td className="num-cell" style={{ color: pnlColor(y.gross_loss) }}>{fmtMoney(y.gross_loss)}</td>
                      <td className="num-cell" style={{ color: pnlColor(y.net_pnl) }}>{fmtMoney(y.net_pnl)}</td>
                    </tr>
                  ))}
                  {result.yearly.length === 0 && (
                    <tr>
                      <td colSpan={7} style={{ textAlign: "center", padding: 16, opacity: 0.7 }}>No closed trades.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <h2 style={{ marginTop: 0 }}>Trades</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Signal Date</th>
                    <th>Entry Date</th>
                    <th className="num-cell">Entry Price</th>
                    <th className="num-cell">Initial Stop (MA)</th>
                    <th className="num-cell">Risk Per Share</th>
                    <th className="num-cell">Quantity</th>
                    <th className="num-cell">Planned Risk</th>
                    <th>Exit Date</th>
                    <th className="num-cell">Exit Price</th>
                    <th>Exit Reason</th>
                    <th className="num-cell">Weeks Held</th>
                    <th className="num-cell">P&amp;L (₹)</th>
                    <th className="num-cell">P&amp;L %</th>
                    <th className="num-cell">R</th>
                    <th className="num-cell">Unrealised (open)</th>
                    <th>Data Flag</th>
                  </tr>
                </thead>
                <tbody>
                  {result.trades.map((t) => (
                    <Fragment key={t.trade_number}>
                    <tr
                      onClick={() => setFocusedTrade((cur) => (cur === t.trade_number ? null : t.trade_number))}
                      className={focusedTrade === t.trade_number ? "tb-row-focused" : ""}
                      style={{ cursor: "pointer" }}
                    >
                      <td>{t.trade_number}</td>
                      <td>{fmtWhen(t.signal_date, intraday)}</td>
                      <td>{fmtWhen(t.entry_date, intraday)}</td>
                      <td className="num-cell">{fmtMoney(t.entry_price)}</td>
                      <td className="num-cell">{fmtMoney(t.stop_loss)}</td>
                      <td className="num-cell">{fmtMoney(t.risk_per_share)}</td>
                      <td className="num-cell">
                        {t.adds && t.adds.length > 0 ? (
                          <span title={`Entry ${t.quantity} + ${t.adds.length} pyramid add${t.adds.length === 1 ? "" : "s"}`}>
                            {t.total_quantity ?? t.quantity}
                            <span className="muted small"> ({t.adds.length + 1} buys)</span>
                          </span>
                        ) : t.quantity}
                      </td>
                      <td className="num-cell">{fmtMoney(t.risk_per_trade)}</td>
                      <td>{fmtWhen(t.exit_date, intraday)}</td>
                      <td className="num-cell">{t.exit_price === null ? "—" : fmtMoney(t.exit_price)}</td>
                      <td>
                        <span className={`badge ${t.exit_reason === "OPEN" ? "badge-neutral" : "badge-good"}`}>{t.exit_reason}</span>
                      </td>
                      <td className="num-cell">{t.holding_periods}</td>
                      <td className="num-cell" style={{ color: pnlColor(t.pnl_amount) }}>
                        {t.pnl_amount === null ? "—" : fmtMoney(t.pnl_amount)}
                      </td>
                      <td className="num-cell" style={{ color: pnlColor(t.pnl_pct) }}>
                        {t.pnl_pct === null ? "—" : `${fmtMoney(t.pnl_pct)}%`}
                      </td>
                      <td className="num-cell" style={{ color: pnlColor(t.r_multiple) }}>
                        {t.r_multiple === null ? "—" : fmtMoney(t.r_multiple)}
                      </td>
                      <td className="num-cell" style={{ color: pnlColor(t.unrealized_pnl) }}>
                        {t.unrealized_pnl === null ? "—" : fmtMoney(t.unrealized_pnl)}
                      </td>
                      <td style={{ fontSize: 12, opacity: 0.8 }}>{t.data_flag || "—"}</td>
                    </tr>
                    {(t.adds ?? []).map((a, k) => (
                      <tr key={`${t.trade_number}-add-${k}`} className="so-add-row">
                        <td />
                        <td className="muted small">Add {k + 1}</td>
                        <td>{fmtWhen(a.date, intraday)}</td>
                        <td className="num-cell">{fmtMoney(a.price)}</td>
                        <td className="num-cell">{fmtMoney(a.stop)}</td>
                        <td className="num-cell">{fmtMoney(a.risk_per_share)}</td>
                        <td className="num-cell">{a.quantity}</td>
                        <td colSpan={10} className="muted small">20 MA reached the last buy price · exits with the trade</td>
                      </tr>
                    ))}
                    </Fragment>
                  ))}
                  {result.trades.length === 0 && (
                    <tr>
                      <td colSpan={17} style={{ textAlign: "center", padding: 16, opacity: 0.7 }}>
                        No System One trades in this period.
                        {result.skipped_signals.length > 0 ? " Some signals were skipped — see below." : ""}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {result.skipped_signals.length > 0 && (
              <ul className="tb-config-hint" style={{ marginTop: 12 }}>
                {result.skipped_signals.map((sk) => (
                  <li key={sk.signal_date}>
                    Signal {fmtWhen(sk.signal_date, intraday)} skipped: {sk.reason}
                  </li>
                ))}
              </ul>
            )}

            <p className="tb-config-hint">
              Weekly candles hide whether the low or the high came first; a low that touches the stop is assumed to have
              hit it.
            </p>
            <p className="tb-config-hint" style={{ marginBottom: 0 }}>
              {result.note} {timeframeNoun(result.timeframe)} candles available {fmtWhen(result.data_available_from, intraday)} –{" "}
              {fmtWhen(result.data_available_to, intraday)}; the candle still in progress is not used. Open trades show “—”
              for exit and P&amp;L because nothing is realised yet.
            </p>
          </div>
        </>
      )}
    </div>
  );
}

function Tile({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <div className="tb-summary-tile">
      <div className="tb-summary-label">{label}</div>
      <div className="tb-summary-value" style={{ color }}>
        {value}
      </div>
      {sub && <div className="tb-config-hint" style={{ margin: 0 }}>{sub}</div>}
    </div>
  );
}
