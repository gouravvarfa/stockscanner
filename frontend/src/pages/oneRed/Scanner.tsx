import { useEffect, useMemo, useState } from "react";
import { useEodResult } from "../../hooks/useEodResult";
import { useChart } from "../../chart/ChartContext";
import { StockLogo } from "../../components/StockLogo";
import type { ChartSignalContext } from "../../chart/chartTypes";
import { NSE_HOLIDAYS, istToday } from "../../data/nseHolidays";
import { useOneRedLive, type Grade } from "../../context/OneRedLiveContext";

/**
 * One Red scanner (owner, 19 Dec 2026: "scanner me one red lao jaise ki bhot acha badi rally chal rahi ho or fir one
 * red aaye ... jaise abhi sunpharma ... pollymed ... wockpharma", then "strong sector", "isko dalo abb"). Every NSE stock
 * from the evening NSE bhavcopy (eod/one_red.json, built by the cloud EOD job) - nothing runs on the server.
 */

type Base = {
  symbol: string; close: number; change_pct: number; rsi: number | null; above_sma20: boolean; rise_20d_pct: number;
  turnover_cr: number; greens: number; rally_from: string; rally_pct: number; a_group: boolean; strong_sector: boolean;
  sector: string | null; fno?: boolean; leading_sector?: boolean; grade?: Grade;
  adx?: number | null; rally_vol?: number | null; ema10?: number | null;
};
type Signal = Base & {
  status: "new" | "waiting" | "triggered"; red_date: string; sessions_ago: number; red: [number, number, number, number];
  entry: number; stop: number; risk_pct: number; rsi_at_red: number | null; triggered_on: string | null; tf?: Tf;
  near?: Near[];
  live_today?: boolean;
};
type Tf = "1d" | "1w" | "1M";
type Watch = Base & { day_high: number; day_low: number; red_today?: boolean };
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

/** Stars (owner, 2026-12-23: "consolidate karne ke bad high todne ke bad ... 7 star", "all time high par aye toh 10
 * star"); sideways rallies (VBL) are hidden unless asked for. */
const GRADE: Record<Grade, { label: string; hint: string; rank: number }> = {
  // 10★ = a fresh trend (owner, 2026-12-24, after the 2021-2026 backtest: "isko 10 * me karna or pichle 10 star wale se hata dena")
  "10": { label: "10★ Fresh trend", hint: "ADX under 20 (the trend is just starting) and the rally came on 1.5x volume or more. Best backtest result: +0.33 R a trade over 719 trades, 2021-2026", rank: 0 },
  ath: { label: "All-time high", hint: "The rally closed above the stock's all-time high", rank: 1 },
  "7": { label: "7★ Early trend", hint: "Broke out of a tight 3-month base (also a 6-month high) and is still near the breakout", rank: 1 },
  support: { label: "★ RSI 40 + 20 MA support", hint: "A red candle at RSI 40 support on the 20-day average after a fresh bounce (like Polycab, Nov 2024)", rank: 1 },
  trend: { label: "", hint: "", rank: 2 },
  side: { label: "Choppy", hint: "No new 6-month high and below the 200-day average: a bounce in a choppy stock", rank: 3 },
};
/** A rally this big (%) is never hidden as sideways. Same value as BIG_RALLY in backend/api/live.py. */
export const BIG_RALLY = 10;
const gradeRank = (r: Base) => (r.grade ? GRADE[r.grade].rank : 2);
const byGrade = <T extends Base>(rows: T[]) => [...rows].sort((a, b) => gradeRank(a) - gradeRank(b));
function GradeTag({ g }: { g?: Grade }) {
  if (!g || g === "trend") return null;
  return <span className={`or-grade or-grade-${g}`} title={GRADE[g].hint}>{GRADE[g].label}</span>;
}

