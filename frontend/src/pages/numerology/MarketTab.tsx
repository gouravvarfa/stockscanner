import { useEffect, useMemo, useState } from "react";
import { useChart } from "../../chart/ChartContext";
import { eodBust, eodFetch, useEodTick } from "../../hooks/useEodTick";
import { CYCLE_HI, Help, MATCH_HI, NUMBER_HI } from "./guide";
import { LUCKY } from "./numerology";
import {
  coreNumbers, nameNumbers, pairMatch, parseDob, personalDay, personalMonth,
  personalYear, reduce, single, universalDay, universalMonth, universalYear, type Dob,
} from "./numerology";

/**
 * Numerology from the market's side (2026-12-16, owner: "isko market ke perspect se bhot advanced karna"):
 * Nifty / Bank Nifty numbers today and for the coming days, every number's real record on 20 years of NSE data
 * (backend/eod/numerology.py -> /eod/numerology.json), the numbers of today's Cup and Value Buy stocks, and a stock
 * lookup with its price number levels.
 */

type Row = { n: number; days: number; avg?: number; up?: number; move?: number; big?: number; z?: number };
type Block = { label: string; from: string; to?: string; birth?: string; proxy?: string; all?: { days: number; avg: number; up: number; move: number };
  stocks?: number; [k: string]: unknown };
type NumData = { data_as_of?: string; nifty?: Block; banknifty?: Block; market?: Block; stocks?: Block };
type Listing = [string, string, string];

const INDEX_BIRTH: { key: "nifty" | "banknifty"; label: string; birth: Dob }[] = [
  { key: "nifty", label: "Nifty 50", birth: { day: 3, month: 11, year: 1995 } },
  { key: "banknifty", label: "Nifty Bank", birth: { day: 1, month: 1, year: 2000 } },
];
const TESTS: { id: string; block: keyof NumData; group: string; title: string; unit: string; note: string }[] = [
  { id: "nifty-ud", block: "nifty", group: "by_universal_day", title: "Nifty · Universal Day", unit: "day", note: "Nifty's daily return (NIFTYBEES) grouped by the day's universal number." },
  { id: "bank-ud", block: "banknifty", group: "by_universal_day", title: "Bank Nifty · Universal Day", unit: "day", note: "Bank Nifty's daily return (BANKBEES) by the universal day." },
  { id: "mkt-ud", block: "market", group: "by_universal_day", title: "All stocks · Universal Day", unit: "day", note: "The average return of all NSE stocks on each day, grouped by the universal day." },
  { id: "mkt-um", block: "market", group: "by_universal_month", title: "All stocks · Universal Month", unit: "month", note: "The market's average return each month, grouped by the universal month." },
  { id: "nifty-pm", block: "nifty", group: "by_personal_month", title: "Nifty · its Personal Month", unit: "month", note: "Nifty's monthly return by its own personal month (birth: base date 3 Nov 1995)." },
  { id: "stk-pd", block: "stocks", group: "by_personal_day", title: "Each stock's own Personal Day", unit: "day", note: "How much each stock's daily return differed from the market, grouped by the stock's own personal day (birthday = NSE listing date)." },
  { id: "stk-py", block: "stocks", group: "by_personal_year", title: "Each stock's own Personal Year", unit: "day", note: "How much each stock's return differed from the market, grouped by the stock's own personal year." },
];

type Me = { lifePath: number; mulank: number; bhagyank: number };
export type Match = { score: number; level: "best" | "good" | "ok" | "weak"; reasons: string[] };
export const MATCH_LABEL: Record<Match["level"], string> = { best: "Excellent", good: "Good", ok: "Okay", weak: "Weak" };
/** 2026-12-16 (owner: "hamari numerology ke according kaise match hoga"): a stock (its Life Path from the NSE listing
 *  date, and today's personal day) against the user's Life Path, Mulank and Bhagyank. Same number = strongest,
 *  a friendly number = good, a clashing number = weak. */
