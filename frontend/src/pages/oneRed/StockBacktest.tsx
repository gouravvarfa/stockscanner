import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { EquitySearchBox } from "../topBottom/EquitySearchBox";
import { OneRedChart } from "./OneRedChart";
import {
  oneRedStockApi, stockTradesCsv, type RsiRule, type RsiTf, type StockResult, type StockRunTable, type StockTf, type StockTrade,
} from "../../services/oneRedApi";

/**
 * One Red backtest on one stock (owner, 19 Dec 2026: "mujhe backtesting banana hai iska ... stock ko search karke ...
 * top bottom hai gfs hai like that"). Pick a stock and every timeframe is tested at once ("one red me stock me bhi sare
 * time frame ka ho"); any number of RSI rules of any timeframe ("kisi bhi time frame me manualy rsi add kar sake ...
 * weekly 60 ke uppar ... monthly bhi"). Real Angel One candles; Rs 1 crore at 1% risk. Historical only.
 */

const TFS: { id: StockTf; label: string }[] = [
  { id: "5m", label: "5 minute" }, { id: "15m", label: "15 minute" }, { id: "30m", label: "30 minute" },
  { id: "1h", label: "1 hour" }, { id: "1d", label: "Daily" }, { id: "1w", label: "Weekly" },
];
const RSI_TFS: { id: RsiTf; label: string }[] = [{ id: "same", label: "Chart timeframe" }, ...TFS, { id: "1M", label: "Monthly" }];
const QUICK_RSI: { label: string; rule: RsiRule }[] = [
  { label: "RSI 58-65", rule: { timeframe: "same", low: 58, high: 65 } },
  { label: "RSI 38-45", rule: { timeframe: "same", low: 38, high: 45 } },
  { label: "Weekly above 60", rule: { timeframe: "1w", low: 60, high: 100 } },
  { label: "Monthly above 50", rule: { timeframe: "1M", low: 50, high: 100 } },
];
const MIN_STOP: Record<StockTf, number> = { "5m": 0.3, "15m": 0.4, "30m": 0.5, "1h": 0.6, "1d": 2, "1w": 4 };
const INDEXES = ["NIFTY", "BANKNIFTY"];
const CHARGE_NAME: Record<string, string> = { futures: "Futures costs (brokerage, STT, exchange, stamp, GST)",  stt: "STT", exchange: "Exchange", gst: "GST", stamp: "Stamp duty", brokerage: "Brokerage", sebi: "SEBI", dp: "DP (depository)" };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const tfLabel = (tf: string) => RSI_TFS.find((t) => t.id === tf)?.label ?? tf;
const daily = (tf: StockTf) => tf === "1d" || tf === "1w";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return iso(d); };
const rs = (v: number | null | undefined) => (v == null ? "—" : `${v < 0 ? "-" : ""}₹${Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`);
const pnl = (v: number | null | undefined) => (v == null || v === 0 ? undefined : v > 0 ? "var(--success)" : "var(--danger)");
const pct = (v: number | null | undefined) => (v == null ? "—" : `${v.toFixed(1)}%`);
const when = (s: string | null, tf: StockTf) => {
  if (!s) return "—";
  const day = `${Number(s.slice(8, 10))} ${MON[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
  return daily(tf) ? day : `${day} ${s.slice(11, 16)}`;
};
const REASON: Record<string, string> = { TARGET: "Target (2R)", STOP: "Stop", TRAIL: "Trailed stop", "15:15 EXIT": "15:15 square-off", OPEN_AT_END: "Open at end" };
const ruleText = (r: RsiRule) => `${r.timeframe === "same" ? "RSI" : `${tfLabel(r.timeframe)} RSI`} ${r.high >= 100 ? `above ${r.low}` : r.low <= 0 ? `below ${r.high}` : `${r.low}-${r.high}`}`;

/** The "Backtest a stock" tab of the One Red page (owner: "one red alag hi karo ek side bar me"). */
export function OneRedStockBacktest() {
  const [params, setParams] = useSearchParams();
  const symbol = params.get("symbol") ?? "";
  const tf = (params.get("tf") as StockTf) || "15m";
  const fromDate = params.get("from") ?? "";  // blank = the full history of each timeframe
  const toDate = params.get("to") ?? yesterday();
  const setParam = (k: string, v: string) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });

  // which timeframes to test (owner, 19 Dec 2026: "stocks me time frame toh lao ki konse time frame par test karna hai")
  const [tfs, setTfs] = useState<StockTf[]>(TFS.map((t) => t.id));
  const [rules, setRules] = useState<RsiRule[]>([]);
  const [sma, setSma] = useState(false);
  const [minStopOn, setMinStopOn] = useState(false);
  const [minStop, setMinStop] = useState<Record<StockTf, number>>(MIN_STOP);
  const [max3, setMax3] = useState(false);
  const [zones, setZones] = useState(false);
  // the 10-star way (owner, 2026-12-24): enter on a close above the red high, exit after a close below the 10 EMA
  const [entryClose, setEntryClose] = useState(false);
  const [exitEma, setExitEma] = useState(false);
  const [slip, setSlip] = useState(0.05);
  // capital and risk of your own (owner, 19 Dec 2026: "capital hmm khud dale toh"); default Rs 1 crore at 1%
  const [capital, setCapital] = useState(1e7);
  const [riskPct, setRiskPct] = useState(1);
  const badMoney = !(capital >= 10000) || !(riskPct > 0 && riskPct <= 10);
  // Nifty / Bank Nifty: the index One Red rules by default (owner, 19 Dec 2026: "isme bhi one red wagera add karo same tab")
  const isIndex = INDEXES.includes(symbol);
  const [indexRules, setIndexRules] = useState(true);
  const [idxSlip, setIdxSlip] = useState(2);
  const rulesMode: "trail" | "index" = isIndex && indexRules ? "index" : "trail";
  // greens before the red (owner, 19 Dec 2026: "one green two green wala do option filter me"); null = the rules' own
  const [greensPick, setGreensPick] = useState<number | null>(null);
  const greens = greensPick ?? (rulesMode === "index" ? 2 : 1);

  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [table, setTable] = useState<StockRunTable | null>(null);
  const [result, setResult] = useState<StockResult | null>(null);
  const [loadingTf, setLoadingTf] = useState(false);
  const [show, setShow] = useState<"all" | "win" | "loss">("all");
  const [focus, setFocus] = useState<StockTrade | null>(null);
  const chartBox = useRef<HTMLDivElement>(null);
  useEffect(() => { setFocus(null); }, [result]);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const invalidRange = !!fromDate && fromDate > toDate;
  const badRule = rules.some((r) => !(r.low <= r.high) || r.low < 0 || r.high > 100);
  const busy = progress !== null;

  // Runs only when Run Backtest is pressed (owner, 19 Dec 2026: "jab tak run nhi kare run nhi hona chahiye"). After a
  // run, a changed stock, date, filter or RSI rule is flagged so the shown result is never mistaken for the new settings.
  const running = useRef(false);
  const settingsKey = JSON.stringify([symbol, fromDate, toDate, tfs, rulesMode, idxSlip, greens, capital, riskPct, rules, sma, minStopOn, minStop, max3, zones, slip, entryClose, exitEma]);
  const [ranKey, setRanKey] = useState<string | null>(null);
  const changed = table !== null && ranKey !== settingsKey;

  async function run() {
    if (running.current) return;
    running.current = true;
    const key = settingsKey;
    setError(null); setProgress(`Loading ${symbol} history…`);
    try {
      const start = () => oneRedStockApi.start(symbol, fromDate || null, toDate, {
        timeframes: tfs, rsi_rules: rules, above_sma20: sma, min_stop: minStopOn, min_stop_pcts: minStop, max_per_day: max3 ? 3 : null,
        time_zones: zones, capital, risk_pct: riskPct, slippage_pct: slip, rules: rulesMode, index_slippage: idxSlip, min_greens: greens, entry_close: entryClose, exit_ema10: exitEma,
      });
      // One backtest at a time on the server: if another is still running (e.g. before a page refresh), wait for it
      // instead of failing ("backtest could not run kyu bta raha", 19 Dec 2026).
      let job: Awaited<ReturnType<typeof start>> | null = null;
      for (let tries = 0; !job; tries++) {
        try {
          job = await start();
        } catch (e) {
          const busyServer = e instanceof Error && e.message.includes("already in progress");
          if (!busyServer || tries >= 120 || !alive.current) throw e;
          setProgress("Another backtest is still running on the server — this one starts as soon as it ends…");
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
      for (;;) {
        await new Promise((r) => setTimeout(r, 1500));
        if (!alive.current) return;
        const j = await oneRedStockApi.job(job.id).catch((e: unknown) => {
          if (e instanceof Error && e.message.includes("unknown run")) {
            throw new Error("The server restarted during the run (it was updated, or ran out of memory), so this run was lost. Press Run Backtest again.");
          }
          throw e;
        });
        if (j.state === "error") throw new Error(j.error ?? "The backtest failed");
        if (j.state === "done") {
          const t = await oneRedStockApi.table(job.id);
          setTable(t);
          setJobId(job.id);
          if (!t.runs.some((r) => r.timeframe === tf) && t.runs[0]) setParam("tf", t.runs[0].timeframe);
          setRanKey(key);
          break;
        }
        setProgress(j.phase === "testing" ? "Testing every timeframe…" : `Loading ${symbol} ${j.label ? `${j.label} candles` : "history"}… ${j.done} of ${j.total || "…"}`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      running.current = false;
      if (alive.current) setProgress(null);
    }
  }

  // the timeframe opened below the table: trades, chart, halves, years
  useEffect(() => {
    if (!jobId) return;
    let stop = false;
    setLoadingTf(true);
    oneRedStockApi.result(jobId, tf)
      .then((r) => { if (!stop) setResult(r); })
      .catch(() => { if (!stop) setResult(null); })
      .finally(() => { if (!stop) setLoadingTf(false); });
    return () => { stop = true; };
  }, [jobId, tf]);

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
  const chips: [string, boolean, (v: boolean) => void][] = [
    ["(b) Red candle above the 20 SMA", sma, setSma],
    ["(c) Minimum stop size", minStopOn, setMinStopOn],
    ["(d) Max 3 trades a day", max3, setMax3],
    ["(e) Entries 09:30-11:30 and 13:30-15:15 (intraday)", zones, setZones],
    ["(f) 10★ entry: on a close above the red high", entryClose, setEntryClose],
    ["(g) 10★ exit: after a close below the 10 EMA", exitEma, setExitEma],
  ];
  const setRule = (i: number, patch: Partial<RsiRule>) => setRules((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const best = table?.runs.filter((r) => r.summary && r.summary.trades > 0).sort((a, b) => b.summary!.net - a.summary!.net)[0];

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
          <li><b>Intraday (5 minute to 1 hour)</b> - no new setup or entry after 15:00; an open trade is closed at 15:15. Daily and weekly trades carry over.</li>
          <li><b>RSI rules</b> - RSI(14) of the chosen timeframe at the red candle&apos;s close. A higher timeframe uses its candle as it stood at that moment (a weekly RSI on a 15 minute chart is the live weekly RSI), so nothing from the future is used.</li>
          <li><b>Nifty 50 / Bank Nifty</b> - &quot;Index One Red&quot; (default): 2 or more greens, then a red; stop at its low, target 2R; lots = 1% risk ÷ (risk points × lot size), capped by 12% margin; futures costs and slippage in points; intraday trades are walked on 1-minute candles, so entry, stop and target come in their real order. &quot;Stock One Red&quot; runs the rules above on the index instead.</li>
          <li><b>Size</b> - quantity = (capital × risk %) ÷ (entry − stop), but never more than the capital in shares. Capital and risk % are yours to set (default ₹1 crore at 1%).</li>
          <li><b>Costs</b> - brokerage, STT, exchange, SEBI, stamp duty and GST (intraday rates up to 1 hour, delivery for daily and weekly), plus slippage on both sides.</li>
        </ul>
      </details>

      <div className="card">
        <div className="run-row">
          <div className="tb-config-grid">
            <EquitySearchBox selected={symbol} onSelect={(v) => setParam("symbol", v)} />
            {/* the index backtest is merged in here (owner, 19 Dec 2026: "usse stock wale me merge kardo") */}
            <div className="tb-field">
              <label>Or an index</label>
              <div className="or-index-pick">
                {["NIFTY", "BANKNIFTY"].map((x) => (
                  <button key={x} type="button" className={`ors-chip${symbol === x ? " on" : ""}`} aria-pressed={symbol === x} onClick={() => setParam("symbol", x)}>
                    {x === "NIFTY" ? "Nifty 50" : "Bank Nifty"}
                  </button>
                ))}
              </div>
            </div>
            <div className="tb-field">
              <label>From Date {!fromDate && <span className="muted">(blank = full history)</span>}<input type="date" value={fromDate} max={toDate} onChange={(e) => setParam("from", e.target.value)} /></label>
            </div>
            <div className="tb-field">
              <label>To Date<input type="date" value={toDate} max={yesterday()} onChange={(e) => setParam("to", e.target.value)} /></label>
            </div>
          </div>
          <div className="tb-actions">
            <button type="button" className="tb-btn tb-btn-primary" onClick={run} disabled={busy || !symbol.trim() || invalidRange || badRule || badMoney || tfs.length === 0}>
              {busy && <span className="tb-spinner" aria-hidden="true" />}
              {busy ? "Running…" : table ? "Run again" : "Run Backtest"}
            </button>
            {result && <button type="button" className="tb-btn tb-btn-secondary" onClick={downloadCsv}>Export {tfLabel(result.timeframe)} trades (CSV)</button>}
            {invalidRange && <span className="tb-config-hint">From Date must not be after To Date.</span>}
            {changed && !busy && <span className="or-changed">Settings changed — press Run again to update the result.</span>}
          </div>
        </div>

        <div className="ors-filters ors-filters-run">
          <span className="ors-filters-label">Capital</span>
          <label className="ors-inline">₹
            <input className="or-money" type="number" min={10000} step={100000} value={capital} onChange={(e) => setCapital(Number(e.target.value))} aria-label="Capital in rupees" />
            <span className="muted">{capital >= 10000 ? `₹${capital.toLocaleString("en-IN")}` : "at least ₹10,000"}</span>
          </label>
          <label className="ors-inline">Risk a trade
            <input type="number" min={0.1} max={10} step={0.1} value={riskPct} onChange={(e) => setRiskPct(Number(e.target.value))} aria-label="Risk per trade in percent" />%
            <span className="muted">{riskPct > 0 && riskPct <= 10 ? `= ₹${Math.round(capital * riskPct / 100).toLocaleString("en-IN")}` : "0.1 to 10"}</span>
          </label>
        </div>

        {isIndex && (
          <div className="ors-filters ors-filters-run">
            <span className="ors-filters-label">Rules</span>
            <div className="aw-seg" role="tablist" aria-label="Rules" style={{ marginBottom: 0 }}>
              <button type="button" role="tab" aria-selected={indexRules} className={indexRules ? "active" : ""} onClick={() => setIndexRules(true)}>Index One Red</button>
              <button type="button" role="tab" aria-selected={!indexRules} className={!indexRules ? "active" : ""} onClick={() => setIndexRules(false)}>Stock One Red</button>
            </div>
            <span className="muted small">
              {indexRules
                ? "Green candles, then a red; stop at its low, target 2R; futures lots on 12% margin, futures costs, slippage in points; walked minute by minute."
                : "Green candles, then a red; stop at its low, trail 1.5R, 2R, 3R…; sized like a stock (never more than the capital), stock costs."}
            </span>
          </div>
        )}

        <div className="ors-filters ors-filters-run">
          <span className="ors-filters-label">Timeframes</span>
          {TFS.map((t) => {
            const on = tfs.includes(t.id);
            return (
              <button key={t.id} type="button" className={`ors-chip${on ? " on" : ""}`} aria-pressed={on}
                onClick={() => setTfs((cur) => (on ? cur.filter((x) => x !== t.id) : TFS.map((x) => x.id).filter((x) => x === t.id || cur.includes(x))))}>
                <span className="ors-check" aria-hidden="true">{on ? "✓" : ""}</span>{t.label}
              </button>
            );
          })}
          <button type="button" className="ors-link" onClick={() => setTfs(tfs.length === TFS.length ? [] : TFS.map((t) => t.id))}>
            {tfs.length === TFS.length ? "Clear" : "All"}
          </button>
          {tfs.length === 0 && <span className="tb-config-hint" style={{ margin: 0 }}>Pick at least one timeframe.</span>}
        </div>

        {/* RSI rules (owner, 19 Dec 2026: "add rsi k frontend sahi kro"): quick picks, then one tidy line per rule */}
        <div className="or-rsi-box">
          <div className="or-rsi-head">
            <span className="ors-filters-label">RSI (14)</span>
            <span className="or-rsi-quick">
              {QUICK_RSI.map((q) => {
                const on = rules.some((r) => r.timeframe === q.rule.timeframe && r.low === q.rule.low && r.high === q.rule.high);
                return (
                  <button key={q.label} type="button" className={`ors-chip${on ? " on" : ""}`} aria-pressed={on}
                    onClick={() => setRules((rs) => (on ? rs.filter((r) => !(r.timeframe === q.rule.timeframe && r.low === q.rule.low && r.high === q.rule.high)) : [...rs, { ...q.rule }]))}>
                    <span className="ors-check" aria-hidden="true">{on ? "✓" : ""}</span>{q.label}
                  </button>
                );
              })}
            </span>
          </div>
          {rules.length === 0 ? (
            <p className="muted small" style={{ margin: "10px 0 0" }}>No RSI rule — every red candle counts. Pick one above or add your own.</p>
          ) : (
            <div className="or-rsi-list">
              {rules.map((r, i) => {
                const bad = !(r.low <= r.high) || r.low < 0 || r.high > 100;
                return (
                  <div className={`or-rsi-rule${bad ? " bad" : ""}`} key={i}>
                    <span className="or-rsi-n">{i + 1}</span>
                    <label className="or-rsi-f">Timeframe
                      <select value={r.timeframe} onChange={(e) => setRule(i, { timeframe: e.target.value as RsiTf })}>
                        {RSI_TFS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                      </select>
                    </label>
                    <label className="or-rsi-f">RSI from
                      <input type="number" min={0} max={100} step={1} value={r.low} onChange={(e) => setRule(i, { low: Number(e.target.value) })} />
                    </label>
                    <label className="or-rsi-f">to
                      <input type="number" min={0} max={100} step={1} value={r.high} onChange={(e) => setRule(i, { high: Number(e.target.value) })} />
                    </label>
                    <span className="or-rsi-say">{bad ? "From must be 0-100 and not above To" : ruleText(r)}</span>
                    <button type="button" className="or-rsi-x" onClick={() => setRules((rs) => rs.filter((_, k) => k !== i))} aria-label={`Remove RSI rule ${i + 1}`} title="Remove">×</button>
                  </div>
                );
              })}
            </div>
          )}
          {rules.length < 6 && (
            <button type="button" className="or-rsi-add" onClick={() => setRules((rs) => [...rs, { timeframe: "1w", low: 60, high: 100 }])}>
              + Add RSI rule
            </button>
          )}
          {rules.length > 1 && <p className="muted small" style={{ margin: "8px 0 0" }}>A trade needs every rule to hold at the red candle.</p>}
        </div>

        <div className="ors-filters ors-filters-run">
          <span className="ors-filters-label">Filters</span>
          <span className="ors-inline">Greens before the red
            <span className="aw-seg or-greens" role="radiogroup" aria-label="Green candles before the red">
              {([1, 2, 3, 4, 5, 6] as const).map((g) => (
                <button key={g} type="button" role="radio" aria-checked={greens === g} className={greens === g ? "active" : ""} onClick={() => setGreensPick(g)}
                  title={g === 1 ? "1 or more green candles, then the red" : `${g} or more green candles in a row, then the red`}>
                  {g}+
                </button>
              ))}
            </span>
          </span>
          {chips.map(([label, on, set]) => (
            <button key={label} type="button" className={`ors-chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => set(!on)}>
              <span className="ors-check" aria-hidden="true">{on ? "✓" : ""}</span>{label}
            </button>
          ))}
          {minStopOn && (
            <label className="ors-inline">{tfLabel(tf)} stop at least
              <input type="number" min={0.05} max={20} step={0.05} value={minStop[tf]} onChange={(e) => setMinStop((m) => ({ ...m, [tf]: Number(e.target.value) }))} />% of price
            </label>
          )}
          {rulesMode === "index" ? (
            <label className="ors-inline ors-slip">Slippage
              <input type="number" min={0} max={50} step={0.5} value={idxSlip} onChange={(e) => setIdxSlip(Number(e.target.value))} />points each side
            </label>
          ) : (
            <label className="ors-inline ors-slip">Slippage
              <input type="number" min={0} max={2} step={0.01} value={slip} onChange={(e) => setSlip(Number(e.target.value))} />% each side
            </label>
          )}
        </div>
        {progress && <p className="or-progress"><span className="tb-spinner" aria-hidden="true" /> {progress}</p>}
      </div>

      {error && !busy && (
        <div className="card state-block">
          <div className="state-title">Backtest could not run</div>
          <div className="state-subtitle">{error}</div>
        </div>
      )}

      {!table && !busy && !error && (
        <div className="card state-block">
          <div className="state-title">{symbol ? `Press Run Backtest for ${symbol}` : "Search a stock"}</div>
          <div className="state-subtitle">Pick a stock, set the RSI rules and filters you want, then press Run Backtest. The chosen timeframes are tested over the full history: 3 years of 5 minute to 1 hour candles, 15 years of daily and weekly. The first run of a stock takes about 2 minutes to load its candles; after that a change runs in seconds.</div>
        </div>
      )}

      {table && (
        <div className={busy ? "or-stale" : undefined}>
          <div className="card">
            <div className="dash-card-head">
              <h2 style={{ margin: 0 }}>{table.symbol} · {table.runs.length === 1 ? tfLabel(table.runs[0].timeframe) : table.runs.length === TFS.length ? "every timeframe" : `${table.runs.length} timeframes`}</h2>
              {table.params?.rsi_rules?.length > 0 && <span className="muted small">{table.params.rsi_rules.map(ruleText).join(" · ")}</span>}
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Timeframe</th><th>Period</th><th className="num-cell">Trades</th><th className="num-cell">Win %</th><th className="num-cell">Avg R</th>
                    <th className="num-cell">Gross</th><th className="num-cell">Costs</th><th className="num-cell">Net P&amp;L</th><th className="num-cell">Max drawdown</th>
                  </tr>
                </thead>
                <tbody>
                  {table.runs.map((r) => {
                    const m = r.summary;
                    return (
                      <tr key={r.timeframe} className={`or-row-click${r.timeframe === tf ? " or-row-now" : ""}`} title="Open this timeframe" onClick={() => setParam("tf", r.timeframe)}>
                        <td>{tfLabel(r.timeframe)}{best?.timeframe === r.timeframe && <span className="or-best">best</span>}</td>
                        <td className="muted">{r.from ? `${when(r.from, "1d")} – ${when(r.to ?? null, "1d")}` : "—"}</td>
                        {m ? (
                          <>
                            <td className="num-cell">{m.trades}</td><td className="num-cell">{pct(m.win_rate)}</td>
                            <td className="num-cell">{m.avg_r == null ? "—" : m.avg_r.toFixed(2)}</td>
                            <td className="num-cell" style={{ color: pnl(m.gross) }}>{rs(m.gross)}</td>
                            <td className="num-cell">{rs(m.charges + m.slippage)}</td>
                            <td className="num-cell" style={{ color: pnl(m.net) }}>{rs(m.net)}</td>
                            <td className="num-cell">{rs(m.max_drawdown)}</td>
                          </>
                        ) : <td colSpan={7} className="muted">{r.error ?? "—"}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="tb-config-hint" style={{ marginBottom: 0 }}>Click a timeframe to see its trades and chart below.</p>
          </div>

          {loadingTf && !result && <p className="or-progress"><span className="tb-spinner" aria-hidden="true" /> Opening {tfLabel(tf)}…</p>}
          {result && s && (
        <div className={loadingTf ? "or-stale" : undefined}>
          <div className="card">
            <h2 style={{ marginTop: 0 }}>
              {result.symbol} · {tfLabel(result.timeframe)} · {when(result.from, "1d")} – {when(result.to, "1d")}
              {result.rules === "index" && <span className="muted small"> · Index One Red, lot {result.lot_size}</span>}
            </h2>
            <div className="tb-summary-grid">
              <Tile label="Total Trades" value={`${s.trades}`} sub={result.rules === "index" ? `${s.trail_exits} hit the 2R target` : `${s.trail_exits} reached the 1.5R trail`} />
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
