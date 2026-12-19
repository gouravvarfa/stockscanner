import { useEffect, useState } from "react";

/**
 * One Red on stocks (owner, 19 Dec 2026): the report for 15-minute, 1-hour and daily candles, every filter, on Rs 1
 * crore at 1% risk. Built offline by backend/strategies/one_red/stock_report.py from real Angel One 15-minute candles
 * and the NSE end-of-day files, and shipped with the site (public/reports/one_red_stocks.json).
 */

type Half = { half: string; trades: number; win_rate: number | null; avg_r: number | null; net: number; max_drawdown: number };
type StockRow = { symbol: string; trades: number; win_rate: number; net: number };
type Variant = {
  key: string; label: string; trades: number; win_rate: number | null; avg_r: number | null; trail_exits: number;
  gross: number; slippage: number; charges: number; charges_by_type: Record<string, number>; net: number;
  max_drawdown: number; months_positive: number; months: number; skipped: { capital: number; max_per_day: number };
  signals: number; halves: Half[]; split_date: string; best: StockRow[]; worst: StockRow[]; stocks?: StockRow[];
};
type Tf = { timeframe: "15m" | "1h" | "1d"; from: string; to: string; stocks: number; variants: Variant[]; filters?: { key: string; label: string }[] };
type Report = { generated_at: string; universe: string; capital: number; risk_pct: number; slippage_pct: number; timeframes: Tf[] };