export function stockMatch(stockLp: number, stockPd: number | null, me: Me, myPd: number | null): Match {
  const s = single(stockLp);
  let score = 0;
  const reasons: string[] = [];
  if (s === single(me.lifePath)) { score += 3; reasons.push(`Stock number ${s} = your Life Path`); }
  if (s === me.bhagyank) { score += 3; reasons.push(`Stock number ${s} = your Bhagyank`); }
  else if (s === me.mulank) { score += 2; reasons.push(`Stock number ${s} = your Mulank`); }
  for (const [who, n] of [["Bhagyank", me.bhagyank], ["Mulank", me.mulank]] as const) {
    if (s === n) continue;
    const m = pairMatch(s, n);
    if (m === "friendly") { score += 1; reasons.push(`${s} is friendly with your ${who} ${n}`); }
    if (m === "challenging") { score -= 2; reasons.push(`${s} clashes with your ${who} ${n}`); }
  }
  if (stockPd != null && myPd != null && stockPd === myPd) { score += 1; reasons.push(`The stock's day and your day are the same today (${myPd})`); }
  const level = score >= 4 ? "best" : score >= 2 ? "good" : score >= 0 ? "ok" : "weak";
  return { score, level, reasons: reasons.length ? reasons : ["No special match and no clash"] };
}

const sgn = (v: number | undefined, d = 2) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
const tone = (v: number | undefined) => (v == null || Math.abs(v) < 1e-9 ? "" : v > 0 ? "wk-up" : "wk-down");
const verdict = (z: number | undefined) => (z == null ? "" : Math.abs(z) >= 3 ? "stands out" : Math.abs(z) >= 2 ? "weak" : "chance");
const istToday = () => { const d = new Date(Date.now() + (330 + new Date().getTimezoneOffset()) * 60000); d.setHours(0, 0, 0, 0); return d; };
const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });

function useJson<T>(name: string): T | null {
  const tick = useEodTick();
  const [v, setV] = useState<T | null>(null);
  useEffect(() => {
    let alive = true;
    eodFetch(`${name}.json?${eodBust()}`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (alive && j) setV(j); }).catch(() => {});
    return () => { alive = false; };
  }, [name, tick]);
  return v;
}

