import { useSearchParams } from "react-router-dom";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHero } from "../components/PageHero";
import { OneRedStocksReport } from "./oneRed/StocksReport";
import { OneRedStockBacktest } from "./oneRed/StockBacktest";
import { OneRedScanner } from "./oneRed/Scanner";
import {
  TIMEFRAMES, isIntraday, oneRedApi, tradesCsv,
  type OneRedResult, type OneRedSettings, type OneRedSymbol, type OneRedTimeframe, type OneRedTrade,
} from "../services/oneRedApi";

/**
 * One Red backtest (owner, 17 Dec 2026): 2+ green candles then one red; BUY above the red high, stop at its low,
 * target 1:2. NIFTY / BANKNIFTY on any timeframe, real Angel One candles. Historical only — nothing places an order.
 */

const iso = (d: Date) => d.toISOString().slice(0, 10);
const num = (v: number | null | undefined, d = 0) => (v == null ? "—" : v.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }));
const rs = (v: number | null | undefined) => (v == null ? "—" : `${v < 0 ? "−" : ""}₹${Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`);
const tone = (v: number | null | undefined) => (v == null || v === 0 ? "" : v > 0 ? "text-success" : "text-danger");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const when = (s: string | null, tf: OneRedTimeframe) => {
  if (!s) return "—";
  const day = `${Number(s.slice(8, 10))} ${MON[Number(s.slice(5, 7)) - 1]}`;
  return isIntraday(tf) ? `${day} ${s.slice(11, 16)}` : `${day} ${s.slice(0, 4)}`;
};
const TF_LABEL = Object.fromEntries(TIMEFRAMES.map((t) => [t.id, t.label])) as Record<OneRedTimeframe, string>;
const STORE = "scanner.oneRed";

function OneRedMotif() {
  const c: [number, number, number, number, number, boolean][] = [ // x, open, close, high, low, green
    [-66, 24, 4, 30, -2, true], [-34, 6, -18, 12, -24, true], [-2, -16, -2, -26, 8, false], [30, -4, -40, -46, 2, true], [62, -38, -60, -66, -32, true],
  ];
  return (
    <svg viewBox="-110 -80 220 160" className="motif-svg">
      <line x1={-20} y1={-26} x2={96} y2={-26} className="m-dash" />
      <line x1={-20} y1={8} x2={96} y2={8} className="m-dash" />
      {c.map(([x, o, cl, h, l, g], i) => (
        <g key={i}>
          <line x1={x} y1={h} x2={x} y2={l} className="m-wick" />
          <rect x={x - 8} y={Math.min(o, cl)} width={16} height={Math.max(3, Math.abs(o - cl))} rx={2.5}
            style={{ fill: g ? "#16a34a" : "#dc2626", opacity: i === 2 ? 1 : 0.75 }} />
        </g>
      ))}
    </svg>
  );
}

type Saved = { symbol: OneRedSymbol; tf: OneRedTimeframe; from: string; to: string; s: OneRedSettings };
const yesterday = () => iso(new Date(Date.now() - 864e5));
const DEFAULTS: Saved = {
  symbol: "BANKNIFTY", tf: "3m", from: iso(new Date(Date.now() - 91 * 864e5)), to: yesterday(),
  s: { min_greens: 2, slippage: 2, capital: 1e7, risk_pct: 1, margin_pct: 12, lot_size: null, min_red_points: 0 },
};
function readSaved(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "{}") as Partial<Saved>;
    return { ...DEFAULTS, ...v, s: { ...DEFAULTS.s, ...(v.s ?? {}) }, to: v.to && v.to < iso(new Date()) ? v.to : yesterday() };
  } catch { return DEFAULTS; }
}

