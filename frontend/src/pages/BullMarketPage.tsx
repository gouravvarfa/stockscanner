import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BullMotif, PageHero } from "../components/PageHero";
import { StockLogo } from "../components/StockLogo";
import { useEodTick } from "../hooks/useEodTick";
import {
  bigPhases,
  fetchBullMarket,
  monthLabel,
  runningPhase,
  verdict,
  type BullFile,
  type CheckRow,
  type Phase,
  type StockNow,
} from "../services/bullMarket";

const PAGE = 50;
const num = (v: number | null | undefined, d = 2) => (v == null ? "—" : v.toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d }));
const signed = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null ? "" : v > 0 ? "bm-pos" : v < 0 ? "bm-neg" : "");
const fmtDay = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const phaseName = (p: Phase) => `${monthLabel(p.start)} – ${p.running ? "now" : monthLabel(p.end)}`;

function Tick({ ok }: { ok: boolean }) {
  return <span className={`bm-tick ${ok ? "ok" : "no"}`} aria-label={ok ? "passes" : "fails"}>{ok ? "✓" : "✗"}</span>;
}

function CheckCard({ ok, title, value, sub }: { ok: boolean; title: string; value: string; sub: string }) {
  return (
    <div className={`bm-check ${ok ? "ok" : "no"}`}>
      <div className="bm-check-head"><Tick ok={ok} /> {title}</div>
      <div className="bm-check-value">{value}</div>
      <div className="bm-check-sub">{sub}</div>
    </div>
  );
}

function Meter({ file }: { file: BullFile }) {
  const n = file.nifty;
  const row: CheckRow = n.last_close;
  const v = verdict(row.score);
  const running = runningPhase(file);
  return (
    <div className="card">
      <div className="bm-meter-head">
        <div>
          <div className="muted small">Nifty 50 · monthly close of {monthLabel(row.month)}</div>
          <h2 className={`bm-verdict ${v.tone}`}>{v.label}</h2>
        </div>
        <div className={`bm-score ${v.tone}`}><strong>{row.score}</strong>/3 checks</div>
      </div>
      <div className="bm-checks">
        <CheckCard ok={row.checks.ath} title="1. At its all-time high" value={num(row.close)} sub={`all-time high ${num(row.ath)} · ${signed(row.ath_gap, 2)} from it`} />
        <CheckCard ok={row.checks.ma} title="2. Close above the 20-month average" value={num(row.ma20)} sub={`close ${signed(row.ma_gap, 2)} from the average`} />
        <CheckCard ok={row.checks.rsi} title="3. Monthly RSI above 60" value={row.rsi == null ? "—" : row.rsi.toFixed(1)} sub={`needs a monthly close above ${file.rules.rsi_bull}`} />
      </div>
      {n.in_progress && (
        <p className="muted small" style={{ margin: "10px 0 0" }}>
          This month so far ({monthLabel(n.now.month)}): {n.now.score}/3 — close {num(n.now.close)}, RSI {n.now.rsi?.toFixed(1) ?? "—"}. The checks count at the month&apos;s close.
        </p>
      )}
      {running && (
        <p className="bm-note">
          {running.big ? "A bull market is running" : "A new phase started"} in {monthLabel(running.start)} (monthly RSI {running.start_rsi} above 60)
          {running.below60_since ? `; RSI has been back below 60 since ${monthLabel(running.below60_since)} — the phase is over if it closes below ${file.rules.rsi_end}` : ""}.
          {" "}Nifty {signed(running.return_pct)} since then.
        </p>
      )}
      <div className="bm-strip" aria-label="Last 36 months">
        {n.history.map((h) => (
          <div key={h.month} className={`bm-cell s${h.score}`} title={`${monthLabel(h.month)}: ${h.score}/3 · close ${num(h.close)} · RSI ${h.rsi?.toFixed(1) ?? "—"}`}>
            <span>{h.month.slice(5) === "01" ? h.month.slice(2, 4) : ""}</span>
          </div>
        ))}
      </div>
      <div className="bm-strip-legend muted small">
        Last {n.history.length} months: <span className="bm-sw s3" /> 3 checks <span className="bm-sw s2" /> 2 <span className="bm-sw s1" /> 1 or none · the year is marked on January
      </div>
    </div>
  );
}