function TestTable({ rows, unit, highlight }: { rows: Row[]; unit: string; highlight?: number }) {
  return (
    <div className="table-wrap">
      <table className="dash-signal-table nm-table">
        <thead>
          <tr>
            <th>Number</th><th className="num-cell">{unit === "month" ? "Months" : "Days"}</th><th className="num-cell">Average</th>
            <th className="num-cell">Closed up</th><th className="num-cell">Avg move</th><th className="num-cell">Big moves</th>
            <th className="num-cell" title="How far from the overall average (in standard errors)">z</th><th>Result</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.n} className={r.n === highlight ? "nm-row-now" : ""}>
              <td><b>{r.n}</b> <span className="muted small">{CYCLE_HI[r.n]?.naam}</span>{r.n === highlight && <span className="nm-tag">today</span>}</td>
              <td className="num-cell">{r.days.toLocaleString("en-IN")}</td>
              <td className={`num-cell ${tone(r.avg)}`}>{sgn(r.avg, unit === "month" ? 2 : 3)}</td>
              <td className="num-cell">{r.up != null ? `${r.up}%` : "—"}</td>
              <td className="num-cell">{r.move != null ? `${r.move}%` : "—"}</td>
              <td className="num-cell">{r.big != null ? `${r.big}%` : "—"}</td>
              <td className="num-cell">{r.z?.toFixed(1) ?? "—"}</td>
              <td><span className={`nm-match nm-v-${verdict(r.z).replace(" ", "-")}`}>{verdict(r.z)}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Price levels above and below whose rounded value reduces to the target number (Gann-style "vibration"). */
export function numberLevels(price: number, target: number, count = 3): { below: number[]; above: number[]; step: number } {
  const step = price >= 10000 ? 100 : price >= 1000 ? 10 : price >= 100 ? 1 : 0.1;
  const t = single(target);
  const hit = (v: number) => single(Math.round(v / step)) === t;
  const below: number[] = [], above: number[] = [];
  let v = Math.floor(price / step) * step;
  for (let i = 0; below.length < count && i < 200; i++, v -= step) if (v < price && hit(v)) below.push(+v.toFixed(2));
  v = Math.ceil(price / step) * step;
  for (let i = 0; above.length < count && i < 200; i++, v += step) if (v > price && hit(v)) above.push(+v.toFixed(2));
  return { below, above, step };
}

export function MarketTab({ d }: { d: Dob }) {
  const { openChart } = useChart();
  const data = useJson<NumData>("numerology");
  const cup = useJson<{ results: { symbol: string; status: string }[] }>("cup");
  const vb = useJson<{ strategies: Record<string, { symbol: string }[]> }>("value_buy");
  const [list, setList] = useState<Listing[] | null>(null);
  useEffect(() => {
    let alive = true;
    import("../../data/nse_listing.json").then((m) => { if (alive) setList(m.default.stocks as Listing[]); });
    return () => { alive = false; };
  }, []);
  const bySym = useMemo(() => new Map((list ?? []).map((l) => [l[0], l])), [list]);

  const today = istToday();
  const uy = universalYear(today.getFullYear()), um = universalMonth(today.getFullYear(), today.getMonth() + 1), ud = universalDay(today);
  const me = coreNumbers(d);
  const [testId, setTestId] = useState(TESTS[0].id);
  const test = TESTS.find((t) => t.id === testId)!;
  const block = data?.[test.block] as Block | undefined;
  const rows = (block?.[test.group] as Row[] | undefined) ?? [];
  const niftyUd = ((data?.nifty?.by_universal_day as Row[] | undefined) ?? []).find((r) => r.n === ud);
  const anyStands = TESTS.some((t) => (((data?.[t.block] as Block | undefined)?.[t.group] as Row[] | undefined) ?? []).some((r) => Math.abs(r.z ?? 0) >= 3));
  const highlight = test.group === "by_universal_day" ? ud : test.group === "by_universal_month" ? um
    : test.group === "by_personal_month" ? personalMonth(INDEX_BIRTH[0].birth, today.getFullYear(), today.getMonth() + 1) : undefined;

  // the next 20 trading days (Mon-Fri) with the universal day and Nifty's record on it
  const coming = useMemo(() => {
    const out: { date: Date; ud: number; rec?: Row }[] = [];
    const ndays = (data?.nifty?.by_universal_day as Row[] | undefined) ?? [];
    for (let i = 0; out.length < 20 && i < 40; i++) {
      const x = new Date(today); x.setDate(today.getDate() + i);
      if (x.getDay() === 0 || x.getDay() === 6) continue;
      const n = universalDay(x);
      out.push({ date: x, ud: n, rec: ndays.find((r) => r.n === n) });
    }
    return out;
  }, [data, today.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps

  // today's numbers for the Cup and Value Buy stocks
  const [filter, setFilter] = useState<"best" | "all" | "match" | "py1" | "py8">("best");
  const myPd = personalDay(d, today);
  const scan = useMemo(() => {
    const rows: { sym: string; name: string; list: string; listed: string; py: number; pm: number; pd: number; lp: number; m: Match }[] = [];
    const add = (sym: string, what: string) => {
      const l = bySym.get(sym);
      const b = l ? parseDob(l[2]) : null;
      if (!l || !b) return;
      const prev = rows.find((r) => r.sym === sym);
      if (prev) { prev.list += ` · ${what}`; return; }
      rows.push({ sym, name: l[1], list: what, listed: l[2], py: personalYear(b, today.getFullYear()),
        pm: personalMonth(b, today.getFullYear(), today.getMonth() + 1), pd: personalDay(b, today), lp: coreNumbers(b).lifePath, m: { score: 0, level: "ok", reasons: [] } });
    };
    for (const c of cup?.results ?? []) add(c.symbol, `Cup ${c.status.replace(/_/g, " ").toLowerCase()}`);
    for (const v of vb?.strategies?.["Value Buy"] ?? []) add(v.symbol, "Value Buy");
    for (const r of rows) r.m = stockMatch(r.lp, r.pd, me, myPd);
    return rows.sort((a, b) => b.m.score - a.m.score || a.sym.localeCompare(b.sym));
  }, [cup, vb, bySym, today.getTime(), me.lifePath, me.mulank, me.bhagyank]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = scan.filter((r) => filter === "all" ? true : filter === "best" ? r.m.level === "best" || r.m.level === "good"
    : filter === "match" ? r.pd === ud : filter === "py1" ? r.py === 1 : r.py === 8);
  const bestNums = [...new Set([single(me.lifePath), me.bhagyank, me.mulank, ...LUCKY[me.mulank].friends.filter((n) => LUCKY[me.bhagyank].friends.includes(n))])];
  const avoidNums = [...new Set([...LUCKY[me.mulank].avoid, ...LUCKY[me.bhagyank].avoid])].filter((n) => !bestNums.includes(n));
  const dayFit = pairMatch(me.bhagyank, ud);
  const top = scan.filter((r) => r.m.level === "best").slice(0, 6);

  // single stock lookup
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<Listing | null>(null);
  const [price, setPrice] = useState("");
  const hits = useMemo(() => {
    const s = q.trim().toUpperCase();
    if (!list || s.length < 2) return [];
    const rank = ([sym, nm]: Listing) => (sym === s ? 0 : sym.startsWith(s) ? 1 : nm.toUpperCase().startsWith(s) ? 2 : nm.toUpperCase().includes(s) ? 3 : 9);
    return list.filter((x) => rank(x) < 9).sort((a, b) => rank(a) - rank(b) || a[0].localeCompare(b[0])).slice(0, 8);
  }, [list, q]);

  return (
    <>
      <section className="card nm-foryou">
        <div className="dash-card-head">
          <div><h2>For you — the market through numerology <Help id="forYou" /></h2>
            <p className="muted small">Based on your Life Path {me.lifePath}, Mulank {me.mulank} and Bhagyank {me.bhagyank}</p></div>
        </div>
        <div className="nm-foryou-grid">
          <div className="nm-fy"><span>Your best numbers</span><b>{bestNums.join(", ")}</b><small>Stocks with one of these numbers match you</small></div>
          <div className="nm-fy"><span>Less matching numbers</span><b>{avoidNums.length ? avoidNums.join(", ") : "none"}</b><small>These are believed to clash with you</small></div>
          <div className="nm-fy"><span>Your lucky days</span><b>{LUCKY[me.mulank].days}</b><small>Based on Mulank {me.mulank}</small></div>
          <div className={`nm-fy nm-fy-${dayFit}`}>
            <span>Today for you</span>
            <b>{dayFit === "friendly" ? "Good" : dayFit === "challenging" ? "Be careful" : "Normal"}</b>
            <small>Today's number is {ud}, your Bhagyank is {me.bhagyank} — {dayFit === "friendly" ? "they match; a fine day for planned trades" : dayFit === "challenging" ? "they clash; think twice before a big new trade and keep risk low" : "neither especially good nor bad"}</small>
          </div>
        </div>
        <h4 className="nm-plan-title">Today's scanner stocks that match you best</h4>
        {!list || !cup ? <p className="muted small">Loading…</p> : top.length === 0 ? <p className="muted small">No scanner stock is an "Excellent" match today — see the full list below.</p> : (
          <div className="nm-top">
            {top.map((r) => (
              <button key={r.sym} type="button" className="nm-top-card" onClick={() => openChart(r.sym)}>
                <span className="nm-top-head"><b>{r.sym}</b><span className="nm-match nm-match-friendly">{MATCH_LABEL[r.m.level]}</span></span>
                <small className="muted">{r.list}</small>
                <span className="nm-top-why">{r.m.reasons.slice(0, 2).join(" · ")}</span>
              </button>
            ))}
          </div>
        )}
        <p className="muted small nm-honest-line">This is only a numerology match — always trade on the chart and the scanner's signals. In a 20-year test, numbers did not predict the market's direction (see "Advanced" below).</p>
      </section>

      <section className="card">
        <div className="dash-card-head">
          <div><h2>Today's market numbers · {today.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })} <Help id="marketToday" /></h2>
            <p className="muted small">Universal numbers come only from today's date. For Nifty and Bank Nifty, the date each index started is used as its "birthday".</p></div>
        </div>
        <div className="nm-cycle-grid">
          <div className="nm-cycle nm-cycle-main"><span>Universal Day</span><b>{ud}</b><small>{CYCLE_HI[ud].naam}</small></div>
          <div className="nm-cycle"><span>Universal Month</span><b>{um}</b><small>{CYCLE_HI[um].naam}</small></div>
          <div className="nm-cycle"><span>Universal Year</span><b>{uy}</b><small>{CYCLE_HI[uy].naam}</small></div>
          {INDEX_BIRTH.map((ix) => (
            <div key={ix.key} className="nm-cycle">
              <span>{ix.label} · year / month</span>
              <b>{personalYear(ix.birth, today.getFullYear())} / {personalMonth(ix.birth, today.getFullYear(), today.getMonth() + 1)}</b>
              <small>{CYCLE_HI[personalYear(ix.birth, today.getFullYear())].naam}</small>
            </div>
          ))}
          <div className="nm-cycle"><span>You today</span><b>{personalDay(d, today)}</b><small>Your Bhagyank {me.bhagyank} with today's {ud}: {MATCH_HI[pairMatch(me.bhagyank, ud)]}</small></div>
        </div>
        {niftyUd && data?.nifty && (
          <p className="nm-year-text">
            <b>On universal day {ud}, Nifty</b> rose on {niftyUd.up}% of {niftyUd.days} days since {data.nifty.from.slice(0, 4)} (all days: {data.nifty.all?.up}%),
            average {sgn(niftyUd.avg, 3)} against {sgn(data.nifty.all?.avg, 3)} — <b>{verdict(niftyUd.z)}</b>.
          </p>
        )}
      </section>

      <section className="card">
        <div className="dash-card-head"><div><h2>The next 20 trading days <Help id="coming" /></h2><p className="muted small">Each day's universal number, and how often Nifty closed up on days with that number (holidays are not removed)</p></div></div>
        <div className="nm-coming">
          {coming.map((c) => (
            <div key={c.date.toISOString()} className={c.date.getTime() === today.getTime() ? "nm-cday nm-now" : "nm-cday"}>
              <small>{c.date.toLocaleDateString("en-IN", { weekday: "short" })} {fmt(c.date)}</small>
              <b>{c.ud}</b>
              <span className={c.rec && c.rec.up != null && data?.nifty?.all ? (c.rec.up >= data.nifty.all.up ? "wk-up" : "wk-down") : "muted"}>
                {c.rec?.up != null ? `${c.rec.up}% up` : "—"}
              </span>
            </div>
          ))}
        </div>
      </section>

      <details className="card nm-adv">
        <summary>Advanced: a 20-year test — do numbers move the market?</summary>
        <div className="dash-card-head">
          <div>
            <h2>Tested on {data?.nifty ? `${data.nifty.from.slice(0, 4)}–${(data.nifty.to ?? "").slice(0, 4)}` : "NSE data"} <Help id="tests" /></h2>
            <p className="muted small">{test.note}</p>
          </div>
        </div>
        <div className="aw-seg nm-tests" role="tablist" aria-label="Test">
          {TESTS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={t.id === testId} className={t.id === testId ? "active" : ""} onClick={() => setTestId(t.id)}>{t.title}</button>
          ))}
        </div>
        {!data ? <p className="muted dash-empty">Loading the test results…</p> : rows.length === 0 ? <p className="muted dash-empty">No data for this test yet.</p> : (
          <>
            {block?.all && (
              <p className="muted small nm-pair">All {test.unit === "month" ? "days" : "days"}: average {sgn(block.all.avg, 3)}, up {block.all.up}%, average move {block.all.move}% ·{" "}
                {block.stocks ? `${block.stocks.toLocaleString("en-IN")} stocks · ` : ""}from {block.from}</p>
            )}
            <TestTable rows={rows} unit={test.unit} highlight={highlight} />
          </>
        )}
        <div className={anyStands ? "nm-verdict nm-verdict-yes" : "nm-verdict"}>
          <b>{anyStands ? "One number stands out" : "No number stands out"}</b>
          <span>
            {anyStands
              ? "At least one number is clearly different from the average. But more than 50 groups were tested, so one such result can still be luck — check it again next year before trusting it."
              : "Every number's record looks like normal chance. In 20 years of NSE data, numerology numbers do not predict the market's direction — read them for interest only, never as a buy or sell signal."}
          </span>
        </div>
      </details>

      <section className="card">
        <div className="dash-card-head">
          <div><h2>Today's numbers of scanner stocks <Help id="scannerStocks" /></h2><p className="muted small">Cup Breakout and Value Buy stocks with their personal numbers (birth: NSE listing date) · {shown.length} of {scan.length}</p></div>
        </div>
        <div className="aw-seg nm-tests" role="tablist" aria-label="Filter">
          {([["best", "Best match for you"], ["all", "All"], ["match", `Today's day = ${ud}`], ["py1", "Personal year 1"], ["py8", "Personal year 8"]] as const).map(([id, label]) => (
            <button key={id} type="button" className={filter === id ? "active" : ""} onClick={() => setFilter(id)}>{label}</button>
          ))}
        </div>
        {!list || !cup ? <p className="muted dash-empty">Loading…</p> : shown.length === 0 ? <p className="muted dash-empty">No stock fits this filter today.</p> : (
          <div className="table-wrap nm-scroll">
            <table className="dash-signal-table nm-table">
              <thead><tr><th>Stock</th><th>List</th><th>Listing date</th><th className="num-cell">Life Path</th><th className="num-cell">Year</th><th className="num-cell">Month</th><th className="num-cell">Day</th><th>Match with you</th></tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.sym}>
                    <td><button type="button" className="nm-link" onClick={() => openChart(r.sym)}><b>{r.sym}</b></button><div className="muted small nm-ellipsis">{r.name}</div></td>
                    <td className="small">{r.list}</td>
                    <td className="small">{r.listed}</td>
                    <td className="num-cell"><b>{r.lp}</b></td>
                    <td className="num-cell" title={CYCLE_HI[r.py].naam}>{r.py}</td>
                    <td className="num-cell" title={CYCLE_HI[r.pm].naam}>{r.pm}</td>
                    <td className="num-cell">{r.pd === ud ? <span className="nm-tag">{r.pd}</span> : r.pd}</td>
                    <td><span className={`nm-match nm-lvl-${r.m.level}`} title={r.m.reasons.join(" · ")}>{MATCH_LABEL[r.m.level]}</span><div className="muted small nm-why">{r.m.reasons[0]}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <div className="dash-card-head"><div><h2>Look up any stock <Help id="lookup" /></h2><p className="muted small">A stock's numbers from its NSE listing date and company name, and its price number levels. Old companies show the NSE listing date (often 1994–96), not the date they were founded.</p></div></div>
        <div className="nm-inputs">
          <label className="nm-field nm-search">
            <span>Stock</span>
            <input value={q} onChange={(e) => { setQ(e.target.value); setPick(null); }} placeholder="Symbol or company, e.g. RELIANCE" />
            {hits.length > 0 && !pick && (
              <ul className="nm-hits">
                {hits.map((h) => (
                  <li key={h[0]}><button type="button" onClick={() => { setPick(h); setQ(h[0]); }}><b>{h[0]}</b> <span className="muted">{h[1]}</span></button></li>
                ))}
              </ul>
            )}
          </label>
          <label className="nm-field"><span>Price (optional)</span><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 1450" /></label>
        </div>
        {pick && <StockNumbers pick={pick} price={Number(price) || null} me={me} myPd={myPd} ud={ud} today={today} />}
        {!pick && <p className="muted dash-empty">{list ? "Search for a stock to see its numbers." : "Loading the NSE list…"}</p>}
      </section>
    </>
  );
}

function StockNumbers({ pick, price, me, myPd, ud, today }: { pick: Listing; price: number | null; me: Me; myPd: number; ud: number; today: Date }) {
  const ld = parseDob(pick[2])!;
  const sc = coreNumbers(ld);
  const sn = nameNumbers(pick[1].replace(/\b(LIMITED|LTD)\b\.?/gi, ""), "pythagorean");
  const spy = personalYear(ld, today.getFullYear());
  const spm = personalMonth(ld, today.getFullYear(), today.getMonth() + 1);
  const spd = personalDay(ld, today);
  const pnum = price ? reduce(Math.round(price)) : null;
  const lv = price ? numberLevels(price, sc.lifePath) : null;
  // the stock's personal year for the next 5 years
  const years = Array.from({ length: 6 }, (_, i) => today.getFullYear() + i);
  return (
    <>
      <div className="nm-stock-head">
        <b>{pick[0]}</b><span className="muted">{pick[1]} · listed on NSE {new Date(`${pick[2]}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</span>
      </div>
      <div className="nm-cycle-grid">
        <div className="nm-cycle nm-cycle-main"><span>Stock's Life Path</span><b>{sc.lifePath}</b><small>{(NUMBER_HI[sc.lifePath] ?? NUMBER_HI[single(sc.lifePath)]).naam}</small></div>
        <div className="nm-cycle nm-cycle-main"><span>Name number</span><b>{sn?.destiny ?? "—"}</b><small>{sn ? `total ${sn.total}` : ""}</small></div>
        <div className="nm-cycle"><span>Stock's year {today.getFullYear()}</span><b>{spy}</b><small>{CYCLE_HI[spy].naam}</small></div>
        <div className="nm-cycle"><span>Stock's month</span><b>{spm}</b><small>{CYCLE_HI[spm].naam}</small></div>
        <div className="nm-cycle"><span>Stock's day today</span><b>{spd}</b><small>{spd === ud ? "same as today's universal day" : CYCLE_HI[spd].naam}</small></div>
        {pnum != null && <div className="nm-cycle"><span>Price number</span><b>{pnum}</b><small>{pnum === single(sc.lifePath) ? "matches its Life Path" : `₹${price} reduced`}</small></div>}
      </div>
      <p className="muted small nm-pair">
        Stock's Life Path {single(sc.lifePath)} with today's universal day {ud}: <b>{MATCH_HI[pairMatch(sc.lifePath, ud)]}</b>
      </p>
      {(() => { const m = stockMatch(sc.lifePath, spd, me, myPd); return (
        <div className={`nm-verdict nm-mv-${m.level}`}>
          <b>Match with you: {MATCH_LABEL[m.level]}</b>
          <span>{m.reasons.join(" · ")}</span>
        </div>
      ); })()}
      <div className="nm-years nm-years-sm">
        {years.map((y) => { const n = personalYear(ld, y); return (
          <div key={y} className={y === today.getFullYear() ? "nm-yr nm-now" : "nm-yr"}><span>{y}</span><b>{n}</b><small>{CYCLE_HI[n].naam}</small></div>
        ); })}
      </div>
      {lv && (
        <div className="nm-levels">
          <b>Price levels for {single(sc.lifePath)} <Help id="levels" inline /></b>
          <span className="muted small">Prices (every ₹{lv.step}) whose digits add up to the stock's Life Path — a Gann-like idea, not tested.</span>
          <div className="nm-level-row">
            {lv.below.slice().reverse().map((v) => <span key={`b${v}`} className="nm-level nm-level-dn">₹{v.toLocaleString("en-IN")}</span>)}
            <span className="nm-level nm-level-now">₹{price!.toLocaleString("en-IN")}</span>
            {lv.above.map((v) => <span key={`a${v}`} className="nm-level nm-level-up">₹{v.toLocaleString("en-IN")}</span>)}
          </div>
        </div>
      )}
      <p className="muted small aw-honest">For interest only: no tested link was found between numbers and price moves (see the test above). Never buy or sell because of them.</p>
    </>
  );
}
