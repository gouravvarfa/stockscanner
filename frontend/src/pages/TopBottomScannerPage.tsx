import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useChart } from "../chart/ChartContext";
import { InstrumentBadge } from "../components/InstrumentBadge";
import { PageHero, TopBottomMotif } from "../components/PageHero";
import { StockLogo } from "../components/StockLogo";
import { isStale } from "../context/WeeklyReportContext";
import { useScan } from "../context/ScanContext";
import type { StrategySignal } from "../services/api";

/**
 * Top Bottom Scanner (2026-12-07, user: "top bottom side bar me alag se kardo"): its own menu page. The stocks come from
 * the Setup Scanner's live scan of today's strong sectors (backend strategies/top_bottom/setup.py, the same engine as
 * the Top Bottom backtest, daily closes): the close within 1% of a System Point, or broke one today.
 * Strong Top Bottom = BUY side with weekly RSI above 60 (never the sell side).
 */
const KEY = "Top Bottom";
const STRONG_WEEKLY = 60;
const STATE: Record<string, string> = {
  NEAR_BUY: "Near BUY point", BUY_TRIGGERED: "BUY today", NEAR_SELL: "Near SELL point", SELL_TRIGGERED: "SELL today",
};
const CHIP: Record<string, string> = { BUY_TRIGGERED: "chip-pass", SELL_TRIGGERED: "chip-fail" };
type View = "strong" | "buy" | "sell" | "all";
const VIEWS: { key: View; label: string }[] = [
  { key: "strong", label: "Strong Top Bottom" },
  { key: "buy", label: "Buy side" },
  { key: "sell", label: "Sell side" },
  { key: "all", label: "All" },
];

export const isStrong = (s: StrategySignal) => s.extra.tb_side === "BUY" && s.weekly_rsi != null && s.weekly_rsi > STRONG_WEEKLY;
const inView = (v: View) => (s: StrategySignal) =>
  v === "all" ? true : v === "strong" ? isStrong(s) : s.extra.tb_side === (v === "buy" ? "BUY" : "SELL");

