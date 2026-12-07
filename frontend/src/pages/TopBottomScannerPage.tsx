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
 * Top Bottom Scanner (2026-12-07, user: "MUJHE FRESH SIGNAL CHAHIYE USKE ASS PASS HO BUS WAHI"): ONE list of fresh
 * BUY setups - stocks of today's strong sectors whose close is 0-3% below their BUY System Point (the latest confirmed
 * Top, not crossed yet), with weekly RSI above 60. The backend (strategies/top_bottom/setup.py) decides who qualifies;
 * the stocks come from the Setup Scanner's live scan. Sorted strongest sector first, then closest to the point.
 * Quantity: 2% risk of the capital saved in the Qty calculator.
 */
const KEY = "Top Bottom";
const RISK_PCT = 2;
const CAPITAL_STORE = "scanner.positionCalc";

const num = (v: unknown) => (typeof v === "number" && !Number.isNaN(v) ? v : null);
const inr = (v: unknown, d = 2) => {
  const n = num(v);
  return n == null ? "—" : `₹${n.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
};
const rsi = (v: number | null) => (v == null ? "—" : v.toFixed(1));

function savedCapital(): number | null {
  try {
    const c = Number(String(JSON.parse(localStorage.getItem(CAPITAL_STORE) ?? "{}").capital ?? "").replace(/[,₹\s]/g, ""));
    return c > 0 ? c : null;
  } catch {
    return null;
  }
}

export function TopBottomScannerPage() {
  const { latest, scanning, runScan, runFreshScan, stopScan, progress, cacheAgeSeconds } = useScan();
  const { openChart } = useChart();
  const [q, setQ] = useState("");
  const [capital, setCapital] = useState(savedCapital);
  useEffect(() => {
    const again = () => setCapital(savedCapital());
    window.addEventListener("focus", again);
    const every = setInterval(again, 3000); // the Qty calculator on this same page may change it
    return () => { window.removeEventListener("focus", again); clearInterval(every); };
  }, []);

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

  // strongest sector first: the mean of its index's daily, weekly and monthly RSI
  const sectorRank = useMemo(() => {
    const list = [...(latest?.strong_sectors ?? [])].sort(
      (a, b) => (b.rsi.d ?? 0) + (b.rsi.w ?? 0) + (b.rsi.m ?? 0) - ((a.rsi.d ?? 0) + (a.rsi.w ?? 0) + (a.rsi.m ?? 0)),
    );
    return new Map(list.map((s, i) => [s.label, i + 1]));
  }, [latest]);
  const rankOf = (s: StrategySignal) => sectorRank.get(String(s.extra.sector ?? "")) ?? 99;

  // the backend already applies these; checked here too so an older backend's wider list never shows
  const all: StrategySignal[] = (latest?.strategies?.[KEY] ?? []).filter(
    (s) => s.extra.tb_state === "NEAR_BUY" && s.weekly_rsi != null && s.weekly_rsi > 60 && (num(s.extra.distance_pct) ?? 99) > 0,
  );
  const hasTb = !!latest?.strategies && KEY in latest.strategies;
  const rows = useMemo(() => {
    const s = q.trim().toUpperCase();
    return all
      .filter((x) => !s || x.symbol.includes(s))
      .sort((a, b) => rankOf(a) - rankOf(b) || (num(a.extra.distance_pct) ?? 9) - (num(b.extra.distance_pct) ?? 9));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, q, sectorRank]);

  const qtyFor = (s: StrategySignal) => {
    const point = num(s.extra.system_point);
    const stop = num(s.extra.stop_loss);
    if (!capital || point == null || stop == null || stop >= point) return null;
    const qty = Math.min(Math.floor((capital * RISK_PCT) / 100 / (point - stop)), Math.floor(capital / point));
    return { qty, cost: qty * point };
  };

  const chart = (s: StrategySignal) =>
    openChart(s.symbol, {
      strategy: KEY, daily_rsi: s.daily_rsi, weekly_rsi: s.weekly_rsi, monthly_rsi: s.monthly_rsi,
      signal_date: s.signal_date, explanation: s.explanation,
    });

  return (
    <div className="page">
      <PageHero
        tone="topbottom"
        eyebrow="Today · strong sectors · fresh BUY setups"
        title="Top Bottom Scanner"
        subtitle="Stocks just below their BUY System Point (0–3%), not crossed yet, in today's strong sectors, with weekly RSI above 60. A daily close above the point starts the BUY."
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
            <h2>Fresh BUY setups <span className="ds-total">{all.length}</span></h2>
            <p className="muted small">
              BUY point = the latest confirmed Top (daily close, 1 bar each side). Stop-loss = the latest confirmed Bottom.
              Quantity = {RISK_PCT}% risk of {capital ? inr(capital, 0) : "your capital"}
              {capital ? "" : " (set it in Qty calc, top right)"}. Same scan as the <Link to="/">Setup Scanner</Link>.
            </p>
          </div>
          <input className="dash-input dash-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search symbol" aria-label="Search symbol" />
        </div>

        {!latest ? (
          <p className="muted dash-empty">{scanning ? "Scanning the strong sectors…" : "No scan yet. Run a scan to find the fresh setups."}</p>
        ) : !hasTb ? (
          <p className="muted dash-empty">This scan was made before Top Bottom was added. Run a Fresh Scan.</p>
        ) : rows.length === 0 ? (
          <p className="muted dash-empty">{q ? "No stock matches this search." : "No fresh setup in this scan."}</p>
        ) : (
          <div className="table-wrap">
            <table className="dash-signal-table">
              <thead>
                <tr>
                  <th>Stock</th>
                  <th className="num-cell">Price</th>
                  <th className="num-cell">BUY point</th>
                  <th className="num-cell">Below by</th>
                  <th className="num-cell">Stop-loss</th>
                  <th className="num-cell">Risk</th>
                  <th className="num-cell">Weekly RSI</th>
                  <th className="num-cell">Qty at {RISK_PCT}%</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => {
                  const sector = typeof s.extra.sector === "string" ? s.extra.sector : "";
                  const rank = rankOf(s);
                  const size = qtyFor(s);
                  return (
                    <tr key={s.symbol} className="clickable-row" title="Open chart" onClick={() => chart(s)}>
                      <td>
                        <div className="dash-stock">
                          <span className="wk-logo"><StockLogo symbol={s.symbol} /></span>
                          <span className="dash-stock-text">
                            <span className="dash-stock-sym">{s.symbol}<InstrumentBadge type={s.instrument_type} /></span>
                            {sector && <span className="dash-stock-sub">{sector}{rank < 99 ? ` · sector #${rank}` : ""}</span>}
                          </span>
                        </div>
                      </td>
                      <td className="num-cell">{inr(s.extra.current_price)}</td>
                      <td className="num-cell"><b className="tbs-point">{inr(s.extra.system_point)}</b></td>
                      <td className="num-cell">{num(s.extra.distance_pct) == null ? "—" : `${(s.extra.distance_pct as number).toFixed(2)}%`}</td>
                      <td className="num-cell">{inr(s.extra.stop_loss)}</td>
                      <td className="num-cell">{num(s.extra.risk_pct) == null ? "—" : `${(s.extra.risk_pct as number).toFixed(2)}%`}</td>
                      <td className="num-cell wk-up">{rsi(s.weekly_rsi)}</td>
                      <td className="num-cell">
                        {size ? <span className="dash-two">{size.qty.toLocaleString("en-IN")}<small>{inr(size.cost, 0)}</small></span> : <span className="muted">—</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small tbs-note" style={{ marginTop: 12 }}>
          Signal only, no orders. The BUY happens on a daily CLOSE above the point, not on an intraday touch.
        </p>
      </section>
    </div>
  );
}