/** What the red candle sits near (owner, 2026-12-23: the four categories, "niche box me mark kardena ki 60 support hai"). */
type Near = "rsi40" | "breakout" | "rsi60" | "ma20";
const NEAR: Record<Near, { label: string; hint: string }> = {
  rsi40: { label: "RSI 40 support", hint: "RSI(14) between 38 and 46 at the red candle" },
  breakout: { label: "After breakout", hint: "The rally broke out of a base or above the all-time high" },
  rsi60: { label: "RSI 60 support", hint: "RSI(14) between 56 and 64 at the red candle" },
  ma20: { label: "At 20 MA", hint: "The red candle's low touched the 20-day average" },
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
/** The NSE trading day before `iso` (yyyy-mm-dd). */
export function prevTradingDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  do d.setUTCDate(d.getUTCDate() - 1);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6 || NSE_HOLIDAYS.has(d.toISOString().slice(0, 10)));
  return d.toISOString().slice(0, 10);
}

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
  return r.rally_pct + r.greens + (r.grade === "10" ? 20 : r.grade === "7" || r.grade === "ath" || r.grade === "support" ? 14 : 0) + (r.near?.length ?? 0) * 3 + (r.strong_sector ? 10 : r.leading_sector ? 5 : 0) + (r.a_group ? 3 : 0) + (r.fno ? 3 : 0)
    + (r.status === "new" ? 4 : 0) - Math.max(0, r.risk_pct - 5) * 2;
}
function bestReasons(r: Signal): string[] {
  const out = [`+${r.rally_pct}% rally, ${r.greens} greens`];
  if (r.grade && r.grade !== "trend" && r.grade !== "side") out.push(GRADE[r.grade].label);
  for (const n of r.near ?? []) if (n !== "breakout") out.push(NEAR[n].label);
  if (r.strong_sector) out.push("Strong sector"); else if (r.leading_sector) out.push("Leading sector");
  if (r.a_group) out.push("A Group");
  if (r.fno) out.push("F&O");
  out.push("New red")
  out.push(`${r.risk_pct.toFixed(1)}% risk`);
  return out;
}

/** The evening list with Angel One's red candles of the running (or just closed) session folded in (owner, 2026-12-21:
 * "one red angel one se leliya karo ... eod wala part hatado"): they join as New red, their rally stocks stay in the
 * rally list marked "Red today". */
