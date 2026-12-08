import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useChart } from "../chart/ChartContext";
import { InstrumentBadge } from "../components/InstrumentBadge";
import { PageHero, TopBottomMotif } from "../components/PageHero";
import { SectorLogo } from "../components/SectorIcon";
import { StockLogo } from "../components/StockLogo";
import { isStale } from "../context/WeeklyReportContext";
import { useScan } from "../context/ScanContext";
import { eodBust, useEodTick } from "../hooks/useEodTick";
import type { StrategySignal, StrongSector } from "../services/api";

/**
 * Top Bottom Scanner (2026-12-07): SIGNALS ONLY - the stocks whose price is close to their System Point, nothing else
 * (user: "jo system point ke pass hai ussi ka ho", "hame bus signals chahiye trade nhi lena hai").
 *  - BUY tab: strong-sector stocks just BELOW their BUY point (the system is on a SELL), weekly RSI above 60.
 *  - SELL tab: weak-sector stocks just ABOVE their SELL point (the system is on a BUY), weekly RSI below 40.
 *  - "Crossing now": in market hours the live price is already through the point; the signal needs the daily close.
 *  - Triggered tab (owner: "haan triggered tab bhi banwa do"): a finished daily close went through the point in the last
 *    1-10 sessions (setting, default 5), after 5+ sessions on the other side; same sector and weekly RSI rules.
 * The backend (strategies/top_bottom/setup.py) sends every fresh stock up to 5% away; the band chosen here (default 3%)
 * narrows it. Nearest first.
 * Best stocks box (2026-12-08, owner: "leading sector ke best stock aaye usme top bottom me", "leading sector me na ho
 * toh strong sector mese nikalo"): the BUY setups among the leading sector's best stocks (Sector Rotation: the best
 * 3-month sector, its steady leaders); when it has none, the best stocks of today's strong sectors.
 */
const KEY = "Top Bottom";
const BANDS = [1, 2, 3, 5];
const BAND_STORE = "scanner.tbBand";
const WINDOWS = [1, 3, 5, 10];
const WINDOW_STORE = "scanner.tbWindow";
type Side = "BUY" | "SELL";
type Tab = Side | "TRIGGERED";