const num = (v: unknown) => (typeof v === "number" && !Number.isNaN(v) ? v : null);
const price = (v: unknown) => {
  const n = num(v);
  return n == null ? "—" : `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const rsi = (v: number | null) => (v == null ? "—" : v.toFixed(1));
// soonest to act first: today's breaks, then the closest to their point
const rank = (s: StrategySignal) => (/TRIGGERED/.test(String(s.extra.tb_state)) ? -1 : Math.abs(num(s.extra.distance_pct) ?? 99));

export function TopBottomScannerPage() {
  const { latest, scanning, runScan, runFreshScan, stopScan, progress, cacheAgeSeconds } = useScan();
  const { openChart } = useChart();
  const [view, setView] = useState<View>("strong");
  const [q, setQ] = useState("");

  // the same live-data rule as the Setup Scanner: a result made before the last close is re-run fresh by itself
  const raw = latest?.finished_at;
  const madeAt = raw && !/(Z|[+-]\d\d:?\d\d)$/.test(raw) ? `${raw}Z` : raw;
  const stale = isStale(madeAt);
  const lastAuto = useRef(0);
  const live = useRef({ madeAt, scanning, runFreshScan });
  live.current = { madeAt, scanning, runFreshScan };
  useEffect(() => {
    const check = () => {
      const c = live.current;
      if (c.scanning || !isStale(c.madeAt) || Date.now() - lastAuto.current < 30 * 60_000) return;
      lastAuto.current = Date.now();
      void c.runFreshScan();
    };
    const first = setTimeout(check, 2500);
    const every = setInterval(check, 5 * 60_000);
    return () => { clearTimeout(first); clearInterval(every); };
  }, []);

  const all: StrategySignal[] = latest?.strategies?.[KEY] ?? [];
  const hasTb = !!latest?.strategies && KEY in latest.strategies;
  const counts = useMemo(() => Object.fromEntries(VIEWS.map((v) => [v.key, all.filter(inView(v.key)).length])) as Record<View, number>, [all]);
  const rows = useMemo(() => {
    const s = q.trim().toUpperCase();
    return all.filter(inView(view)).filter((x) => !s || x.symbol.includes(s)).sort((a, b) => rank(a) - rank(b) || a.symbol.localeCompare(b.symbol));
  }, [all, view, q]);

  const chart = (s: StrategySignal) =>
    openChart(s.symbol, {
      strategy: KEY, daily_rsi: s.daily_rsi, weekly_rsi: s.weekly_rsi, monthly_rsi: s.monthly_rsi,
      signal_date: s.signal_date, explanation: s.explanation,
    });

  return (
    <div className="page">
      <PageHero
        tone="topbottom"
        eyebrow="Today · strong sectors · live"
        title="Top Bottom Scanner"
        subtitle="Stocks at their Top Bottom System Point on the daily chart: within 1% of it, or broke it today. Strong Top Bottom = the BUY point with weekly RSI above 60."
        motif={<TopBottomMotif />}
      >
        <div className="dash-actions">
          {!scanning && cacheAgeSeconds !== null && <span className="dash-last-scan">Last scan {Math.max(0, Math.round(cacheAgeSeconds / 60))}m ago</span>}
          <button className="primary-button" onClick={stale ? runFreshScan : runScan} disabled={scanning}>
            {scanning ? `Scanning… ${progress ? `${progress.percentage.toFixed(0)}%` : ""}` : "Run Scan"}
          </button>
          {scanning ? (
            <button className="secondary-button" onClick={stopScan}>Stop Scan</button>
          ) : (
            <button className="secondary-button" onClick={runFreshScan} title="Ignore cache, fetch fresh live data">Fresh Scan</button>
          )}
        </div>
      </PageHero>

      <section className="card">
        <div className="dash-card-head">
          <div>
            <h2>Stocks at their System Point</h2>
            <p className="muted small">
              BUY point = the latest confirmed Top: a daily close above it starts a BUY, stop-loss the latest confirmed Bottom.
              SELL point = the latest confirmed Bottom: a close below it starts a SELL, stop-loss the latest Top. Same scan as
              the <Link to="/">Setup Scanner</Link>.
            </p>
          </div>
          <input className="dash-input dash-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search symbol" aria-label="Search symbol" />
        </div>

        <div className="aw-seg tbs-seg" role="tablist" aria-label="Show">
          {VIEWS.map((v) => (
            <button key={v.key} type="button" role="tab" aria-selected={view === v.key} className={view === v.key ? "active" : ""} onClick={() => setView(v.key)}>
              {v.label} <span className="ev-count">{counts[v.key]}</span>
            </button>
          ))}
        </div>
        {view === "strong" && <p className="muted small tbs-note">BUY side only, weekly RSI above {STRONG_WEEKLY}.</p>}

        {!latest ? (
          <p className="muted dash-empty">{scanning ? "Scanning the strong sectors…" : "No scan yet. Run a scan to find the stocks at their System Point."}</p>
        ) : !hasTb ? (
          <p className="muted dash-empty">This scan was made before Top Bottom was added. Run a Fresh Scan.</p>
        ) : rows.length === 0 ? (
          <p className="muted dash-empty">{q ? "No stock matches this search." : "No stock in this list in this scan."}</p>
        ) : (
          <div className="table-wrap">
            <table className="dash-signal-table">
              <thead>
                <tr>
                  <th>Stock</th>
                  <th>Status</th>
                  <th className="num-cell">System point</th>
                  <th className="num-cell">Gap</th>
                  <th className="num-cell">Stop-loss</th>
                  <th className="num-cell">Weekly RSI</th>
                  <th className="num-cell">Daily RSI</th>
                  <th className="num-cell">Price</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => {
                  const gap = num(s.extra.distance_pct);
                  const sector = typeof s.extra.sector === "string" ? s.extra.sector : "";
                  return (
                    <tr key={s.symbol} className="clickable-row" title="Open chart" onClick={() => chart(s)}>
                      <td>
                        <div className="dash-stock">
                          <span className="wk-logo"><StockLogo symbol={s.symbol} /></span>
                          <span className="dash-stock-text">
                            <span className="dash-stock-sym">{s.symbol}<InstrumentBadge type={s.instrument_type} /></span>
                            {sector && <span className="dash-stock-sub">{sector}</span>}
                          </span>
                        </div>
                      </td>
                      <td>
                        <span className="dash-tb-status">
                          <span className={`chip ${CHIP[String(s.extra.tb_state)] ?? ""}`}>{STATE[String(s.extra.tb_state)] ?? "—"}</span>
                          {view !== "strong" && isStrong(s) && <span className="chip chip-strong" title={`BUY side, weekly RSI above ${STRONG_WEEKLY}`}>Strong</span>}
                        </span>
                      </td>
                      <td className="num-cell">{price(s.extra.system_point)}</td>
                      <td className="num-cell">{gap == null ? "—" : `${gap >= 0 ? "+" : "−"}${Math.abs(gap).toFixed(2)}%`}</td>
                      <td className="num-cell">{s.extra.stop_loss == null ? <span className="muted">after entry</span> : price(s.extra.stop_loss)}</td>
                      <td className={`num-cell${s.weekly_rsi != null && s.weekly_rsi > STRONG_WEEKLY ? " wk-up" : ""}`}>{rsi(s.weekly_rsi)}</td>
                      <td className="num-cell">{rsi(s.daily_rsi)}</td>
                      <td className="num-cell">{price(s.extra.current_price)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