function SectorsNow({ file }: { file: BullFile }) {
  const [group, setGroup] = useState<"sector" | "broad">("sector");
  const rows = file.sectors_now.filter((s) => s.group === group);
  return (
    <div className="card">
      <div className="bm-head">
        <div>
          <h2 style={{ margin: 0 }}>Sectors and indices now</h2>
          <p className="muted small" style={{ margin: "4px 0 0" }}>The same three checks on each index&apos;s monthly chart (current month included).</p>
        </div>
        <div className="rm-seg" role="group" aria-label="Group">
          <button type="button" className={group === "sector" ? "active" : ""} onClick={() => setGroup("sector")}>Sectors</button>
          <button type="button" className={group === "broad" ? "active" : ""} onClick={() => setGroup("broad")}>Market indices</button>
        </div>
      </div>
      <div className="table-wrap" style={{ marginTop: 12 }}>
        <table className="data-table bm-table">
          <thead>
            <tr>
              <th className="bm-left">{group === "sector" ? "Sector" : "Index"}</th>
              <th className="num-cell">Close</th>
              <th className="num-cell">From all-time high</th>
              <th className="num-cell">vs 20-month avg</th>
              <th className="num-cell">Monthly RSI</th>
              <th>ATH</th><th>20 MA</th><th>RSI 60</th>
              <th className="num-cell">Checks</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.name} className={s.score === 3 ? "bm-row-bull" : undefined}>
                <td className="bm-left"><strong className="bm-strong">{s.name}</strong>{s.stale && <span className="muted small"> · to {monthLabel(s.month)}</span>}</td>
                <td className="num-cell">{num(s.close)}</td>
                <td className={`num-cell ${tone(s.ath_gap)}`}>{signed(s.ath_gap)}</td>
                <td className={`num-cell ${tone(s.ma_gap)}`}>{signed(s.ma_gap)}</td>
                <td className="num-cell">{s.rsi?.toFixed(1) ?? "—"}</td>
                <td><Tick ok={s.checks.ath} /></td><td><Tick ok={s.checks.ma} /></td><td><Tick ok={s.checks.rsi} /></td>
                <td className="num-cell"><span className={`bm-badge s${s.score}`}>{s.score}/3</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const tagged = (s: StockNow) => !!(s.st || s.ld);

function StocksNow({ file }: { file: BullFile }) {
  const [score, setScore] = useState<3 | 2>(3);
  const [tagsFirst, setTagsFirst] = useState(true);
  const [onlyTagged, setOnlyTagged] = useState(false);
  const [onlyFno, setOnlyFno] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const rows = useMemo(
    () =>
      file.stocks_now
        .filter((s) => s.score === score && (!onlyTagged || tagged(s)) && (!onlyFno || s.fno))
        .sort((a, b) => (tagsFirst && tagged(a) !== tagged(b) ? (tagged(a) ? -1 : 1) : (b.rsi ?? 0) - (a.rsi ?? 0))),
    [file, score, tagsFirst, onlyTagged, onlyFno],
  );
  const c = file.stock_counts;
  const total = Object.values(c).reduce((a, b) => a + b, 0);
  return (
    <div className="card">
      <div className="bm-head">
        <div>
          <h2 style={{ margin: 0 }}>Bull phase stocks</h2>
          <p className="muted small" style={{ margin: "4px 0 0" }}>
            Liquid NSE stocks (₹{file.rules.now_turnover_cr} cr+ a day) on the same three checks, on their own monthly chart. All-time high = the highest
            monthly close in the data (NSE files from {fmtDay(file.rules.stock_data_from)}, or the listing).
          </p>
        </div>
        <div className="rm-seg" role="group" aria-label="Checks passed">
          <button type="button" className={score === 3 ? "active" : ""} onClick={() => { setScore(3); setShown(PAGE); }}>All 3 checks · {c["3"] ?? 0}</button>
          <button type="button" className={score === 2 ? "active" : ""} onClick={() => { setScore(2); setShown(PAGE); }}>2 of 3 · {c["2"] ?? 0}</button>
        </div>
      </div>
      <div className="bm-breadth">
        Of {total} liquid stocks: <strong>{c["3"] ?? 0}</strong> pass all three, <strong>{c["2"] ?? 0}</strong> pass two, {c["1"] ?? 0} one, {c["0"] ?? 0} none.
      </div>
      <div className="rmk-strip">
        <span className="rmk-strip-label">Strong sectors</span>
        {file.strong_sectors.length ? file.strong_sectors.map((x) => <span key={x} className="chip chip-pass">{x}</span>) : <span className="muted">none today</span>}
        <span className="rmk-strip-label" style={{ marginLeft: 10 }}>Leading sectors</span>
        {file.leading_sectors.length ? file.leading_sectors.map((x) => <span key={x} className="chip chip-warn">{x}</span>) : <span className="muted">none today</span>}
      </div>
      <div className="rmk-checks" style={{ marginBottom: 10 }}>
        <label><input type="checkbox" checked={tagsFirst} onChange={(e) => setTagsFirst(e.target.checked)} /> Strong / leading sectors on top</label>
        <label><input type="checkbox" checked={onlyTagged} onChange={(e) => setOnlyTagged(e.target.checked)} /> Only strong / leading sectors</label>
        <label><input type="checkbox" checked={onlyFno} onChange={(e) => setOnlyFno(e.target.checked)} /> Only F&amp;O stocks</label>
      </div>
      <div className="table-wrap">
        <table className="data-table bm-table">
          <thead>
            <tr>
              <th>#</th>
              <th className="bm-left">Stock</th>
              <th className="bm-left">Sector</th>
              <th className="num-cell">Close</th>
              <th className="num-cell">From all-time high</th>
              <th className="num-cell">vs 20-month avg</th>
              <th className="num-cell">Monthly RSI</th>
              <th>ATH</th><th>20 MA</th><th>RSI 60</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).map((s, i) => (
              <tr key={s.s} className={tagged(s) ? "rmk-tagged" : undefined}>
                <td className="muted">{i + 1}</td>
                <td className="bm-left">
                  <Link className="rmk-link" to={`/range-analysis?symbol=${encodeURIComponent(s.s)}`} title={`Open the ${s.s} range sheet`}>
                    <span className="wk-logo"><StockLogo symbol={s.s} /></span>
                    <span className="rmk-name"><span className="rmk-sym">{s.s}</span>{s.n && <span className="rmk-co">{s.n}</span>}</span>
                  </Link>
                </td>
                <td className="bm-left rmk-sector">
                  {s.st && <span className="chip chip-pass">Strong · {s.st}</span>}
                  {s.ld && <span className="chip chip-warn">Leading · {s.ld}</span>}
                  {!s.st && !s.ld && <span className="muted">{s.ind ?? "—"}</span>}
                  {s.fno && <span className="rmk-fno">F&amp;O</span>}
                </td>
                <td className="num-cell">{num(s.close)}</td>
                <td className={`num-cell ${tone(s.ath_gap)}`}>{signed(s.ath_gap)}</td>
                <td className={`num-cell ${tone(s.ma_gap)}`}>{signed(s.ma_gap)}</td>
                <td className="num-cell">{s.rsi?.toFixed(1) ?? "—"}</td>
                <td><Tick ok={s.checks.ath} /></td><td><Tick ok={s.checks.ma} /></td><td><Tick ok={s.checks.rsi} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="rmk-more">
        <span className="muted small">Showing {Math.min(shown, rows.length)} of {rows.length} stocks</span>
        {shown < rows.length && <button type="button" className="secondary-button" onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, rows.length - shown)} more</button>}
      </div>
    </div>
  );
}