const num = (v: unknown) => (typeof v === "number" && !Number.isNaN(v) ? v : null);
const inr = (v: unknown) => {
  const n = num(v);
  return n == null ? "—" : `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
type RotSector = {
  key: string; label: string;
  now: { m3: number | null; m6: number | null };
  consistent: { symbol: string; hits: number; years: number }[];
};
const BEST_PER_SECTOR = 5; // the steady leaders the Sector Rotation page shows
const avgRsi = (s: StrongSector) => ((s.rsi.d ?? 0) + (s.rsi.w ?? 0) + (s.rsi.m ?? 0)) / 3;

function savedWindow(): number {
  const b = Number(localStorage.getItem(WINDOW_STORE));
  return WINDOWS.includes(b) ? b : 5;
}
const shortDate = (iso: unknown) =>
  typeof iso === "string" ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "—";

function savedBand(): number {
  const b = Number(localStorage.getItem(BAND_STORE));
  return BANDS.includes(b) ? b : 3;
}

export function TopBottomScannerPage() {
  const { latest, scanning, runScan, runFreshScan, stopScan, progress, cacheAgeSeconds } = useScan();
  const { openChart } = useChart();
  const [tab, setTab] = useState<Tab>("BUY");
  const [band, setBand] = useState(savedBand);
  const [win, setWin] = useState(savedWindow);
  useEffect(() => localStorage.setItem(WINDOW_STORE, String(win)), [win]);
  const [q, setQ] = useState("");
  useEffect(() => localStorage.setItem(BAND_STORE, String(band)), [band]);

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

  const strong = useMemo(() => [...(latest?.strong_sectors ?? [])].sort((a, b) => avgRsi(b) - avgRsi(a)), [latest]);
  const weak = useMemo(() => [...(latest?.weak_sectors ?? [])].sort((a, b) => avgRsi(a) - avgRsi(b)), [latest]);
  const keyOf = useMemo(() => new Map([...strong, ...weak].map((s) => [s.label, s.key])), [strong, weak]);

  const hasTb = !!latest?.strategies && KEY in latest.strategies;
  const bySide = useMemo(() => {
    const out: Record<Tab, StrategySignal[]> = { BUY: [], SELL: [], TRIGGERED: [] };
    for (const s of latest?.strategies?.[KEY] ?? []) {
      if (s.instrument_type === "EQUITY") continue; // F&O stocks only ("future stocks ke hi aaye usme")
      const sd = s.extra.tb_side === "SELL" ? "SELL" : "BUY";
      if (String(s.extra.tb_state ?? "").startsWith("TRIGGERED_")) {
        if ((num(s.extra.sessions_since) ?? 99) < win) out.TRIGGERED.push(s); // today's close = 0 sessions ago
        continue;
      }
      const d = num(s.extra.distance_pct);
      const state = String(s.extra.tb_state ?? "");
      if (d == null || !(state === `NEAR_${sd}` || state === `CROSSING_${sd}`)) continue;
      if (d > band) continue; // the owner's band; a crossing row is through the point (negative) and always shown
      out[sd].push(s);
    }
    for (const k of ["BUY", "SELL"] as Side[]) out[k].sort((a, b) => (num(a.extra.distance_pct) ?? 9) - (num(b.extra.distance_pct) ?? 9));
    out.TRIGGERED.sort((a, b) => (num(a.extra.sessions_since) ?? 99) - (num(b.extra.sessions_since) ?? 99) || a.symbol.localeCompare(b.symbol));
    return out;
  }, [latest, band, win]);

  // Sector Rotation (evening job): the leading sector and every sector's steady leaders
  const tick = useEodTick();
  const [rot, setRot] = useState<RotSector[] | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/eod/rotation.json?${eodBust()}`, { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (alive && j?.sectors) setRot(j.sectors as RotSector[]); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [tick]);
  const leading = useMemo(
    () => (rot ?? []).filter((s) => s.now.m3 != null).sort((a, b) => (b.now.m3 ?? 0) - (a.now.m3 ?? 0) || (b.now.m6 ?? 0) - (a.now.m6 ?? 0))[0] ?? null,
    [rot],
  );
  const best = useMemo(() => {
    if (!leading || !rot) return null;
    const buys = new Map(bySide.BUY.map((s) => [s.symbol, s]));
    type Pick = { s: StrategySignal; sector: RotSector; hits: number; years: number };
    const take = (sec: RotSector, seen: Set<string>): Pick[] =>
      sec.consistent.slice(0, BEST_PER_SECTOR).flatMap((c) => {
        const s = buys.get(c.symbol);
        if (!s || seen.has(c.symbol)) return [];
        seen.add(c.symbol);
        return [{ s, sector: sec, hits: c.hits, years: c.years }];
      });
    const lead = take(leading, new Set());
    if (lead.length) return { from: "leading" as const, picks: lead };
    const strongLabels = new Set(strong.map((x) => x.label));
    const seen = new Set<string>();
    const picks = rot
      .filter((sec) => sec.key !== leading.key && strongLabels.has(sec.label))
      .sort((a, b) => (b.now.m3 ?? -999) - (a.now.m3 ?? -999))
      .flatMap((sec) => take(sec, seen));
    return { from: "strong" as const, picks };
  }, [leading, rot, bySide, strong]);
  const bestSyms = useMemo(() => new Set((best?.picks ?? []).map((p) => p.s.symbol)), [best]);

  const rows = useMemo(() => {
    const s = q.trim().toUpperCase();
    return bySide[tab].filter((x) => !s || x.symbol.includes(s));
  }, [bySide, tab, q]);

  const chart = (s: StrategySignal) =>
    openChart(s.symbol, {
      strategy: KEY, daily_rsi: s.daily_rsi, weekly_rsi: s.weekly_rsi, monthly_rsi: s.monthly_rsi,
      signal_date: s.signal_date, explanation: s.explanation,
    });

  const trig = tab === "TRIGGERED";
  const side: Side = tab === "SELL" ? "SELL" : "BUY";
  const isBuy = side === "BUY";
  const sectors = isBuy ? strong : weak;

  return (
    <div className="page">
      <PageHero
        tone="topbottom"
        eyebrow="F&O stocks · signals only · near the System Point"
        title="Top Bottom Scanner"
        subtitle="Stocks whose price is close to their System Point — BUY in today's strong sectors, SELL in the weakest — and the ones a daily close has just triggered."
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

      {latest && hasTb && leading && best && (
        <section className="card tbs-best">
          <div className="tbs-best-head">
            <SectorLogo sectorKey={leading.key} size={36} />
            <div>
              <span className="tbs-best-eyebrow">Best stocks · BUY setups within {band}%</span>
              <h2>
                {best.from === "leading" ? <>Leading sector: {leading.label}</> : <>From the strong sectors</>}
              </h2>
              <p className="muted small">
                {best.from === "leading"
                  ? `${leading.label} leads on 3 months (${leading.now.m3 != null ? `${leading.now.m3 > 0 ? "+" : ""}${leading.now.m3.toFixed(1)}%` : "—"}). Its steady leaders that are near their BUY point.`
                  : `None of ${leading.label}'s (the leading sector) best stocks is near its BUY point, so these are the best stocks of today's strong sectors.`}
              </p>
            </div>
          </div>
          {best.picks.length === 0 ? (
            <p className="muted small tbs-best-empty">
              No best stock of the leading or the strong sectors is within {band}% of its BUY point right now.
              {band < 5 && " Try a wider band."}
            </p>
          ) : (
            <div className="tbs-best-list">
              {best.picks.map(({ s, sector, hits, years }) => {
                const d = num(s.extra.distance_pct) ?? 0;
                const crossing = s.extra.tb_state === "CROSSING_BUY";
                return (
                  <button key={s.symbol} type="button" className="tbs-best-item" onClick={() => chart(s)} title="Open chart">
                    <span className="wk-logo"><StockLogo symbol={s.symbol} /></span>
                    <span className="tbs-best-text">
                      <b>{s.symbol}</b>
                      <small><SectorLogo sectorKey={sector.key} size={13} /> {sector.label} · {hits}/{years} yrs</small>
                    </span>
                    <span className="tbs-best-num">
                      <small>BUY point</small>
                      <b>{inr(s.extra.system_point)}</b>
                    </span>
                    <span className="tbs-best-num">
                      <small>{crossing ? "Crossing" : "Distance"}</small>
                      <b className="wk-up">{crossing ? "Through" : `${d.toFixed(2)}%`}</b>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section className="card tbs-card">
        <div className="tbs-toolbar">
          <div className="tbs-tabs" role="tablist" aria-label="Signal side">
            {(["BUY", "SELL", "TRIGGERED"] as Tab[]).map((k) => (
              <button
                key={k} role="tab" aria-selected={tab === k}
                className={`tbs-tab tbs-tab-${k.toLowerCase()}${tab === k ? " active" : ""}`}
                onClick={() => setTab(k)}
              >
                {k === "BUY" ? "BUY setups" : k === "SELL" ? "SELL setups" : "Triggered"}
                <span className="tbs-count">{bySide[k].length}</span>
              </button>
            ))}
          </div>
          <div className="tbs-tools">
            {trig ? (
              <div className="tbs-band" role="group" aria-label="How recent">
                <span className="tbs-band-label">Last</span>
                {WINDOWS.map((b) => (
                  <button key={b} className={win === b ? "active" : ""} onClick={() => setWin(b)} aria-pressed={win === b}>{b}d</button>
                ))}
              </div>
            ) : (
              <div className="tbs-band" role="group" aria-label="How close to the point">
                <span className="tbs-band-label">Within</span>
                {BANDS.map((b) => (
                  <button key={b} className={band === b ? "active" : ""} onClick={() => setBand(b)} aria-pressed={band === b}>{b}%</button>
                ))}
              </div>
            )}
            <input className="dash-input tbs-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search symbol" aria-label="Search symbol" />
          </div>
        </div>

        {latest && hasTb && !trig && (
          <div className="tbs-sectors">
            <span className="tbs-sectors-label">{isBuy ? "Strong sectors" : "Weakest sectors"}</span>
            {sectors.length === 0 ? (
              <span className="muted small">{isBuy ? "No strong sector today." : "Run a Fresh Scan to add the weak sectors."}</span>
            ) : sectors.map((s) => (
              <span key={s.key} className="tbs-sector" title={`${s.label}: RSI D ${s.rsi.d?.toFixed(0) ?? "—"} · W ${s.rsi.w?.toFixed(0) ?? "—"} · M ${s.rsi.m?.toFixed(0) ?? "—"}`}>
                <SectorLogo sectorKey={s.key} size={20} />
                {s.label}
                <small>W {s.rsi.w?.toFixed(0) ?? "—"}</small>
              </span>
            ))}
          </div>
        )}

        {!latest ? (
          <p className="muted dash-empty">{scanning ? "Scanning…" : "No scan yet. Run a scan to find the signals."}</p>
        ) : !hasTb ? (
          <p className="muted dash-empty">This scan was made before Top Bottom was added. Run a Fresh Scan.</p>
        ) : rows.length === 0 ? (
          <p className="muted dash-empty">
            {q ? "No stock matches this search." : trig
              ? `No signal confirmed by a daily close in the last ${win} session${win > 1 ? "s" : ""}.`
              : `No ${side} setup within ${band}% of its System Point right now.`}
            {!q && (trig ? win < 10 : band < 5) && <> Try a wider {trig ? "window" : "band"}.</>}
          </p>
        ) : trig ? (
          <div className="table-wrap">
            <table className="dash-signal-table tbs-table">
              <thead>
                <tr>
                  <th>Stock</th>
                  <th>Signal</th>
                  <th className="num-cell">Point</th>
                  <th className="num-cell tbs-hide-sm">Close that confirmed</th>
                  <th className="num-cell tbs-hide-sm">Price now</th>
                  <th className="num-cell">Since signal</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => {
                  const sd = s.extra.tb_side === "SELL" ? "SELL" : "BUY";
                  const sector = typeof s.extra.sector === "string" ? s.extra.sector : "";
                  const sk = keyOf.get(sector);
                  const price = num(s.extra.live_price) ?? num(s.extra.last_close) ?? num(s.extra.current_price);
                  const move = num(s.extra.move_pct);
                  const ago = num(s.extra.sessions_since);
                  return (
                    <tr key={s.symbol} className="clickable-row" title="Open chart" onClick={() => chart(s)}>
                      <td>
                        <div className="dash-stock">
                          <span className="wk-logo"><StockLogo symbol={s.symbol} /></span>
                          <span className="dash-stock-text">
                            <span className="dash-stock-sym">{s.symbol}<InstrumentBadge type={s.instrument_type} /></span>
                            {sector && <span className="dash-stock-sub tbs-stock-sector">{sk && <SectorLogo sectorKey={sk} size={14} />}{sector}</span>}
                          </span>
                        </div>
                      </td>
                      <td>
                        <span className="tbs-trig">
                          <span className={`tbs-side tbs-side-${sd.toLowerCase()}`}>{sd}</span>
                          <span className="tbs-trig-date">{shortDate(s.extra.trigger_date)}<small>{ago === 0 ? "last close" : `${ago} session${ago === 1 ? "" : "s"} ago`}</small></span>
                        </span>
                      </td>
                      <td className="num-cell"><b className="tbs-point">{inr(s.extra.system_point)}</b></td>
                      <td className="num-cell tbs-hide-sm">{inr(s.extra.trigger_close)}</td>
                      <td className="num-cell tbs-hide-sm">{inr(price)}</td>
                      <td className={`num-cell ${move == null ? "muted" : move >= 0 ? "wk-up" : "wk-down"}`}>
                        <b className="tbs-move">{move == null ? "—" : `${move > 0 ? "+" : ""}${move.toFixed(2)}%`}</b>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="dash-signal-table tbs-table">
              <thead>
                <tr>
                  <th>Stock</th>
                  <th className="num-cell tbs-hide-sm">Price</th>
                  <th className="num-cell">{side} point</th>
                  <th className="num-cell">Distance</th>
                  <th className="tbs-hide-sm">Status</th>
                  <th className="num-cell tbs-hide-sm">Weekly RSI</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => {
                  const sector = typeof s.extra.sector === "string" ? s.extra.sector : "";
                  const sk = keyOf.get(sector);
                  const d = num(s.extra.distance_pct) ?? 0;
                  const crossing = s.extra.tb_state === `CROSSING_${side}`;
                  const price = num(s.extra.live_price) ?? num(s.extra.last_close) ?? num(s.extra.current_price);
                  const days = num(s.extra.days_in_state);
                  const fill = crossing ? 100 : Math.max(4, 100 - (d / 5) * 100);
                  return (
                    <tr key={s.symbol} className="clickable-row" title="Open chart" onClick={() => chart(s)}>
                      <td>
                        <div className="dash-stock">
                          <span className="wk-logo"><StockLogo symbol={s.symbol} /></span>
                          <span className="dash-stock-text">
                            <span className="dash-stock-sym">
                              {s.symbol}<InstrumentBadge type={s.instrument_type} />
                              {isBuy && bestSyms.has(s.symbol) && <span className="tbs-best-chip" title="A best stock of the leading / a strong sector">Best</span>}
                            </span>
                            {sector && (
                              <span className="dash-stock-sub tbs-stock-sector">
                                {sk && <SectorLogo sectorKey={sk} size={14} />}{sector}
                              </span>
                            )}
                          </span>
                        </div>
                      </td>
                      <td className="num-cell tbs-hide-sm">{inr(price)}</td>
                      <td className="num-cell"><b className="tbs-point">{inr(s.extra.system_point)}</b></td>
                      <td className="num-cell">
                        <span className={`tbs-dist tbs-dist-${side.toLowerCase()}`}>
                          <span className="tbs-dist-val">{crossing ? "Through" : `${d.toFixed(2)}%`}</span>
                          <span className="tbs-meter" aria-hidden="true"><i style={{ width: `${fill}%` }} /></span>
                        </span>
                      </td>
                      <td className="tbs-hide-sm">
                        {crossing ? (
                          <span className="tbs-status tbs-status-cross">Crossing now · needs close</span>
                        ) : (
                          <span className="tbs-status">{isBuy ? "Below" : "Above"} point{days != null ? ` · ${isBuy ? "SELL" : "BUY"} side ${days}d` : ""}</span>
                        )}
                      </td>
                      <td className={`num-cell tbs-hide-sm ${isBuy ? "wk-up" : "wk-down"}`}>{s.weekly_rsi == null ? "—" : s.weekly_rsi.toFixed(1)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card tbs-how">
        <h2 className="tbs-how-title">How to read it</h2>
        <ul>
          <li><b>{side} point</b> — {isBuy
            ? "the latest confirmed Top (daily close, 1 bar each side). A daily close above it gives the BUY signal."
            : "the latest confirmed Bottom (daily close, 1 bar each side). A daily close below it gives the SELL signal."}</li>
          <li><b>Distance</b> — how far the price is from the point. Only stocks within {band}% are listed, nearest first.</li>
          <li><b>Fresh</b> — the system has been on the other side for at least 5 sessions, so one-day whipsaws stay out.</li>
          <li><b>Triggered</b> — a daily close already went through the point in the last {win} session{win > 1 ? "s" : ""}. "Since signal" = the move from the point, in the signal's direction.</li>
          <li><b>Crossing now</b> — in market hours the price is already through the point; the signal counts only on the daily close.</li>
        </ul>
        <p className="muted small">Signals only, no orders. Same scan as the <Link to="/">Setup Scanner</Link>.</p>
      </section>
    </div>
  );
}