const TF_NAME: Record<string, string> = { "15m": "15 minute", "1h": "1 hour", "1d": "Daily" };
const CHARGE_NAME: Record<string, string> = {
  stt: "STT", exchange: "Exchange", gst: "GST", stamp: "Stamp duty", brokerage: "Brokerage", sebi: "SEBI", dp: "DP (depository)",
};
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (s: string) => `${Number(s.slice(8, 10))} ${MON[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
/** Rupees in lakh, e.g. −1.2 L. */
const lakh = (v: number) => `${v < 0 ? "−" : v > 0 ? "+" : ""}₹${(Math.abs(v) / 1e5).toLocaleString("en-IN", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} L`;
const plainL = (v: number) => `₹${(v / 1e5).toLocaleString("en-IN", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} L`;
const tone = (v: number | null | undefined) => (v == null || v === 0 ? "" : v > 0 ? "text-success" : "text-danger");
const pct = (v: number | null) => (v == null ? "—" : `${v.toFixed(1)}%`);
const ORDER = ["rsi", "sma", "minstop", "max3", "zones"];
/** The report's key for a set of filters: chosen filters in a fixed order joined by "+", or "none". */
const keyOf = (on: Set<string>) => ORDER.filter((k) => on.has(k)).join("+") || "none";

export function OneRedStocksReport({ onBacktest }: { onBacktest?: () => void }) {
  const [rep, setRep] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);
  const [tf, setTf] = useState<string>("15m");
  // opens with filter (c), the minimum stop size (owner, 19 Dec 2026: "nifty fifty me filter lagao jo tisre number par hai")
  const [on, setOn] = useState<Set<string>>(new Set(["minstop"]));
  const [showAll, setShowAll] = useState(false);
  const [q, setQ] = useState("");
  const sel = keyOf(on);
  const toggle = (k: string) => setOn((prev) => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const pick = (key: string) => setOn(new Set(key === "none" ? [] : key.split("+")));

  useEffect(() => {
    fetch(`/reports/one_red_stocks.json?v=${Date.now()}`, { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j: Report) => { setRep(j); if (!j.timeframes.some((t) => t.timeframe === "15m")) setTf(j.timeframes[0]?.timeframe ?? "1d"); })
      .catch(() => setFailed(true));
  }, []);

  if (!rep) return <div className="card state-block"><div className="state-title">{failed ? "The stock report is not available." : "Loading the stock report…"}</div></div>;

  const cur = rep.timeframes.find((t) => t.timeframe === tf) ?? rep.timeframes[0];
  const v = cur.variants.find((x) => x.key === sel) ?? cur.variants[0];
  const best = [...cur.variants].sort((a, b) => b.net - a.net)[0];
  const allTfs = rep.timeframes.map((t) => ({ t, none: t.variants[0], best: [...t.variants].sort((a, b) => b.net - a.net)[0] }));
  const filters = cur.filters ?? [];
  const singles = new Set(["none", ...filters.map((f) => f.key), keyOf(new Set(filters.map((f) => f.key)))]);
  const rows = showAll ? [...cur.variants].sort((a, b) => b.net - a.net) : cur.variants.filter((x) => singles.has(x.key));
  const chargeRows = Object.entries(v.charges_by_type).filter(([, x]) => x > 0).sort((a, b) => b[1] - a[1]);

  return (
    <>
      <section className="card">
        <div className="dash-card-head">
          <div>
            <h2>Every timeframe at a glance</h2>
            {onBacktest && <p className="small"><button type="button" className="ors-link" onClick={onBacktest}>Backtest any one stock yourself →</button></p>}
            <p className="muted small">{rep.universe}. ₹1 crore, 1% risk (₹1 lakh) a trade, slippage {rep.slippage_pct}% each side, full Indian equity charges.</p>
          </div>
        </div>
        <div className="ors-glance">
          {allTfs.map(({ t, none, best: b }) => (
            <button key={t.timeframe} type="button" className={`ors-tf${t.timeframe === cur.timeframe ? " active" : ""}`}
              onClick={() => { setTf(t.timeframe); setOn((prev) => new Set([...prev].filter((k) => t.timeframe !== "1d" || k !== "zones"))); }}>
              <span className="ors-tf-name">{TF_NAME[t.timeframe]}</span>
              <span className="muted small">{day(t.from)} – {day(t.to)}</span>
              <span className="ors-tf-row"><small>No filter</small><b className={tone(none.net)}>{lakh(none.net)}</b></span>
              <span className="ors-tf-row"><small>{b.net > 0 ? "Best" : "Least loss"}: {b.label.includes(" + ") ? `filters ${b.label}` : b.label.replace(/^\([a-e]\)\s*/, "")}</small><b className={tone(b.net)}>{lakh(b.net)}</b></span>
            </button>
          ))}
        </div>
      </section>

      <section className="card">
        <div className="dash-card-head">
          <div>
            <h2>{TF_NAME[cur.timeframe]}: pick the filters</h2>
            <p className="muted small">{day(cur.from)} to {day(cur.to)}, {cur.stocks} stocks. Turn any filters on or off, in any mix; the result below follows.</p>
          </div>
        </div>
        <div className="ors-filters">
          {filters.map((f) => (
            <button key={f.key} type="button" className={`ors-chip${on.has(f.key) ? " on" : ""}`} aria-pressed={on.has(f.key)} onClick={() => toggle(f.key)}>
              <span className="ors-check" aria-hidden="true">{on.has(f.key) ? "✓" : ""}</span>{f.label}
            </button>
          ))}
          {on.size > 0 && <button type="button" className="ors-clear" onClick={() => setOn(new Set())}>Clear all</button>}
        </div>
        <div className="ors-stats">
          <div className="ors-stat"><span>Trades</span><b>{v.trades.toLocaleString("en-IN")}</b></div>
          <div className="ors-stat"><span>Win %</span><b>{pct(v.win_rate)}</b></div>
          <div className="ors-stat"><span>Avg R</span><b>{v.avg_r == null ? "—" : v.avg_r.toFixed(2)}</b></div>
          <div className="ors-stat"><span>Gross</span><b className={tone(v.gross)}>{lakh(v.gross)}</b></div>
          <div className="ors-stat"><span>Charges + slippage</span><b>{plainL(v.charges + v.slippage)}</b></div>
          <div className="ors-stat ors-stat-net"><span>Net</span><b className={tone(v.net)}>{lakh(v.net)}</b></div>
          <div className="ors-stat"><span>Max drawdown</span><b>{plainL(v.max_drawdown)}</b></div>
          <div className="ors-stat"><span>Months in profit</span><b>{v.months_positive} of {v.months}</b></div>
        </div>
      </section>

      <section className="card">
        <div className="dash-card-head">
          <div>
            <h2>{showAll ? `All ${cur.variants.length} filter mixes, best first` : "Each filter on its own"}</h2>
            <p className="muted small">Net is after charges and slippage. Click a row to choose those filters.</p>
          </div>
          <button type="button" className="tb-btn tb-btn-secondary" onClick={() => setShowAll((x) => !x)}>
            {showAll ? "Show each filter alone" : `Show all ${cur.variants.length} mixes`}
          </button>
        </div>
        <div className="table-scroll">
          <table className="dash-signal-table ors-table">
            <thead>
              <tr>
                <th>Test</th><th>Trades</th><th>Win %</th><th>Avg R</th><th>Gross</th><th>Charges</th><th>Slippage</th>
                <th>Net</th><th>Max drawdown</th><th>Months +</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.key} className={`or-row-click${x.key === v.key ? " or-row-now" : ""}`} onClick={() => pick(x.key)}>
                  <td>{x.key === keyOf(new Set(filters.map((f) => f.key))) && !showAll ? "All filters together" : x.label}{x.key === best.key && <span className="or-tag">{x.net > 0 ? "Best" : "Least loss"}</span>}</td>
                  <td>{x.trades.toLocaleString("en-IN")}</td>
                  <td>{pct(x.win_rate)}</td>
                  <td>{x.avg_r == null ? "—" : x.avg_r.toFixed(2)}</td>
                  <td className={tone(x.gross)}>{lakh(x.gross)}</td>
                  <td>{plainL(x.charges)}</td>
                  <td>{plainL(x.slippage)}</td>
                  <td className={tone(x.net)}><b>{lakh(x.net)}</b></td>
                  <td>{plainL(x.max_drawdown)}</td>
                  <td>{x.months_positive} of {x.months}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small ors-note">
          Gross is the price move at the ideal prices; net takes off charges and slippage. Avg R is the average exit in
          units of the first stop distance, before costs. A trade needing more capital than was free (other stocks
          already open) is skipped{v.skipped.capital ? ` — ${v.skipped.capital.toLocaleString("en-IN")} were in this test` : ""}.
        </p>
      </section>

      <section className="card">
        <div className="dash-card-head">
          <div>
            <h2>{v.label}</h2>
            <p className="muted small">{TF_NAME[cur.timeframe]} · {v.trades.toLocaleString("en-IN")} trades · {v.trail_exits.toLocaleString("en-IN")} reached the 1.5R trail</p>
          </div>
        </div>
        <div className="ors-grid">
          <div>
            <h3 className="ors-h3">First half vs second half</h3>
            <table className="dash-signal-table">
              <thead><tr><th>Period</th><th>Trades</th><th>Win %</th><th>Avg R</th><th>Net</th></tr></thead>
              <tbody>
                {v.halves.map((h) => (
                  <tr key={h.half}>
                    <td>{h.half === "First half" ? `${h.half} (to ${day(v.split_date)})` : h.half}</td>
                    <td>{h.trades.toLocaleString("en-IN")}</td><td>{pct(h.win_rate)}</td>
                    <td>{h.avg_r == null ? "—" : h.avg_r.toFixed(2)}</td>
                    <td className={tone(h.net)}>{lakh(h.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <h3 className="ors-h3">Where the costs went</h3>
            <table className="dash-signal-table">
              <tbody>
                {chargeRows.map(([k, x]) => (
                  <tr key={k}><td>{CHARGE_NAME[k] ?? k}</td><td>{plainL(x)}</td></tr>
                ))}
                <tr><td>Slippage</td><td>{plainL(v.slippage)}</td></tr>
                <tr className="ors-total"><td>Total costs</td><td>{plainL(v.charges + v.slippage)}</td></tr>
              </tbody>
            </table>
          </div>
          <div>
            <h3 className="ors-h3">Best stocks</h3>
            <StockTable rows={v.best} />
          </div>
          <div>
            <h3 className="ors-h3">Worst stocks</h3>
            <StockTable rows={v.worst} />
          </div>
        </div>
      </section>

      {v.stocks && (
        <section className="card">
          <div className="dash-card-head">
            <div>
              <h2>Every stock</h2>
              <p className="muted small">{TF_NAME[cur.timeframe]} · {v.label} · all {v.stocks.length} stocks, best first. Stocks with no trade in this test are not listed.</p>
            </div>
            <input className="ors-search" type="search" placeholder="Search a stock" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search a stock" />
          </div>
          <div className="ors-all">
            <StockTable rows={v.stocks.filter((r) => r.symbol.toLowerCase().includes(q.trim().toLowerCase()))} rank />
          </div>
        </section>
      )}
    </>
  );
}

function StockTable({ rows, rank = false }: { rows: StockRow[]; rank?: boolean }) {
  if (!rows.length) return <p className="muted small">—</p>;
  return (
    <table className="dash-signal-table">
      <thead><tr>{rank && <th>#</th>}<th>Stock</th><th>Trades</th><th>Win %</th><th>Net</th></tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.symbol}>{rank && <td className="muted">{i + 1}</td>}<td>{r.symbol}</td><td>{r.trades}</td><td>{pct(r.win_rate)}</td><td className={tone(r.net)}>{lakh(r.net)}</td></tr>
        ))}
      </tbody>
    </table>
  );
}
