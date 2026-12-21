import { isFno } from "../../components/MarketTabs";
import { useMemo, useState } from "react";
import { useChart } from "../../chart/ChartContext";
import { StockLogo } from "../../components/StockLogo";

/**
 * Monthly RSI support (2026-11-23): every NSE stock whose monthly RSI sits in the 38-45 zone around 40 (the first Value
 * Buy rule alone, like a Chartink "monthly RSI near 40" screen), with the daily pullback inside the last up-swing. A
 * stock whose deepest pullback reached the 78.6% Fibonacci zone (74-82%) without breaking the swing low gets the
 * 78% tag - the user's PFC / REC setup.
 */
export type Retracement = {
  pct: number; deepest_pct: number; swing_high: number; swing_high_date: string; swing_low: number; swing_low_date: string;
  level_786: number; fib78: boolean;
};
export type VbMode = "all" | "drives" | "strong" | "value" | "support";
export const sectorIs = (r: SupportRow, st: "strong" | "value") => (r.sectors ?? []).some((x) => x.status === st);
export const inMode = (r: SupportRow, mode: VbMode) =>
  mode === "drives" ? hasDrives(r) : mode === "strong" ? sectorIs(r, "strong") : mode === "value" ? sectorIs(r, "value") : true;

export type Drives = { count: number; lows: { date: string; price: number }[] };
const inRange = (d: Drives | null | undefined) => !!d && d.count >= 3 && d.count <= 5;
export const hasDrives = (r: SupportRow) => inRange(r.drives?.daily) || inRange(r.drives?.weekly);
/** The user's best setup (2026-11-23): 3, 4 or 5 falling drives on the DAILY chart and the 78.6% daily pullback. */
export const isBest = (r: SupportRow) => inRange(r.drives?.daily) && !!r.retracement?.fib78;

export type SupportRow = {
  symbol: string; company_name: string; price: number; daily_rsi: number | null; weekly_rsi: number | null; monthly_rsi: number | null;
  conditions: Record<string, boolean>; value_buy: boolean; retracement: Retracement | null;
  month_open?: number; month_change_pct?: number;
  drives?: { daily: Drives | null; weekly: Drives | null };
  sectors?: { key: string; label: string; status: "strong" | "value" }[];
};

const num = (v: number | null | undefined, d = 1) => (v == null ? "—" : v.toFixed(d));

/** Opens a row's chart: Bollinger on, drive arrows, Fibonacci when there is a real 78% pullback. */
export function openRowChart(openChart: ReturnType<typeof useChart>["openChart"], r: SupportRow) {
  openChart(r.symbol, { strategy: "Value Buy", monthly_rsi: r.monthly_rsi, daily_rsi: r.daily_rsi, weekly_rsi: r.weekly_rsi, signal_date: null, indicators: { rsi: true, bollinger: true }, fibonacci: r.retracement ? {
                      levels: r.retracement.fib78,
                      low: r.retracement.swing_low, high: r.retracement.swing_high, low_date: r.retracement.swing_low_date, high_date: r.retracement.swing_high_date,
                      drive_dates: inRange(r.drives?.daily) ? r.drives!.daily!.lows.slice(-r.drives!.daily!.count).map((l) => l.date) : [],
                    } : null });
}

