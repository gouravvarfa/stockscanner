import { useEffect, useMemo, useState } from "react";
import { StockLogo } from "../components/StockLogo";
import { useEodResult } from "../hooks/useEodResult";
import { useMarketOpen } from "../hooks/useMarketOpen";
import { useChart } from "./ChartContext";

const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";

/** One stock's share of a Nifty day: points it moved the index, its own day %, its weight % (backend nifty_contrib). */
type Row = { symbol: string; pts: number; pct: number; w: number; sector: string | null };
type Day = { date: string; rows: Row[]; sum: number; nifty: number | null; nifty_change: number | null };
type Payload = { fitted_at: string | null; days: Day[] };

export const NIFTY_SYMBOLS = new Set(["NIFTY", "NIFTY 50", "NIFTY50"]);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (s: string) => `${Number(s.slice(8, 10))} ${MON[Number(s.slice(5, 7)) - 1]}`;
const pts = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}`;
const SHOW = 6;

/** Sector totals, biggest move first, and the sector that made most of the day's move. */
function bySector(rows: Row[]) {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.sector ?? "Other", (m.get(r.sector ?? "Other") ?? 0) + r.pts);
  return [...m.entries()].map(([sector, p]) => ({ sector, pts: p })).sort((a, b) => Math.abs(b.pts) - Math.abs(a.pts));
}

/**
 * "Aaj Nifty kisne hilaya" (owner, 2026-12-24: "nifty 50 ka chart hai usme din ka yah pata chal sakta hai kya ki kis
 * company ke karan down hai or kis company karan uppar gaya"): under the Nifty chart, the stocks that pulled the index
 * up and the ones that dragged it down, in Nifty points. Today follows Angel One's live ticks in market hours; earlier
 * sessions are one tap away. Weights are fitted from prices (NSE's weight APIs refuse automated clients), so points
 * can differ from NSE's by a few; the order does not.
 */
export function NiftyMovers() {
  // on the Top Down Approach page, under India (owner, 2026-12-24: "jo nifty wala part hai usko top down approach me
  // rakhna"), always open
  const open = true;
  const marketOpen = useMarketOpen(); // a page open from before 9:15 goes live when the session starts
  // "ispar chart lao" (owner, 2026-12-24): a stock opens its chart, the header button the Nifty's
  const { openChart } = useChart();
  // past sessions: the evening NSE file (eod/nifty_movers.json); today: the live stream below
  const data = useEodResult<Payload>("nifty_movers");
  const [live, setLive] = useState<Day | null>(null);
  const [pick, setPick] = useState(0);

  useEffect(() => {
    if (!open) return;
    const src = new EventSource(`${API_BASE}/api/nifty/contributors/live`);
    src.addEventListener("live", (e) => {
      try {
        const p = JSON.parse((e as MessageEvent).data) as Omit<Day, "date">;
        setLive({ ...p, date: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) });
      } catch { /* a bad message is skipped */ }
    });
    src.addEventListener("status", (e) => {
      try { if (JSON.parse((e as MessageEvent).data).market !== "MARKET_OPEN") src.close(); } catch { src.close(); }
    });
    src.onerror = () => src.close();
    return () => src.close();
  }, [open, marketOpen]);

  // today live replaces today's row of the daily list (or comes first when the list ends yesterday)
  const days = useMemo(() => {
    const list = data?.days ?? [];
    if (!live) return list;
    return [live, ...list.filter((d) => d.date !== live.date)];
  }, [data, live]);
  const day = days[Math.min(pick, Math.max(0, days.length - 1))];
  const up = day ? day.rows.filter((r) => r.pts > 0).slice(0, SHOW) : [];
  const down = day ? day.rows.filter((r) => r.pts < 0).sort((a, b) => a.pts - b.pts).slice(0, SHOW) : [];
  const pulled = day ? day.rows.filter((r) => r.pts > 0).reduce((s, r) => s + r.pts, 0) : 0;
  const dragged = day ? day.rows.filter((r) => r.pts < 0).reduce((s, r) => s + r.pts, 0) : 0;
  const sectors = day ? bySector(day.rows) : [];
  const lead = sectors[0];
  const max = Math.max(1, ...up.map((r) => r.pts), ...down.map((r) => -r.pts));
  const isLive = !!live && day?.date === live.date && pick === 0;

  return (
    <section className="card nm" id="td-movers" aria-label="Who moved the Nifty">
      <div className="mw-head nm-head">
        <h2>Who moved the Nifty{day ? ` · ${dayLabel(day.date)}` : ""}</h2>
        {day && (
          <span className="nm-sum">
            <span className="nm-up">Up {pts(pulled)}</span>
            <span className="nm-down">Down {pts(dragged)}</span>
            <span>= Nifty {pts(day.nifty_change ?? day.sum)}</span>
            {isLive && <span className="nm-live">● live</span>}
          </span>
        )}
        <button type="button" className="ors-link nm-chart-btn" onClick={() => openChart("NIFTY")}>Nifty chart</button>
      </div>
      {open && (
        <div className="nm-body">
          {data === undefined && !live && <p className="muted small">Loading the Nifty movers…</p>}
          {data === null && !live && <p className="muted small">The Nifty movers could not be loaded. Try again in a minute.</p>}
          {day && (
            <>
              <div className="nm-days" role="tablist" aria-label="Session">
                {days.slice(0, 10).map((d, i) => (
                  <button key={d.date} type="button" role="tab" aria-selected={i === pick} className={i === pick ? "active" : ""} onClick={() => setPick(i)}>
                    {i === 0 && live && d.date === live.date ? "Today" : dayLabel(d.date)}
                    <small className={(d.nifty_change ?? d.sum) >= 0 ? "nm-up" : "nm-down"}>{pts(d.nifty_change ?? d.sum)}</small>
                  </button>
                ))}
              </div>
              {lead && Math.abs(day.nifty_change ?? day.sum) > 0.5 && (
                <p className="nm-note">
                  <b>{lead.sector}</b> moved the Nifty {pts(lead.pts)} points
                  {sectors[1] ? <>, then {sectors[1].sector} {pts(sectors[1].pts)}</> : null}.
                </p>
              )}
              <div className="nm-cols">
                <MoverList title="Pulled it up" rows={up} max={max} kind="up" onOpen={(s) => openChart(s)} />
                <MoverList title="Dragged it down" rows={down} max={max} kind="down" onOpen={(s) => openChart(s)} />
              </div>
              <p className="nm-foot">Points = the stock's weight × its move. Weights are worked out from prices{data?.fitted_at ? ` (${data.fitted_at})` : ""}, so they can differ from NSE's by a few points.</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function MoverList({ title, rows, max, kind, onOpen }: { title: string; rows: Row[]; max: number; kind: "up" | "down"; onOpen: (symbol: string) => void }) {
  return (
    <div className="nm-col">
      <div className="nm-col-head">{title}</div>
      {rows.length === 0 ? <p className="muted small">None</p> : (
        <ul>
          {rows.map((r) => (
            <li key={r.symbol} role="button" tabIndex={0} onClick={() => onOpen(r.symbol)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(r.symbol); }}
              title={`Open the ${r.symbol} chart · weight ${r.w.toFixed(1)}%, ${r.pct > 0 ? "+" : ""}${r.pct.toFixed(2)}% today`}>
              <span className="wk-logo"><StockLogo symbol={r.symbol} /></span>
              <span className="nm-sym">{r.symbol}<small>{r.pct > 0 ? "+" : ""}{r.pct.toFixed(2)}% · {r.w.toFixed(1)}%</small></span>
              <span className="nm-bar"><span className={`nm-fill nm-fill-${kind}`} style={{ width: `${(Math.abs(r.pts) / max) * 100}%` }} /></span>
              <b className={kind === "up" ? "nm-up" : "nm-down"}>{pts(r.pts)}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
