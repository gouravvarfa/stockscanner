import { useEffect, useMemo, useState } from "react";
import { StockLogo } from "../../components/StockLogo";
import { useEodTick } from "../../hooks/useEodTick";
import {
  MONTH_NAMES,
  SORT_LABELS,
  backtest,
  fetchRangeMonths,
  isTagged,
  levelClass,
  rankBacktest,
  rankCurrent,
  yearSpan,
  type BacktestRow,
  type CurrentSort,
  type RMFile,
  type RMStock,
  type SortKey,
} from "../../services/rangeMonths";

const PAGE = 50;

function pct(v: number | null | undefined, digits = 1): string {
  return v == null ? "—" : `${v.toFixed(digits)}%`;
}
function signed(v: number | null | undefined): string {
  return v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
}
const tone = (v: number | null | undefined) => (v == null ? "" : v > 0 ? "rmk-pos" : v < 0 ? "rmk-neg" : "");
const share = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "—");

function fmtDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function StockCell({ s, onOpen }: { s: RMStock; onOpen: (symbol: string) => void }) {
  return (
    <td className="rmk-stock">
      <button type="button" className="rmk-link" onClick={() => onOpen(s.s)} title={`Open the ${s.s} range sheet`}>
        <span className="wk-logo"><StockLogo symbol={s.s} /></span>
        <span className="rmk-name">
          <span className="rmk-sym">{s.s}</span>
          {s.n && <span className="rmk-co">{s.n}</span>}
        </span>
      </button>
    </td>
  );
}

function SectorCell({ s }: { s: RMStock }) {
  return (
    <td className="rmk-sector">
      {s.st && <span className="chip chip-pass" title="Strong sector: daily, weekly and monthly RSI above 60">Strong · {s.st}</span>}
      {s.ld && <span className="chip chip-warn" title="Leading quadrant in Weekly Sectors">Leading · {s.ld}</span>}
      {!s.st && !s.ld && <span className="muted">{s.ind ?? "—"}</span>}
      {s.fno && <span className="rmk-fno">F&amp;O</span>}
    </td>
  );
}

function SectorStrip({ file }: { file: RMFile }) {
  return (
    <div className="rmk-strip">
      <span className="rmk-strip-label">Strong sectors</span>
      {file.strong_sectors.length ? file.strong_sectors.map((x) => <span key={x} className="chip chip-pass">{x}</span>) : <span className="muted">none today</span>}
      <span className="rmk-strip-label" style={{ marginLeft: 10 }}>Leading sectors</span>
      {file.leading_sectors.length ? file.leading_sectors.map((x) => <span key={x} className="chip chip-warn">{x}</span>) : <span className="muted">none today</span>}
    </div>
  );
}

function Filters({
  onlyTagged,
  setOnlyTagged,
  tagsFirst,
  setTagsFirst,
  onlyFno,
  setOnlyFno,
}: {
  onlyTagged: boolean;
  setOnlyTagged: (v: boolean) => void;
  tagsFirst: boolean;
  setTagsFirst: (v: boolean) => void;
  onlyFno: boolean;
  setOnlyFno: (v: boolean) => void;
}) {
  return (
    <div className="rmk-checks">
      <label><input type="checkbox" checked={tagsFirst} onChange={(e) => setTagsFirst(e.target.checked)} /> Strong / leading sectors on top</label>
      <label><input type="checkbox" checked={onlyTagged} onChange={(e) => setOnlyTagged(e.target.checked)} /> Only strong / leading sectors</label>
      <label><input type="checkbox" checked={onlyFno} onChange={(e) => setOnlyFno(e.target.checked)} /> Only F&amp;O stocks</label>
    </div>
  );
}