export function SupportZoneCard({ rows, strongMap, strongOnly, query, mode = "support" }: {
  rows: SupportRow[]; strongMap: Record<string, string>; strongOnly: boolean; query: string; mode?: VbMode;
}) {
  const { openChart } = useChart();
  // Drives view: the 78% pullback is a bonus, not a requirement (user) - so it starts unticked there
  // Value Buy is the monthly 40 support only (user, 2026-11-23): the daily 78% pullback is an extra tag, not a filter
  const [only78, setOnly78] = useState(false);
  const [onlyBest, setOnlyBest] = useState(false);
  const base = rows.filter((r) => inMode(r, mode));
  const list = useMemo(() => {
    const q = query.trim().toUpperCase();
    return base
      .filter((r) => (!strongOnly || strongMap[r.symbol]) && (!only78 || r.retracement?.fib78) && (!onlyBest || isBest(r)) && (!q || r.symbol.includes(q)))
      .sort((a, b) => Number(isBest(b)) - Number(isBest(a)) || Number(!!b.retracement?.fib78) - Number(!!a.retracement?.fib78) || (a.monthly_rsi ?? 99) - (b.monthly_rsi ?? 99));
  }, [base, strongMap, strongOnly, only78, onlyBest, query]);
  const count78 = base.filter((r) => (!strongOnly || strongMap[r.symbol]) && r.retracement?.fib78).length;

  return (
    <>
      <div className="sz-bar">
        <label className="sz-only">
          <input type="checkbox" checked={only78} onChange={(e) => setOnly78(e.target.checked)} />
          Only the 78% pullback <b>{count78}</b>
        </label>
        {(
          <label className="sz-only sz-only-best">
            <input type="checkbox" checked={onlyBest} onChange={(e) => setOnlyBest(e.target.checked)} />
            ★ Best only <b>{base.filter((r) => (!strongOnly || strongMap[r.symbol]) && isBest(r)).length}</b>
          </label>
        )}
        {mode === "drives" && <span className="sz-note">3, 4 or 5 falling drives on the daily or weekly chart — each low below the last, with a bounce between</span>}
        <span className="muted small">Value Buy = monthly RSI 38–45 with this month's candle (support at 40) and this month's candle green. Extra tags: daily 78% pullback (last swing low → high), daily drives, ★ Best = 3–5 daily drives + 78%</span>
      </div>
      {list.length === 0 ? (
        <p className="muted" style={{ marginBottom: 0 }}>{only78 ? "No stock with a 78% pullback in this list right now — untick to see every support-zone stock." : "No stock matches."}</p>
      ) : (
        <div className="cup-strong-grid ls-grid">
          {list.map((r) => {
            const ret = r.retracement;
            const drives = (["daily", "weekly"] as const).filter((tf) => inRange(r.drives?.[tf]));
            return (
              <button key={r.symbol} type="button" className="cup-strong-card ls-card-stock" title="Open the chart" onClick={() => openRowChart(openChart, r)}>
                <span className="vb-best-top">
                  <span className="wk-logo"><StockLogo symbol={r.symbol} /></span>
                  <span className="vb-best-name"><b>{r.symbol}{isFno(r.symbol) && <span className="or-tag-a" title="F&O stock">F&O</span>}</b><small>{r.company_name}</small></span>
                </span>
                <span className="ls-card-tags">
                  {r.value_buy && <span className="chip chip-pass">Value Buy</span>}
                  {isBest(r) && <span className="sz-best" title="3-5 daily drives + the 78.6% daily pullback">★ Best</span>}
                  {ret?.fib78 && <span className="sz-78">78%</span>}
                  {drives.map((tf) => <span key={tf} className="ls-since ls-since-old">{r.drives![tf]!.count} drives {tf}</span>)}
                </span>
                <span className="ls-card-price"><b>₹{num(r.price, 2)}</b>
                  <span className="muted">{ret ? (ret.deepest_pct > 100 ? "swing low broken" : `${num(ret.deepest_pct, 0)}% pullback`) : ""}</span></span>
                <span className="ls-card-rsi"><span>Monthly RSI <b>{num(r.monthly_rsi)}</b></span>
                  {r.month_change_pct != null && <span className="wk-up">month +{num(r.month_change_pct)}%</span>}</span>
                {(strongMap[r.symbol] || (r.sectors ?? []).length > 0) && (
                  <span className="ls-card-tags">
                    {strongMap[r.symbol] && <span className="vb-sector">{strongMap[r.symbol]}</span>}
                    {(r.sectors ?? []).map((sc) => <span key={sc.key} className={`vb-sec vb-sec-${sc.status}`}>{sc.label}{sc.status === "strong" ? " · Strong" : " · 40"}</span>)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