export function mergeLiveOneRed(data: Payload & { data_as_of: string }, live: Pick<ReturnType<typeof useOneRedLive>, "forming" | "formingDay" | "formingFinal">,
  now = new Date()): { signals: Signal[]; watch: Watch[]; today: string | null } {
  // the session the live list belongs to: today in market hours, after the close the day that just ended
  const liveDay = live.formingDay ?? (live.forming.length ? now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : null);
  // red candles of a session the evening file already holds are in it (an app left open overnight still has them)
  if (!liveDay || liveDay <= data.data_as_of) return { signals: data.signals, watch: data.watch, today: null };
  const today = liveDay;
  const byWatch = new Map(data.watch.map((w) => [w.symbol, w]));
  const fresh: Signal[] = live.forming.flatMap((f) => {
    const w: Base = byWatch.get(f.symbol) ?? { symbol: f.symbol, close: f.ltp, change_pct: 0, rsi: null, above_sma20: false,
      rise_20d_pct: 0, turnover_cr: f.turnover_cr ?? 0, greens: f.greens ?? 0, rally_from: f.rally_from ?? today,
      rally_pct: f.rally_pct ?? 0, a_group: !!f.a_group, strong_sector: !!f.strong_sector, sector: f.sector ?? null,
      fno: f.fno, leading_sector: f.leading_sector, grade: f.grade };
    const tf = (f.tf ?? "1d") as Tf;
    return [{ ...w, close: f.ltp, greens: f.greens ?? w.greens, rally_pct: f.rally_pct ?? w.rally_pct, status: "new" as const,
      red_date: today, sessions_ago: 0, red: [f.open, f.high, f.low, f.ltp] as [number, number, number, number],
      entry: f.entry, stop: f.stop, risk_pct: f.risk_pct, rsi_at_red: null, triggered_on: null, tf, live_today: true }];
  });
  const todayKeys = new Set(fresh.map((r) => `${r.symbol}:${r.tf}`));
  const todaySyms = new Set(fresh.filter((r) => r.tf === "1d").map((r) => r.symbol));
  // the red candle of the last COMPLETED session stays New red while today's session runs - it is the one to buy
  // above today (owner, 2026-12-29, Laurus Labs red on 28 Dec shown as Waiting at 9:47: "one red kal aaya tha laurus
  // lab me ... isko abhi sahi karo"). Once today closes, today's reds are the newest and the older ones wait.
  const lastDone = live.formingFinal ? today : prevTradingDay(today);
  const behind = lastDone > data.data_as_of; // a session the evening file does not hold yet has closed
  const older = data.signals.filter((r) => !todayKeys.has(`${r.symbol}:${r.tf ?? "1d"}`)).map((r) =>
    (r.tf ?? "1d") === "1d" && r.status !== "triggered" && behind
      ? { ...r, status: "waiting" as const, sessions_ago: r.sessions_ago + 1 } : r);
  // the rally stays in its list too, marked, so every rally is still there (owner, 2026-12-24: "rallies toh lao sari")
  return { signals: [...fresh, ...older], watch: data.watch.map((w) => (todaySyms.has(w.symbol) ? { ...w, red_today: true } : w)), today };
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
  // "ese one red nhi chahiye" (VBL): sideways stocks are off by default; 7★ / 10★ only is one click
  const [trend, setTrend] = useState<"trend" | "7" | "10" | "all">("trend");

  const inMarket = (r: Base) => market === "all" || (market === "fno") === !!r.fno;
  const inSector = (r: Base) => sectors === "any" || (sectors === "strong" ? r.strong_sector
    : sectors === "leading" ? !!r.leading_sector : r.strong_sector || !!r.leading_sector);
  // a big rally always stays (owner, 2026-12-23: "badi rallies wale toh mat hatao"): only small sideways ones go
  const inTrend = (r: Base) => !r.grade || trend === "all" || (trend === "trend" ? r.grade !== "side" || r.rally_pct >= BIG_RALLY
    : trend === "7" ? r.grade === "7" || r.grade === "10" || r.grade === "ath" || r.grade === "support" : r.grade === "10");
  const pass = (r: Base) => inSector(r) && inTrend(r) && (!aGroup || r.a_group) && (r.grade === "support" || (r.rally_pct >= minRally && r.greens >= minGreens));
  const keep = (r: Base) => inMarket(r) && pass(r);
  const onTf = (r: Signal) => (r.tf ?? "1d") === tfPick;
  // owner, 2026-12-21: "one red angel one se leliya karo ... eod wala part hatado": today's red candles from Angel One
  // join the list as New red; yesterday's New reds move to Waiting; those rally stocks leave the running-rally list.
  const live = useOneRedLive();
  // the live list stays on while this page is open, even with the popups switched off (2026-12-29)
  const { watch: watchLive } = live;
  useEffect(() => watchLive(), [watchLive]);
  const merged = useMemo(() => (data ? mergeLiveOneRed(data, { forming: live.forming, formingDay: live.formingDay, formingFinal: live.formingFinal })
    : { signals: [] as Signal[], watch: [] as Watch[], today: null }), [data, live.forming, live.formingDay, live.formingFinal]);
  const marketCount = useMemo(() => {
    const c = { all: 0, fno: 0, equity: 0 };
    const rows: Base[] = [...merged.signals.filter(onTf), ...(tfPick === "1d" ? merged.watch : [])];
    for (const r of rows) if (pass(r)) { c.all++; c[r.fno ? "fno" : "equity"]++; }
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [merged, trend, sectors, aGroup, minRally, minGreens, tfPick]);
  const tfCount = useMemo(() => {
    const c = { "1d": 0, "1w": 0, "1M": 0 };
    for (const r of merged.signals) if (keep(r)) c[r.tf ?? "1d"]++;
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [merged, trend, sectors, aGroup, minRally, minGreens, market]);
  const signals = useMemo(() => byGrade(merged.signals.filter((r) => keep(r) && onTf(r))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [merged, trend, sectors, aGroup, minRally, minGreens, market, tfPick]);
  const fresh = signals.filter((r) => r.status !== "triggered");
  const broke = signals.filter((r) => r.status === "triggered");
  const freshNew = fresh.filter((r) => r.status === "new");
  const freshWait = fresh.filter((r) => r.status === "waiting");
  const best = signals.reduce<Signal | null>((b, r) => (bestScore(r) > (b ? bestScore(b) : -Infinity) ? r : b), null);
  // rallies are never hidden as choppy (owner, 2026-12-24: "rallies toh lao sari woh kyu hata di")
  const watch = useMemo(() => byGrade(merged.watch.filter((r) => inMarket(r) && inSector(r) && (!aGroup || r.a_group)
    && r.rally_pct >= minRally && r.greens >= minGreens)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [merged, trend, sectors, aGroup, minRally, minGreens, market]);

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
      {data.data_as_of < expectedDay() && (merged.today === expectedDay() && live.formingFinal ? (
        // the evening file is late (GitHub starts it hours late at times) but the day's red candles came from Angel One
        <div className="or-late" role="status">
          <b>The full evening update has not come in yet.</b> Today&apos;s new One Reds below are from Angel One&apos;s close;
          the star grades, weekly and monthly lists are still from {day(data.data_as_of)}.
        </div>
      ) : (
        <div className="or-stale" role="alert">
          <b>Today&apos;s update has not come in.</b> The scanner still shows data to {day(data.data_as_of)} {data.data_as_of.slice(0, 4)}.
          Please contact your developer once.
        </div>
      ))}
      <div className="card">
        <div className="dash-card-head">
          <h2 style={{ margin: 0 }}>One Red scanner</h2>
          <span className="muted small">Every NSE stock · daily, weekly and monthly candles · {merged.today ? (live.formingFinal ? `${day(merged.today)} close from Angel One` : `today live from Angel One (${day(merged.today)})`) : `to ${day(data.data_as_of)} ${data.data_as_of.slice(0, 4)}`} · live in market hours</span>
        </div>
        <p className="muted small" style={{ margin: "8px 0 0" }}>
          A big rally of {data.rules.min_greens} or more green candles in a row, then the first red candle. Buy above the red high, stop at the
          red low. Stocks trading at least ₹{data.rules.min_turnover_cr} crore a day. Filters are at the bottom of the page.
        </p>
        <LiveAlertsBar />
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
                  <span className="act-main logo-line"><span className="wk-logo"><StockLogo symbol={r.symbol} /></span>{r.symbol}{r.a_group && <span className="or-tag-a">A</span>}<GradeTag g={r.grade} />{r.red_today && <span className="or-red-today" title="Today's candle is red right now: it is also in New red above">Red today</span>}</span>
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
        <div className="or-filter-boxes">
            <div className="or-fbox"><span className="ors-row-label">Sectors</span>
            <span className="aw-seg" role="radiogroup" aria-label="Sectors">
              {([["both", "Strong + Leading"], ["strong", "Strong"], ["leading", "Leading"], ["any", "Any sector"]] as const).map(([v]) => v).map((v) => (
                <button key={String(v)} type="button" role="radio" aria-checked={sectors === v} className={sectors === v ? "active" : ""} onClick={() => setSectors(v)}>{SECTOR_LABEL[v]}</button>
              ))}
            </span>
            </div>
            <div className="or-fbox"><span className="ors-row-label">Trend (daily)</span>
            <span className="aw-seg or-wrap-seg" role="radiogroup" aria-label="Trend">
              {([["trend", "No choppy"], ["7", "Stars"], ["10", "10★"], ["all", "All"]] as const).map(([v, t]) => (
                <button key={v} type="button" role="radio" aria-checked={trend === v} className={trend === v ? "active" : ""} onClick={() => setTrend(v)}>{t}</button>
              ))}
            </span>
            </div>
            <div className="or-fbox"><span className="ors-row-label">Rally at least</span>
            <span className="aw-seg" role="radiogroup" aria-label="Rally at least">
              {[6, 10, 15, 20].map((v) => (
                <button key={String(v)} type="button" role="radio" aria-checked={minRally === v} className={minRally === v ? "active" : ""} onClick={() => setMinRally(v)}>{v}%</button>
              ))}
            </span>
            </div>
            <div className="or-fbox"><span className="ors-row-label">Green candles</span>
            <span className="aw-seg" role="radiogroup" aria-label="Green candles in the rally">
              {[3, 4, 5, 6].map((v) => (
                <button key={String(v)} type="button" role="radio" aria-checked={minGreens === v} className={minGreens === v ? "active" : ""} onClick={() => setMinGreens(v)}>{v}+</button>
              ))}
            </span>
            </div>
            <div className="or-fbox"><span className="ors-row-label">Group</span>
            <span>
              <button type="button" className={`ors-chip${aGroup ? " on" : ""}`} aria-pressed={aGroup} onClick={() => setAGroup(!aGroup)}>
                <span className="ors-check" aria-hidden="true">{aGroup ? "✓" : ""}</span>A Group only
              </button>
            </span>
            </div>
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
function LiveAlertsBar() {
  const live = useOneRedLive();
  const [perm, setPerm] = useState(() => (typeof Notification === "undefined" ? "unsupported" : Notification.permission));
  const text = !live.enabled ? (live.status === "live" ? "Popups off — the list still updates live" : "Off — no popups")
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
  // stock cards like Cup's strong-sector cards (owner, 2026-12-21: "live stretegies me one red me value buy me esa hi karo")
  const live = useOneRedLive();
  if (rows.length === 0) return <p className="muted ls-none">{empty}</p>;
  return (
    <div className="cup-strong-grid ls-grid">
      {rows.map((r) => {
        const trig = live.triggers[`${r.symbol}:${r.tf ?? "1d"}`];
        const q = live.quotes[r.symbol];
        return (
          <div key={`${r.symbol}-${r.tf ?? "1d"}`} role="button" tabIndex={0} className="cup-strong-card ls-card-stock" title="Open the chart"
            onClick={(e) => { if (!(e.target as HTMLElement).closest("button")) onChart(r); }}
            onKeyDown={(e) => { if (e.key === "Enter") onChart(r); }}>
            <span className="vb-best-top">
              <span className="wk-logo"><StockLogo symbol={r.symbol} /></span>
              <span className="vb-best-name"><b>{r.symbol}{r.fno && <span className="or-tag-a" title="F&O stock">F&O</span>}{r.a_group && <span className="or-tag-a" title="A Group">A</span>}</b><small>{r.sector ?? ""}</small></span>
            </span>
            <span className="ls-card-tags">
              <span className={`or-status or-status-${r.status}`} title={STATUS[r.status].hint}>{STATUS[r.status].label}</span>
              <GradeTag g={r.grade} />
              {r.live_today && <span className="ls-since ls-since-new">Today · live</span>}
              {r.status === "waiting" && <span className="muted small">{r.sessions_ago} {UNIT[r.tf ?? "1d"]}{r.sessions_ago > 1 ? "s" : ""} ago</span>}
              {trig && r.status !== "triggered" && <span className="or-live-hit">Triggered {trig.at.slice(0, 5)}</span>}
            </span>
            <span className="ls-card-price"><span className="muted">Entry above</span><b>{price(r.entry)}</b></span>
            {r.status !== "triggered" && q != null && (
              <span className={`small ${q >= r.entry ? "or-live-up" : "muted"}`}>Live {price(q)}{q < r.entry ? ` · ${((r.entry / q - 1) * 100).toFixed(1)}% away` : ""}</span>
            )}
            <span className="ls-card-rsi"><span>Stop <b>{price(r.stop)}</b></span><span>Risk <b>{r.risk_pct.toFixed(1)}%</b></span><span>Rally <b>+{r.rally_pct}%</b></span></span>
            {r.grade === "10" && (
              <span className="or-ten-rule" title="The way the 10★ backtest was traded">
                10★ way: buy on a <b>close</b> above {price(r.red[1])} · exit on a close below the 10 EMA{r.ema10 ? ` (${price(r.ema10)} now)` : ""} · stop {price(r.stop)}
              </span>
            )}
            {!!r.near?.length && (
              <span className="or-near">{r.near.map((n) => <span key={n} title={NEAR[n].hint}>✓ {NEAR[n].label}</span>)}</span>
            )}
            <span className="ls-card-price small"><span className="muted">{redLabel(r)} · {r.greens} greens</span>
              <button type="button" className="ors-link" onClick={() => onBacktest(r.symbol)}>Backtest</button></span>
          </div>
        );
      })}
    </div>
  );
}