export function OneRedPage() {
  // the scanner opens first (owner, 19 Dec 2026: "scanner me one red lao ... isko dalo abb")
  const [mode, setMode] = useState<"scanner" | "backtest" | "stocks" | "index">("scanner");
  const [, setUrl] = useSearchParams();
  const backtest = (symbol: string) => {
    setUrl((p) => { const n = new URLSearchParams(p); n.set("symbol", symbol); n.set("tf", "1d"); return n; }, { replace: true });
    setMode("backtest");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const [cfg, setCfg] = useState<Saved>(readSaved);
  useEffect(() => { try { localStorage.setItem(STORE, JSON.stringify(cfg)); } catch { /* storage blocked */ } }, [cfg]);
  const set = <K extends keyof Saved>(k: K, v: Saved[K]) => setCfg((c) => ({ ...c, [k]: v }));
  const setS = <K extends keyof OneRedSettings>(k: K, v: OneRedSettings[K]) => setCfg((c) => ({ ...c, s: { ...c.s, [k]: v } }));
  const [result, setResult] = useState<OneRedResult | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "win" | "loss">("all");

  const load = useCallback(async (sym: OneRedSymbol) => {
    try { setResult(await oneRedApi.result(sym)); } catch { setResult(null); }
  }, []);
  useEffect(() => { void load(cfg.symbol); }, [cfg.symbol, load]);

  async function run(tf: OneRedTimeframe = cfg.tf) {
    setError(null);
    setProgress("Starting…");
    if (tf !== cfg.tf) set("tf", tf);
    try {
      let job = await oneRedApi.start(cfg.symbol, tf, cfg.from, cfg.to, cfg.s);
      while (job.state === "running") {
        setProgress(job.phase === "testing" ? "Running the backtest on every candle…"
          : `Downloading ${isIntraday(tf) ? "1-minute" : "daily"} candles from Angel One… ${job.done}/${job.total || "?"}`);
        await new Promise((r) => setTimeout(r, 1500));
        job = await oneRedApi.job(job.id);
      }
      if (job.state === "error") throw new Error(job.error ?? "Backtest failed");
      await load(cfg.symbol);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Backtest failed");
    } finally {
      setProgress(null);
    }
  }

  function downloadCsv() {
    if (!result) return;
    const blob = new Blob([tradesCsv(result)], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `one-red_${result.symbol}_${result.timeframe}_${result.from}_to_${result.to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const s = result?.summary;
  const trades = useMemo(() => {
    const t = result?.trades ?? [];
    return filter === "win" ? t.filter((x) => x.net > 0) : filter === "loss" ? t.filter((x) => x.net <= 0) : t;
  }, [result, filter]);
  const busy = progress !== null;
  const tf = result?.timeframe ?? cfg.tf;

  return (
    <div className="page or-page">
      <PageHero
        tone="b15"
        eyebrow={mode === "scanner" ? "Scanner · every NSE stock · daily" : mode === "backtest" ? "Backtest · any stock or index · 5 min to weekly" : mode === "stocks" ? "Backtest · Nifty 50 · 15 min, 1 hour, daily" : "Backtest · Nifty and Bank Nifty · every timeframe"}
        title="One Red"
        subtitle={mode !== "index"
          ? "Green candles, then one red candle. Buy above the red high, stop at its low, then trail the stop to 1.5R, 2R, 3R and on — no fixed target. Your own capital and risk a trade (default ₹1 crore, 1%)."
          : "Two or more green candles, then one red candle. Buy when price goes above the red candle's high; stop at its low, target 1:2. Only another red candle closing first cancels it."}
        motif={<OneRedMotif />}
      >
        <span className="hero-pill">{mode === "scanner" ? "First red after a big rally" : mode === "backtest" ? "5 min to weekly · your own RSI" : mode === "stocks" ? "15 min · 1 hour · daily" : "1 min to weekly"}</span>
        <span className="hero-pill hero-pill-soft">Historical only — no orders placed</span>
      </PageHero>

      <div className="aw-seg" role="tablist" aria-label="Market">
        <button type="button" role="tab" aria-selected={mode === "scanner"} className={mode === "scanner" ? "active" : ""} onClick={() => setMode("scanner")}>Scanner</button>
        <button type="button" role="tab" aria-selected={mode === "backtest"} className={mode === "backtest" ? "active" : ""} onClick={() => setMode("backtest")}>Backtest a stock</button>
        <button type="button" role="tab" aria-selected={mode === "stocks"} className={mode === "stocks" ? "active" : ""} onClick={() => setMode("stocks")}>Nifty 50 report</button>
        {/* The Nifty · Bank Nifty tab is hidden (owner, 19 Dec 2026: "ya toh fir usse hatado"); its code stays below. */}
      </div>

      {mode === "scanner" ? <OneRedScanner onBacktest={backtest} /> : mode === "backtest" ? <OneRedStockBacktest /> : mode === "stocks" ? <OneRedStocksReport onBacktest={() => setMode("backtest")} /> : <>
      <section className="card or-form">
        <div className="or-fields">
          <label className="or-field"><span>Index</span>
            <select value={cfg.symbol} onChange={(e) => set("symbol", e.target.value as OneRedSymbol)} disabled={busy}>
              <option value="BANKNIFTY">BANK NIFTY</option><option value="NIFTY">NIFTY 50</option>
            </select>
          </label>
          <label className="or-field"><span>Timeframe</span>
            <select value={cfg.tf} onChange={(e) => set("tf", e.target.value as OneRedTimeframe)} disabled={busy}>
              {TIMEFRAMES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </label>
          <label className="or-field"><span>From</span><input type="date" value={cfg.from} max={cfg.to} onChange={(e) => set("from", e.target.value)} disabled={busy} /></label>
          <label className="or-field"><span>To</span><input type="date" value={cfg.to} min={cfg.from} max={yesterday()} onChange={(e) => set("to", e.target.value)} disabled={busy} /></label>
          <button type="button" className="primary-button or-run" onClick={() => void run()} disabled={busy}>Run backtest</button>
        </div>
        <details className="or-more">
          <summary>Settings — capital, risk, slippage, lot</summary>
          <div className="or-fields">
            <label className="or-field"><span>Capital (₹)</span><input type="number" min={100000} step={100000} value={cfg.s.capital} onChange={(e) => setS("capital", Number(e.target.value) || DEFAULTS.s.capital)} /></label>
            <label className="or-field"><span>Risk per trade (%)</span><input type="number" min={0.1} max={10} step={0.1} value={cfg.s.risk_pct} onChange={(e) => setS("risk_pct", Number(e.target.value) || 1)} /></label>
            <label className="or-field"><span>Slippage (points per side)</span><input type="number" min={0} max={50} step={0.5} value={cfg.s.slippage} onChange={(e) => setS("slippage", Math.max(0, Number(e.target.value)))} /></label>
            <label className="or-field"><span>Margin per lot (%)</span><input type="number" min={0} max={100} step={1} value={cfg.s.margin_pct} onChange={(e) => setS("margin_pct", Math.max(0, Number(e.target.value)))} /></label>
            <label className="or-field"><span>Lot size (blank = today's)</span><input type="number" min={1} value={cfg.s.lot_size ?? ""} placeholder={cfg.symbol === "BANKNIFTY" ? "30" : "65"} onChange={(e) => setS("lot_size", e.target.value ? Number(e.target.value) : null)} /></label>
            <label className="or-field"><span>Green candles before the red</span>
              <select value={cfg.s.min_greens} onChange={(e) => setS("min_greens", Number(e.target.value))}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} or more</option>)}</select>
            </label>
            <label className="or-field"><span>Min red candle (points, 0 = any)</span><input type="number" min={0} step={1} value={cfg.s.min_red_points} onChange={(e) => setS("min_red_points", Math.max(0, Number(e.target.value)))} /></label>
          </div>
          <p className="muted small">Intraday: no new entry after 15:00, an open trade is closed at 15:15, one trade at a time. Lots = risk ÷ (stop points × lot), capped so the margin fits in the capital. If one minute touches both stop and target, the stop counts. Costs: brokerage ₹20 × 2 + GST, STT 0.02% on the sell, exchange and stamp charges.</p>
        </details>
        {busy && <p className="or-progress"><span className="spinner" /> {progress}</p>}
        {isIntraday(cfg.tf) && !busy && <p className="muted small">Minute timeframes use real 1-minute candles (up to 3 years per run; a year takes about a minute to download). Changing only the timeframe re-uses the download.</p>}
      </section>

      {error && <div className="card state-block"><div className="state-title">{error}</div></div>}

      {result && s ? (
        <>
          <p className="muted small or-meta">
            {result.symbol} · {TF_LABEL[result.timeframe]} · {result.from} → {result.to} · lot {result.params.lot_size} · capital {rs(result.params.capital)} · risk {result.params.risk_pct}% · slippage {result.params.slippage} pts
            {result.skipped_small > 0 && ` · ${result.skipped_small} setups skipped (less than 1 lot)`} · run {result.generated_at.replace("T", " ").slice(0, 16)}
          </p>
          <div className="or-stats">
            {([
              ["Trades", num(s.trades), `${s.targets} target · ${s.stops} stop · ${s.time_exits} time exit`],
              ["Win rate", s.win_rate == null ? "—" : `${s.win_rate}%`, `${s.wins} wins · ${s.losses} losses`],
              ["Points (after slippage)", num(s.points, 1), `avg ${num(s.avg_points, 1)} per trade`, tone(s.points)],
              ["Net ₹ after costs", rs(s.net), `gross ${rs(s.gross)} · costs ${rs(s.costs)}`, tone(s.net)],
              ["Net ₹ at 1 lot", rs(s.net_1lot), "same trades, 1 lot each", tone(s.net_1lot)],
              ["Max drawdown", rs(s.max_drawdown), `${num(s.max_drawdown_points, 1)} points · avg ${num(s.avg_lots, 1)} lots`],
            ] as [string, string, string, string?][]).map(([l, v, sub, cls]) => (
              <div className="card or-stat" key={l}>
                <span className="summary-label">{l}</span>
                <b className={`or-stat-v ${cls ?? ""}`}>{v}</b>
                <small className="muted">{sub}</small>
              </div>
            ))}
          </div>

          {result.compare.length > 0 && (
            <section className="card">
              <div className="dash-card-head"><div><h2>Every intraday timeframe — same dates</h2><p className="muted small">Click a row to open its trades.</p></div></div>
              <div className="table-wrap">
                <table className="dash-signal-table">
                  <thead><tr><th>Timeframe</th><th className="num-cell">Trades</th><th className="num-cell">Win %</th><th className="num-cell">Points</th><th className="num-cell">Net ₹</th><th className="num-cell">Net ₹ (1 lot)</th><th className="num-cell">Max drawdown</th></tr></thead>
                  <tbody>
                    {result.compare.map((c) => (
                      <tr key={c.timeframe} className={c.timeframe === result.timeframe ? "or-row-now" : "or-row-click"} onClick={() => !busy && c.timeframe !== result.timeframe && void run(c.timeframe)}>
                        <td>{TF_LABEL[c.timeframe]}{c.timeframe === result.timeframe && <span className="or-tag">shown</span>}</td>
                        <td className="num-cell">{c.trades}</td><td className="num-cell">{c.win_rate == null ? "—" : `${c.win_rate}%`}</td>
                        <td className={`num-cell ${tone(c.points)}`}>{num(c.points, 1)}</td><td className={`num-cell ${tone(c.net)}`}>{rs(c.net)}</td>
                        <td className={`num-cell ${tone(c.net_1lot)}`}>{rs(c.net_1lot)}</td><td className="num-cell">{rs(c.max_drawdown)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {result.years.length > 0 && (
            <section className="card">
              <div className="dash-card-head"><div><h2>Year by year</h2></div></div>
              <div className="table-wrap">
                <table className="dash-signal-table">
                  <thead><tr><th>Year</th><th className="num-cell">Trades</th><th className="num-cell">Win %</th><th className="num-cell">Points</th><th className="num-cell">Net ₹</th><th className="num-cell">Net ₹ (1 lot)</th><th className="num-cell">Max drawdown</th></tr></thead>
                  <tbody>
                    {result.years.map((y) => (
                      <tr key={y.year}>
                        <td>{y.year}</td><td className="num-cell">{y.trades}</td><td className="num-cell">{y.win_rate == null ? "—" : `${y.win_rate}%`}</td>
                        <td className={`num-cell ${tone(y.points)}`}>{num(y.points, 1)}</td><td className={`num-cell ${tone(y.net)}`}>{rs(y.net)}</td>
                        <td className={`num-cell ${tone(y.net_1lot)}`}>{rs(y.net_1lot)}</td><td className="num-cell">{rs(y.max_drawdown)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="card">
            <div className="dash-card-head">
              <div><h2>Trades ({trades.length})</h2><p className="muted small">Times are candle / minute starts, IST.</p></div>
              <div className="or-actions">
                <div className="aw-seg" role="tablist" aria-label="Filter trades">
                  {(["all", "win", "loss"] as const).map((f) => (
                    <button key={f} type="button" className={filter === f ? "active" : ""} onClick={() => setFilter(f)}>{f === "all" ? "All" : f === "win" ? "Winners" : "Losers"}</button>
                  ))}
                </div>
                <button type="button" className="secondary-button" onClick={downloadCsv} disabled={!result.trades.length}>Export CSV</button>
              </div>
            </div>
            {trades.length === 0 ? <p className="muted dash-empty">No trades in this range.</p> : (
              <div className="table-wrap or-trades">
                <table className="dash-signal-table">
                  <thead><tr>
                    <th>Red candle</th><th className="num-cell">Red high</th><th className="num-cell">Red low</th><th>Entry</th><th className="num-cell">Entry price</th>
                    <th className="num-cell">Stop</th><th className="num-cell">Target</th><th className="num-cell">Lots</th><th>Exit</th><th className="num-cell">Exit price</th>
                    <th>Result</th><th className="num-cell">Points</th><th className="num-cell">Net ₹</th>
                  </tr></thead>
                  <tbody>
                    {trades.slice(0, 1500).map((t: OneRedTrade, i) => (
                      <tr key={`${t.entry_time}-${i}`}>
                        <td>{when(t.setup_time, tf)}</td><td className="num-cell">{num(t.red_high, 2)}</td><td className="num-cell">{num(t.red_low, 2)}</td>
                        <td>{when(t.entry_time, tf)}</td><td className="num-cell">{num(t.entry, 2)}</td><td className="num-cell">{num(t.stop, 2)}</td><td className="num-cell">{num(t.target, 2)}</td>
                        <td className="num-cell">{t.lots}</td><td>{when(t.exit_time, tf)}</td><td className="num-cell">{num(t.exit, 2)}</td>
                        <td><span className={t.reason === "TARGET" ? "badge badge-good" : t.reason === "STOP_LOSS" ? "badge badge-highrisk" : "badge badge-neutral"}>{t.reason === "STOP_LOSS" ? "Stop" : t.reason === "TARGET" ? "Target" : t.reason === "OPEN_AT_END" ? "Open" : "15:15"}</span></td>
                        <td className={`num-cell ${tone(t.points)}`}>{num(t.points, 1)}</td><td className={`num-cell ${tone(t.net)}`}>{rs(t.net)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {trades.length > 1500 && <p className="muted small">Showing the first 1,500 — Export CSV has all {trades.length}.</p>}
              </div>
            )}
          </section>
        </>
      ) : !busy && (
        <div className="card state-block" style={{ marginTop: 16 }}>
          <div className="state-title">No {cfg.symbol} backtest yet</div>
          <div className="state-subtitle">Pick a timeframe and dates, then Run backtest.</div>
        </div>
      )}
      </>}
    </div>
  );
}