function CurrentMonth({ file, onOpen }: { file: RMFile; onOpen: (symbol: string) => void }) {
  const [sort, setSort] = useState<CurrentSort>("gain");
  const [tagsFirst, setTagsFirst] = useState(true);
  const [onlyTagged, setOnlyTagged] = useState(false);
  const [onlyFno, setOnlyFno] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const { year, month } = file.current;
  const monthName = MONTH_NAMES[month - 1];

  // how this calendar month usually goes for each stock (every year before this one)
  const usual = useMemo(() => {
    const m = new Map<string, BacktestRow>();
    for (const r of backtest(file, { months: [month], fromYear: 1990, toYear: year - 1, minYears: 1 })) m.set(r.stock.s, r);
    return m;
  }, [file, month, year]);

  const rows = useMemo(
    () => rankCurrent(file, sort, tagsFirst).filter((s) => (!onlyTagged || isTagged(s)) && (!onlyFno || s.fno)),
    [file, sort, tagsFirst, onlyTagged, onlyFno],
  );
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  const behind = now.getFullYear() * 12 + now.getMonth() > year * 12 + month - 1;
  const days = rows[0]?.cur?.days ?? 0;

  return (
    <>
      <p className="muted small" style={{ margin: "0 0 10px" }}>
        {monthName} {year} · {days} session{days === 1 ? "" : "s"} · NSE close of {fmtDay(file.data_as_of)}.
        {behind && ` ${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()} shows here after its first session's close; until then this is ${monthName}.`}
      </p>
      <div className="rmk-toolbar">
        <div className="rm-seg" role="group" aria-label="Rank by">
          <button type="button" className={sort === "gain" ? "active" : ""} onClick={() => setSort("gain")}>Biggest gain</button>
          <button type="button" className={sort === "move" ? "active" : ""} onClick={() => setSort("move")}>Biggest range</button>
        </div>
        <Filters {...{ onlyTagged, setOnlyTagged, tagsFirst, setTagsFirst, onlyFno, setOnlyFno }} />
      </div>
      <div className="table-wrap">
        <table className="data-table range-table rmk-table">
          <thead>
            <tr>
              <th>#</th>
              <th className="rmk-left">Stock</th>
              <th className="rmk-left">Sector</th>
              <th className="num-cell">% change</th>
              <th className="num-cell">% range move</th>
              <th className="num-cell">Close</th>
              <th className="num-cell" title={`Median ${monthName} range move in earlier years`}>Usual {monthName} range</th>
              <th className="num-cell" title={`Earlier years whose ${monthName} range was 30% or more`}>{monthName} 30%+ years</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).map((s, i) => {
              const u = usual.get(s.s);
              return (
                <tr key={s.s} className={isTagged(s) ? "rmk-tagged" : undefined}>
                  <td className="muted">{i + 1}</td>
                  <StockCell s={s} onOpen={onOpen} />
                  <SectorCell s={s} />
                  <td className={`num-cell ${tone(s.cur?.chg)}`}>{signed(s.cur?.chg)}</td>
                  <td className={`num-cell ${levelClass(s.cur?.pct)}`}>{pct(s.cur?.pct)}</td>
                  <td className="num-cell">{s.cur?.close?.toLocaleString("en-IN") ?? "—"}</td>
                  <td className={`num-cell ${levelClass(u?.medMove)}`}>{pct(u?.medMove)}</td>
                  <td className="num-cell">{u ? `${u.ge30} of ${u.years}` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ShowMore total={rows.length} shown={shown} setShown={setShown} />
    </>
  );
}

function ShowMore({ total, shown, setShown }: { total: number; shown: number; setShown: (n: number) => void }) {
  return (
    <div className="rmk-more">
      <span className="muted small">Showing {Math.min(shown, total)} of {total} stocks</span>
      {shown < total && (
        <button type="button" className="secondary-button" onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, total - shown)} more</button>
      )}
    </div>
  );
}

function MonthBacktest({ file, onOpen }: { file: RMFile; onOpen: (symbol: string) => void }) {
  const span = useMemo(() => yearSpan(file), [file]);
  // the calendar month now (IST) is the default: on 1 January that is Jan, even while the data still ends in December
  const [months, setMonths] = useState<number[]>(() => [new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" })).getMonth() + 1]);
  const [fromYear, setFromYear] = useState(span.first);
  const [toYear, setToYear] = useState(span.last);
  const [minYears, setMinYears] = useState(5);
  const [sort, setSort] = useState<SortKey>("hit30");
  const [tagsFirst, setTagsFirst] = useState(true);
  const [onlyTagged, setOnlyTagged] = useState(false);
  const [onlyFno, setOnlyFno] = useState(false);
  const [shown, setShown] = useState(PAGE);

  const years = useMemo(() => Array.from({ length: span.last - span.first + 1 }, (_, i) => span.first + i), [span]);
  const bad = fromYear > toYear;
  const rows = useMemo(() => {
    if (bad) return [];
    const all = backtest(file, { months, fromYear, toYear, minYears });
    return rankBacktest(all, sort, tagsFirst).filter((r) => (!onlyTagged || isTagged(r.stock)) && (!onlyFno || r.stock.fno));
  }, [file, months, fromYear, toYear, minYears, sort, tagsFirst, onlyTagged, onlyFno, bad]);
  const lastYears = useMemo(() => {
    const ys = new Set<number>();
    for (const r of rows.slice(0, 200)) for (const y of r.perYear) ys.add(y.year);
    return [...ys].sort((a, b) => a - b).slice(-5);
  }, [rows]);

  function toggle(m: number) {
    setShown(PAGE);
    setMonths((cur) => (cur.includes(m) ? (cur.length > 1 ? cur.filter((x) => x !== m) : cur) : [...cur, m].sort((a, b) => a - b)));
  }
  const label = months.map((m) => MONTH_NAMES[m - 1]).join(" + ");

  return (
    <>
      <div className="rmk-months" role="group" aria-label="Months to test">
        {MONTH_NAMES.map((name, i) => (
          <button key={name} type="button" className={months.includes(i + 1) ? "active" : ""} aria-pressed={months.includes(i + 1)} onClick={() => toggle(i + 1)}>
            {name}
          </button>
        ))}
      </div>
      <p className="muted small" style={{ margin: "6px 0 12px" }}>
        Pick one month, or two or three together (e.g. Jan + Feb + Mar): every chosen month of every year counts. The month in progress is never included.
      </p>
      <div className="rmk-toolbar">
        <label className="rmk-select">From <select value={fromYear} onChange={(e) => setFromYear(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
        <label className="rmk-select">To <select value={toYear} onChange={(e) => setToYear(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
        <label className="rmk-select">At least <select value={minYears} onChange={(e) => setMinYears(Number(e.target.value))}>{[1, 3, 5, 8, 10, 15].map((n) => <option key={n} value={n}>{n} year{n > 1 ? "s" : ""}</option>)}</select></label>
        <label className="rmk-select">Rank by <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>{(Object.keys(SORT_LABELS) as SortKey[]).map((k) => <option key={k} value={k}>{SORT_LABELS[k]}</option>)}</select></label>
      </div>
      <Filters {...{ onlyTagged, setOnlyTagged, tagsFirst, setTagsFirst, onlyFno, setOnlyFno }} />
      {bad ? (
        <p className="tb-config-hint">"From" is after "To".</p>
      ) : (
        <>
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table className="data-table range-table rmk-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th className="rmk-left">Stock</th>
                  <th className="rmk-left">Sector</th>
                  <th className="num-cell">Years</th>
                  <th className="num-cell" title="Chosen months with a range move of 30% or more">30%+</th>
                  <th className="num-cell" title="Chosen months with a range move of 20% or more">20%+</th>
                  <th className="num-cell">Median range</th>
                  <th className="num-cell" title="Chosen months with a positive % change">Up months</th>
                  <th className="num-cell" title="Average % change of the chosen months">Avg gain</th>
                  {lastYears.map((y) => <th key={y} className="num-cell" title={`${label} ${y}: range move (and % change)`}>{y}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, shown).map((r, i) => {
                  const byYear = new Map(r.perYear.map((y) => [y.year, y]));
                  return (
                    <tr key={r.stock.s} className={isTagged(r.stock) ? "rmk-tagged" : undefined}>
                      <td className="muted">{i + 1}</td>
                      <StockCell s={r.stock} onOpen={onOpen} />
                      <SectorCell s={r.stock} />
                      <td className="num-cell">{r.years}</td>
                      <td className="num-cell">{r.ge30} <span className="muted">({share(r.ge30, r.samples)})</span></td>
                      <td className="num-cell">{r.ge20} <span className="muted">({share(r.ge20, r.samples)})</span></td>
                      <td className={`num-cell ${levelClass(r.medMove)}`}>{pct(r.medMove)}</td>
                      <td className="num-cell">{r.win} of {r.chgSamples}</td>
                      <td className={`num-cell ${tone(r.avgChg)}`}>{signed(r.avgChg)}</td>
                      {lastYears.map((y) => {
                        const c = byYear.get(y);
                        return (
                          <td key={y} className={`num-cell ${levelClass(c?.move)}`} title={c ? `range ${pct(c.move)} · change ${signed(c.chg)}` : "no data"}>
                            {c ? pct(c.move, 0) : "—"}
                            {c && c.chg != null && <span className={`rmk-sub ${tone(c.chg)}`}>{signed(c.chg)}</span>}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!rows.length && <p className="muted">No stock has {minYears} years of {label} in {fromYear}–{toYear}.</p>}
          <ShowMore total={rows.length} shown={shown} setShown={setShown} />
        </>
      )}
    </>
  );
}

export function MarketMonths({ onOpen }: { onOpen: (symbol: string) => void }) {
  const [file, setFile] = useState<RMFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"current" | "backtest">("current");
  const tick = useEodTick();

  useEffect(() => {
    let alive = true;
    fetchRangeMonths()
      .then((f) => alive && (setFile(f), setError(null)))
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [tick]);

  return (
    <div className="card">
      <div className="rmk-head">
        <div>
          <h2 style={{ margin: 0 }}>All stocks · month by month</h2>
          <p className="muted small" style={{ margin: "4px 0 0" }}>
            Every liquid NSE stock{file ? ` (${file.stocks.length}, traded value ₹${file.rules.min_turnover_cr} cr+ a day)` : ""}, from the NSE end-of-day
            files since 2006. Click a stock to open its range sheet above.
          </p>
        </div>
        <div className="rm-seg" role="tablist" aria-label="List">
          <button type="button" role="tab" aria-selected={tab === "current"} className={tab === "current" ? "active" : ""} onClick={() => setTab("current")}>
            This month
          </button>
          <button type="button" role="tab" aria-selected={tab === "backtest"} className={tab === "backtest" ? "active" : ""} onClick={() => setTab("backtest")}>
            Month backtest
          </button>
        </div>
      </div>
      {error && !file && <div className="error-banner" style={{ marginTop: 12 }}><div>{error}</div></div>}
      {!file && !error && <p className="muted" style={{ marginTop: 12 }}>Loading the market-wide month file…</p>}
      {file && (
        <>
          <SectorStrip file={file} />
          {tab === "current" ? <CurrentMonth file={file} onOpen={onOpen} /> : <MonthBacktest file={file} onOpen={onOpen} />}
          <p className="muted small" style={{ marginTop: 10, marginBottom: 0 }}>
            % range move uses the sheet&apos;s formula (up month: (High − Low) / Low; down month: (High − Low) / High). % change is from
            the previous month&apos;s close. Split / bonus adjusted. Historical data for study; not investment advice.
          </p>
        </>
      )}
    </div>
  );
}