function History({ file }: { file: BullFile }) {
  const phases = bigPhases(file);
  const [pick, setPick] = useState(phases.length - 1);
  const names = useMemo(() => {
    // every index / sector any phase has, in the order of the latest phase's returns
    const seen = new Map<string, "broad" | "sector">();
    for (const p of [...phases].reverse()) for (const x of p.indices) if (!seen.has(x.name)) seen.set(x.name, x.group);
    return [...seen.entries()];
  }, [phases]);
  const sel = phases[Math.min(pick, phases.length - 1)];
  if (!phases.length) return null;
  return (
    <>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Big bull markets since 2000</h2>
        <p className="muted small" style={{ marginTop: -6 }}>
          A phase starts on Nifty&apos;s first monthly close with RSI above {file.rules.rsi_bull}. It is over once RSI closes below {file.rules.rsi_end}, and it ends at the
          month RSI last fell below {file.rules.rsi_bull} (a dip that stays above {file.rules.rsi_end} and recovers is a pullback inside it). Only phases of at least
          {" "}{file.rules.min_months} months with Nifty up {file.rules.min_return}% or more.
        </p>
        <div className="table-wrap">
          <table className="data-table bm-table">
            <thead>
              <tr>
                <th className="bm-left">Start</th><th className="bm-left">End</th><th className="num-cell">Years</th>
                <th className="num-cell">Nifty at start</th><th className="num-cell">Nifty at end</th><th className="num-cell">Return</th>
                <th className="num-cell">Highest monthly RSI</th><th className="num-cell">Pullbacks to RSI 60</th><th className="num-cell">Sectors up</th>
              </tr>
            </thead>
            <tbody>
              {phases.map((p) => (
                <tr key={p.start}>
                  <td className="bm-left"><strong className="bm-strong">{monthLabel(p.start)}</strong></td>
                  <td className="bm-left">{p.running ? "running" : monthLabel(p.end)}</td>
                  <td className="num-cell">{p.years.toFixed(1)}</td>
                  <td className="num-cell">{num(p.start_close)}</td>
                  <td className="num-cell">{num(p.end_close)}</td>
                  <td className={`num-cell ${tone(p.return_pct)}`}><strong className="bm-strong">{signed(p.return_pct, 0)}</strong></td>
                  <td className="num-cell">{p.max_rsi.toFixed(1)}</td>
                  <td className="num-cell">{p.pullbacks}</td>
                  <td className="num-cell">{p.sectors_up.up} of {p.sectors_up.of}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Indices and sectors in each bull market</h2>
        <p className="muted small" style={{ marginTop: -6 }}>Return from the start month&apos;s close to the end month&apos;s close. — = the index has no data for that phase.</p>
        <div className="table-wrap">
          <table className="data-table bm-table bm-matrix">
            <thead>
              <tr>
                <th className="bm-left">Index / sector</th>
                {phases.map((p) => <th key={p.start} className="num-cell">{phaseName(p)}</th>)}
              </tr>
            </thead>
            <tbody>
              {names.map(([name, group]) => (
                <tr key={name} className={group === "broad" ? "bm-row-broad" : undefined}>
                  <td className="bm-left">{name}</td>
                  {phases.map((p) => {
                    const x = p.indices.find((i) => i.name === name);
                    const v = x?.return_pct;
                    const heat = v == null ? "" : v >= 300 ? "h4" : v >= 100 ? "h3" : v >= 50 ? "h2" : v >= 0 ? "h1" : "hn";
                    return <td key={p.start} className={`num-cell bm-heat ${heat}`}>{v == null ? "—" : signed(v, 0)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Stocks in each bull market</h2>
        <p className="muted small" style={{ marginTop: -6 }}>
          Stocks that were tradable when the phase started (₹{file.rules.phase_turnover_cr} cr+ a day over the 60 sessions before, price ₹10+) and still traded at
          its end. Stock data starts {fmtDay(file.rules.stock_data_from)}, so an earlier phase has no counts.
        </p>
        <div className="table-wrap">
          <table className="data-table bm-table">
            <thead>
              <tr>
                <th className="bm-left">Phase</th><th className="num-cell">Nifty</th><th className="num-cell">Stocks</th><th className="num-cell">Went up</th>
                <th className="num-cell">+50%</th><th className="num-cell">+200%</th><th className="num-cell">+300%</th><th className="num-cell">+500%</th><th className="num-cell">+1000%</th>
                <th className="num-cell">Median stock</th>
              </tr>
            </thead>
            <tbody>
              {phases.map((p) => (
                <tr key={p.start}>
                  <td className="bm-left"><strong className="bm-strong">{phaseName(p)}</strong> <span className="muted small">{p.years.toFixed(1)} yrs</span></td>
                  <td className={`num-cell ${tone(p.return_pct)}`}>{signed(p.return_pct, 0)}</td>
                  {p.stocks ? (
                    <>
                      <td className="num-cell">{p.stocks.stocks}</td>
                      <td className="num-cell">{p.stocks.up}</td>
                      {["50", "200", "300", "500", "1000"].map((k) => <td key={k} className="num-cell">{p.stocks!.steps[k]}</td>)}
                      <td className={`num-cell ${tone(p.stocks.median_pct)}`}>{signed(p.stocks.median_pct, 0)}</td>
                    </>
                  ) : (
                    <td className="muted" colSpan={8}>no stock data for this phase</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="bm-head">
          <h2 style={{ margin: 0 }}>Leaders of each bull market</h2>
          <div className="rm-seg" role="group" aria-label="Phase">
            {phases.map((p, i) => (
              <button key={p.start} type="button" className={i === pick ? "active" : ""} onClick={() => setPick(i)}>{phaseName(p)}</button>
            ))}
          </div>
        </div>
        {sel && (
          <div className="bm-leaders">
            <div>
              <h3 className="bm-sub">Sectors</h3>
              <ol className="bm-rank">
                {sel.indices.filter((x) => x.group === "sector").map((x) => (
                  <li key={x.name}><span>{x.name}</span><span className={tone(x.return_pct)}>{signed(x.return_pct, 0)}</span></li>
                ))}
              </ol>
            </div>
            <div>
              <h3 className="bm-sub">Top {sel.stocks?.leaders.length ?? 0} stocks</h3>
              {sel.stocks ? (
                <div className="table-wrap">
                  <table className="data-table bm-table">
                    <thead><tr><th>#</th><th className="bm-left">Stock</th><th className="bm-left">Industry</th><th className="num-cell">From</th><th className="num-cell">To</th><th className="num-cell">Return</th></tr></thead>
                    <tbody>
                      {sel.stocks.leaders.map((l, i) => (
                        <tr key={l.s}>
                          <td className="muted">{i + 1}</td>
                          <td className="bm-left">
                            <span className="rmk-link" style={{ cursor: "default" }}>
                              <span className="wk-logo"><StockLogo symbol={l.s} /></span>
                              <span className="rmk-name"><span className="rmk-sym">{l.s}</span>{l.n && <span className="rmk-co">{l.n}</span>}</span>
                            </span>
                          </td>
                          <td className="bm-left muted">{l.ind ?? "—"}</td>
                          <td className="num-cell">{num(l.from)}</td>
                          <td className="num-cell">{num(l.to)}</td>
                          <td className="num-cell bm-pos"><strong className="bm-strong">{signed(l.return_pct, 0)}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted">No stock data for this phase (stock data starts {fmtDay(file.rules.stock_data_from)}).</p>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

export function BullMarketPage() {
  const [file, setFile] = useState<BullFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tick = useEodTick();
  useEffect(() => {
    let alive = true;
    fetchBullMarket()
      .then((f) => alive && (setFile(f), setError(null)))
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [tick]);

  return (
    <div>
      <PageHero
        tone="bull"
        eyebrow="Nifty monthly · RSI 60"
        title="Bull Market"
        subtitle="Is the market in a bull phase? Three monthly checks on Nifty 50, every big bull market since 2000, and the sectors and stocks that pass the same checks today."
        motif={<BullMotif />}
      >
        <span className="hero-pill">All-time high · 20-month average · RSI 60</span>
        {file && <span className="hero-pill hero-pill-soft">NSE close of {fmtDay(file.data_as_of)}</span>}
      </PageHero>
      {error && !file && <div className="error-banner"><div>{error}</div></div>}
      {!file && !error && <div className="card state-block"><div className="state-title">Loading…</div></div>}
      {file && (
        <>
          <Meter file={file} />
          <SectorsNow file={file} />
          <StocksNow file={file} />
          <History file={file} />
          <p className="muted small" style={{ margin: "4px 4px 16px" }}>
            Monthly closes: Nifty and sector indices (index history, then NSE&apos;s daily index files); stocks from NSE&apos;s end-of-day files, split / bonus adjusted.
            Historical study of past market phases; not investment advice.
          </p>
        </>
      )}
    </div>
  );
}
