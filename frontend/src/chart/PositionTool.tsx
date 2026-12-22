import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Long / Short position tool on the chart (owner, 22 Dec 2026: "long or short wala tool chahiye, apne app lot bhi bata
 * de, setting me capital manually dal sake, lot future lot ke according le").
 * Pick Long or Short, click the chart for the entry; stop-loss (1%) and target (2R) are set and can be dragged or typed.
 * Lots = capital x risk % / (risk per share x futures lot size); the lot size comes from the stock's futures contract
 * (Angel One), or a manual lot size from the settings. Planning only - nothing here places an order.
 */

const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";
const STORE = "scanner.positionTool";
const CALC_STORE = "scanner.positionCalc"; // capital / risk shared with the header's Qty calc

type Side = "long" | "short";
type Pos = { side: Side; entry: number; sl: number; tgt: number; l0: number; l1: number };
type DragKey = "entry" | "sl" | "tgt" | "right" | "move";
type Settings = { capital: string; risk: string; lotMode: "auto" | "manual"; lot: string; seg: "fut" | "eq"; eqMode: "cnc" | "mis"; lev: string };
export type ChartGeom = { priceAt: (y: number) => number | null; yOf: (p: number) => number | null; lastClose: () => number | null; setInteractive: (on: boolean) => void;
  logicalAt: (x: number) => number | null; xOfLogical: (l: number) => number | null };

function loadSettings(): Settings {
  let calc: { capital?: string; risk?: string } = {};
  try { calc = JSON.parse(localStorage.getItem(CALC_STORE) ?? "{}"); } catch { /* none */ }
  try {
    const j = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    return { capital: j.capital ?? calc.capital ?? "", risk: j.risk ?? calc.risk ?? "1", lotMode: j.lotMode === "manual" ? "manual" : "auto", lot: j.lot ?? "", seg: j.seg === "eq" ? "eq" : "fut", eqMode: j.eqMode === "mis" ? "mis" : "cnc", lev: j.lev ?? "5" };
  } catch {
    return { capital: calc.capital ?? "", risk: calc.risk ?? "1", lotMode: "auto", lot: "", seg: "fut", eqMode: "cnc", lev: "5" };
  }
}
const num = (s: string) => Number(String(s).replace(/[^\d.]/g, ""));
const inr = (v: number) => `₹${Math.round(v).toLocaleString("en-IN")}`;
const px = (v: number) => (v >= 1000 ? v.toFixed(1) : v.toFixed(2));
const lotCache = new Map<string, number | null>();

/** Futures lot size of a stock or index (nearest expiry), null when it has no future. */
function useLotSize(symbol: string): { lot: number | null; loading: boolean } {
  const key = symbol.replace(/-EQ$/i, "").replace(/^NIFTY 50$/i, "NIFTY").replace(/^NIFTY BANK$/i, "BANKNIFTY").trim().toUpperCase();
  const [lot, setLot] = useState<number | null>(lotCache.get(key) ?? null);
  const [loading, setLoading] = useState(!lotCache.has(key));
  useEffect(() => {
    if (lotCache.has(key)) { setLot(lotCache.get(key) ?? null); setLoading(false); return; }
    let live = true;
    setLoading(true);
    fetch(`${API_BASE}/api/top-bottom/futures/contracts/${encodeURIComponent(key)}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: { expiry: string; lot_size: number }[]) => {
        const near = [...(rows ?? [])].sort((a, b) => a.expiry.localeCompare(b.expiry))[0];
        const v = near?.lot_size ?? null;
        lotCache.set(key, v);
        if (live) { setLot(v); setLoading(false); }
      })
      .catch(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [key]);
  return { lot, loading };
}

type Margin = { intraday_per_share?: number | null; delivery_per_share?: number | null; intraday_leverage?: number | null;
  lot_size?: number; future_per_lot?: number | null; future_intraday_per_lot?: number | null };
/** Angel One's real margin for this stock at this price (refetched when the entry moves by about 1%). */
function useMargin(symbol: string, price: number | null, side: Side, lot: number | null): Margin | null {
  const key = price ? Math.round(Math.log(price) * 100) : 0; // about a 1% bucket
  const [m, setM] = useState<Margin | null>(null);
  useEffect(() => {
    if (!price) { setM(null); return; }
    let live = true;
    const t = setTimeout(() => {
      fetch(`${API_BASE}/api/margin/${encodeURIComponent(symbol.replace(/-EQ$/i, ""))}?price=${price.toFixed(2)}&side=${side}&lot=${lot ?? 0}`)
        .then((r) => (r.ok ? r.json() : null)).then((d) => { if (live) setM(d); }).catch(() => { if (live) setM(null); });
    }, 400);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, key, side, lot]);
  return m;
}

export function PositionTool({ symbol, geom, wrapRef, extra }: { symbol: string; geom: ChartGeom; wrapRef: React.RefObject<HTMLDivElement | null>; extra?: React.ReactNode }) {
  const [placing, setPlacing] = useState<Side | null>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const [settings, setSettingsState] = useState<Settings>(loadSettings);
  const [showSet, setShowSet] = useState(false);
  const [mini, setMini] = useState(false);
  // the details card can be dragged anywhere inside the chart by its title bar; remembered on this device
  const [cardAt, setCardAt] = useState<{ x: number; y: number } | null>(() => {
    try { return JSON.parse(localStorage.getItem("scanner.positionTool.screen") ?? "null"); } catch { return null; }
  });
  const cardRef = useRef<HTMLDivElement | null>(null);
  const cardDrag = useRef<{ dx: number; dy: number } | null>(null);
  const startCardDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const r = cardRef.current?.getBoundingClientRect();
    if (!r) return;
    e.preventDefault();
    cardDrag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    geom.setInteractive(false);
  };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      // anywhere on the screen (owner: "poori screen me drag ho"), kept fully visible
      const d = cardDrag.current, c = cardRef.current;
      if (!d || !c) return;
      const x = Math.min(Math.max(0, e.clientX - d.dx), window.innerWidth - c.offsetWidth);
      const y = Math.min(Math.max(0, e.clientY - d.dy), window.innerHeight - 40);
      setCardAt({ x, y });
    };
    const up = () => {
      if (!cardDrag.current) return;
      cardDrag.current = null;
      geom.setInteractive(true);
      setCardAt((cur) => { if (cur) localStorage.setItem("scanner.positionTool.screen", JSON.stringify(cur)); return cur; });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  });
  const [, setFrame] = useState(0);
  const drag = useRef<{ k: DragKey; y0: number; x0: number; start: Pos } | null>(null);
  const { lot: autoLot, loading } = useLotSize(symbol);
  const setSettings = (s: Settings) => { setSettingsState(s); localStorage.setItem(STORE, JSON.stringify(s)); };

  useEffect(() => { setPos(null); setPlacing(null); }, [symbol]);
  // follow the chart while it is panned / zoomed
  useEffect(() => {
    if (!pos) return;
    let id = 0;
    let sig = "";
    const loop = () => { const k = `${geom.yOf(1000)}|${geom.yOf(1)}|${geom.xOfLogical(0)}|${geom.xOfLogical(100)}|${geom.lastClose?.() ?? ""}`; if (k !== sig) { sig = k; setFrame((f) => (f + 1) % 1e6); } id = requestAnimationFrame(loop); };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [pos]);

  const yRel = (e: { clientY: number }) => e.clientY - (wrapRef.current?.getBoundingClientRect().top ?? 0);
  const xRel = (e: { clientX: number }) => e.clientX - (wrapRef.current?.getBoundingClientRect().left ?? 0);
  const place = (e: React.MouseEvent) => {
    const p = geom.priceAt(yRel(e)), l = geom.logicalAt(xRel(e));
    if (p == null || l == null || !placing) return;
    // stop ~70 px away on screen (never under 0.5%), like TradingView's default box
    const y = yRel(e), p2 = geom.priceAt(y + 70);
    const d = Math.min(p * 0.03, Math.max(p * 0.005, p2 != null ? Math.abs(p - p2) : p * 0.01));
    const span = Math.max(12, ((geom.logicalAt(xRel(e) + 240) ?? l + 20) - l));
    const box = { entry: p, l0: Math.round(l), l1: Math.round(l + span) };
    setPos(placing === "long" ? { side: "long", ...box, sl: p - d, tgt: p + 2 * d } : { side: "short", ...box, sl: p + d, tgt: p - 2 * d });
    setPlacing(null);
  };
  const startDrag = (k: DragKey) => (e: React.PointerEvent) => {
    if (!pos) return;
    e.preventDefault(); e.stopPropagation();
    drag.current = { k, y0: yRel(e), x0: xRel(e), start: pos };
    geom.setInteractive(false);
  };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const p = geom.priceAt(yRel(e)), l = geom.logicalAt(xRel(e));
      if (p == null) return;
      const st = d.start;
      if (d.k === "move") {
        const p0 = geom.priceAt(d.y0), lx0 = geom.logicalAt(d.x0);
        if (p0 == null || l == null || lx0 == null) return;
        const dp = p - p0, dl = Math.round(l - lx0);
        setPos({ ...st, entry: st.entry + dp, sl: st.sl + dp, tgt: st.tgt + dp, l0: st.l0 + dl, l1: st.l1 + dl });
      } else if (d.k === "right") {
        if (l != null) setPos({ ...st, l1: Math.max(st.l0 + 2, Math.round(l)) });
      } else setPos({ ...st, [d.k]: p });
    };
    const up = () => { if (drag.current) { drag.current = null; geom.setInteractive(true); } };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
  });

  // 2026-12-22 (owner: "futures wale stocks me dono dikhe ek sath"): an F&O stock shows futures lots AND equity
  // shares side by side; a stock with no future shows shares only
  const hasFut = settings.lotMode === "manual" || autoLot != null;
  const lotSize = settings.lotMode === "manual" ? Math.max(1, Math.round(num(settings.lot)) || 1) : autoLot ?? 1;
  const isFut = hasFut; // the box label and the folded card use futures when there are any
  const capital = num(settings.capital), riskPct = num(settings.risk);
  const ltp = geom.lastClose();
  const mg = useMargin(symbol, pos?.entry ?? null, pos?.side ?? "long", hasFut ? lotSize : null);
  // equity: Delivery pays the full value in cash; Intraday uses Angel One's real margin for this stock (its leverage),
  // or the leverage from the settings when Angel One does not answer
  const misLev = mg?.intraday_leverage && mg.intraday_leverage > 0 ? mg.intraday_leverage : Math.max(1, num(settings.lev) || 5);
  const lev = settings.eqMode === "mis" ? misLev : 1;
  const calc = pos && (() => {
    const perShare = Math.abs(pos.entry - pos.sl), reward = Math.abs(pos.tgt - pos.entry);
    const wrong = pos.side === "long" ? !(pos.sl < pos.entry && pos.tgt > pos.entry) : !(pos.sl > pos.entry && pos.tgt < pos.entry);
    const budget = capital * riskPct / 100;
    const dir = pos.side === "long" ? 1 : -1;
    const leg = (lot: number, cashCap: boolean) => {
      const byRisk = perShare > 0 && budget > 0 ? Math.floor(budget / (perShare * lot)) : 0;
      const units = cashCap ? Math.min(byRisk, pos.entry > 0 ? Math.floor((capital * lev) / pos.entry) : 0) : byRisk;
      const qty = units * lot;
      return { units, qty, lot, capped: cashCap && units < byRisk, loss: qty * perShare, gain: qty * reward, value: qty * pos.entry,
        perUnit: perShare * lot, margin: cashCap ? (qty * pos.entry) / lev : null, now: ltp != null ? qty * (ltp - pos.entry) * dir : null };
    };
    const fut = hasFut ? leg(lotSize, false) : null;
    const eq = leg(1, true);
    const main = fut ?? eq;
    return { perShare, reward, rr: perShare ? reward / perShare : 0, wrong, budget, fut, eq,
      lots: main.units, qty: main.qty, risk: main.loss, gain: main.gain, perLot: main.perUnit };
  })();

  const box = (() => {
    if (!pos || !calc) return null;
    const ye = geom.yOf(pos.entry), ys = geom.yOf(pos.sl), yt = geom.yOf(pos.tgt);
    const x0 = geom.xOfLogical(pos.l0), x1 = geom.xOfLogical(pos.l1);
    if (ye == null || ys == null || yt == null || x0 == null || x1 == null) return null;
    const maxR = (wrapRef.current?.clientWidth ?? 9999) - 64; // keep clear of the price scale
    const left = Math.min(x0, x1), width = Math.max(24, Math.min(Math.abs(x1 - x0), maxR - left));
    const pct = (v: number) => `${((Math.abs(v - pos.entry) / pos.entry) * 100).toFixed(2)}%`;
    const qtyTxt = isFut ? `${calc.lots} lot${calc.lots === 1 ? "" : "s"} · ${calc.qty.toLocaleString("en-IN")} qty` : `${calc.qty.toLocaleString("en-IN")} shares`;
    return (
      <div className="pt-box" style={{ left, width }}>
        <div className="pt-zone gain" style={{ top: Math.min(ye, yt), height: Math.abs(ye - yt) }} onPointerDown={startDrag("move")} />
        <div className="pt-zone loss" style={{ top: Math.min(ye, ys), height: Math.abs(ye - ys) }} onPointerDown={startDrag("move")} />
        <div className="pt-edge tgt" style={{ top: yt }} onPointerDown={startDrag("tgt")} title="Drag the target" />
        <div className="pt-edge sl" style={{ top: ys }} onPointerDown={startDrag("sl")} title="Drag the stop loss" />
        <div className="pt-edge entry" style={{ top: ye }} onPointerDown={startDrag("entry")} title="Drag the entry" />
        <div className="pt-handle" style={{ top: ye, left: width }} onPointerDown={startDrag("right")} title="Drag to widen" />
        <span className={`pt-lbl tgt ${yt < ye ? "above" : "below"}`} style={{ top: yt }}>Target {px(pos.tgt)} ({pct(pos.tgt)}) · +{inr(calc.gain)}</span>
        <span className={`pt-lbl sl ${ys < ye ? "above" : "below"}`} style={{ top: ys }}>Stop {px(pos.sl)} ({pct(pos.sl)}) · −{inr(calc.risk)}</span>
        <span className={`pt-lbl mid ${pos.side}`} style={{ top: ye }} onPointerDown={startDrag("move")}>
          {pos.side === "long" ? "Long" : "Short"} {px(pos.entry)} · {calc.wrong ? "check SL / target" : capital ? qtyTxt : "set capital ⚙"} · RR {calc.rr.toFixed(2)}
        </span>
      </div>
    );
  })();
  const RISKS = [0.5, 1, 1.5, 2];
  const field = (k: keyof Omit<Pos, "side">, label: string) => pos && (
    <label className="pt-f"><span>{label}</span>
      <input type="number" step="0.05" value={Number(pos[k].toFixed(2))} onChange={(e) => { const v = Number(e.target.value); if (v > 0) setPos({ ...pos, [k]: v }); }} /></label>
  );

  return (
    <>
      <div className="pt-buttons">
        {extra}
        <button type="button" className={`chart-toolbar-btn pt-btn long${placing === "long" ? " active" : ""}`} title="Long position: click the chart for the entry"
          onClick={() => setPlacing(placing === "long" ? null : "long")}>▲ Long</button>
        <button type="button" className={`chart-toolbar-btn pt-btn short${placing === "short" ? " active" : ""}`} title="Short position: click the chart for the entry"
          onClick={() => setPlacing(placing === "short" ? null : "short")}>▼ Short</button>
        <button type="button" className="chart-toolbar-btn chart-icon-btn" title="Position settings: capital, risk, lot size" aria-label="Position settings" onClick={() => setShowSet(!showSet)}>⚙</button>
        {pos && <button type="button" className="chart-toolbar-btn pt-del" title="Delete the position" aria-label="Delete the position" onClick={() => { setPos(null); setShowSet(false); }}>🗑 Delete</button>}
        {showSet && (
          <div className="pt-settings" role="dialog" aria-label="Position settings">
            <b>Position settings</b>
            <label className="pt-f"><span>Capital (₹)</span>
              <input inputMode="numeric" value={settings.capital ? Number(num(settings.capital)).toLocaleString("en-IN") : ""} placeholder="e.g. 10,00,000"
                onChange={(e) => setSettings({ ...settings, capital: e.target.value.replace(/[^\d]/g, "") })} /></label>
            <label className="pt-f"><span>Risk per trade (%)</span>
              <input type="number" step="0.25" min="0.1" value={settings.risk} onChange={(e) => setSettings({ ...settings, risk: e.target.value })} /></label>
            <div className="pt-f"><span>Lot size</span>
              <div className="pt-seg">
                <button type="button" className={settings.lotMode === "auto" ? "on" : ""} onClick={() => setSettings({ ...settings, lotMode: "auto" })}>Futures lot{autoLot ? ` (${autoLot})` : ""}</button>
                <button type="button" className={settings.lotMode === "manual" ? "on" : ""} onClick={() => setSettings({ ...settings, lotMode: "manual" })}>Manual</button>
              </div></div>
            {settings.lotMode === "manual" && (
              <label className="pt-f"><span>Manual lot size</span>
                <input type="number" min="1" value={settings.lot} placeholder="e.g. 75" onChange={(e) => setSettings({ ...settings, lot: e.target.value })} /></label>
            )}
            <label className="pt-f"><span>Intraday leverage (equity)</span>
              <input type="number" min="1" max="20" step="1" value={settings.lev} onChange={(e) => setSettings({ ...settings, lev: e.target.value })} /></label>
            <small className="muted">{settings.lotMode === "auto" ? (loading ? "Finding the futures lot..." : autoLot ? `${symbol} futures lot: ${autoLot}` : `${symbol} has no future - sized in shares`) : "Your lot size is used for every chart."}</small>
            <button type="button" className="chart-toolbar-btn" onClick={() => setShowSet(false)}>Done</button>
          </div>
        )}
      </div>

      <div className="pt-overlay">
        {placing && <div className="pt-catch" onClick={place}><span>Click the chart for the {placing} entry</span></div>}
        {pos && calc && (
          <>
            {box}
            {createPortal(<div ref={cardRef} className={`pt-card pt-card-float ${pos.side}`}
              style={(() => {
                const w = wrapRef.current?.getBoundingClientRect();
                const at = cardAt ?? (w ? { x: w.left + 10, y: w.top + 84 } : { x: 20, y: 120 });
                return { left: Math.min(at.x, window.innerWidth - 240), top: Math.min(at.y, window.innerHeight - 40), maxHeight: `calc(100vh - ${Math.max(8, Math.min(at.y, window.innerHeight - 40))}px - 8px)` };
              })()}>
              <div className="pt-card-head" onPointerDown={startCardDrag} title="Drag to move this card"><b>{pos.side === "long" ? "▲ Long" : "▼ Short"} · {symbol}</b>
                <span><button type="button" className="pt-x" aria-label={mini ? "Show details" : "Hide details"} title={mini ? "Show details" : "Hide details"} onClick={() => setMini(!mini)}>{mini ? "▢" : "–"}</button>
                <button type="button" className="pt-x" aria-label="Remove position" title="Remove" onClick={() => setPos(null)}>✕</button></span></div>
              {mini ? <div className="pt-mini">{calc.wrong ? "Check SL / target" : capital ? (calc.lots === 0 ? `0 ${isFut ? "lots" : "shares"}: 1 ${isFut ? "lot" : "share"} risks ${inr(calc.perLot)}, budget ${inr(calc.budget)}` : `${isFut ? `${calc.lots} lots · ${calc.qty} qty` : `${calc.qty} shares`} · risk ${inr(calc.risk)} · RR ${calc.rr.toFixed(2)}`) : "Set capital in ⚙"}</div> : <>
              <div className="pt-fields">{field("entry", "Entry")}{field("sl", "Stop loss")}{field("tgt", "Target")}</div>
              <div className="pt-f"><span>Risk per trade</span>
                <div className="pt-seg">
                  {RISKS.map((r) => <button key={r} type="button" className={riskPct === r ? "on" : ""} onClick={() => setSettings({ ...settings, risk: String(r) })}>{r}%</button>)}
                  <input className="pt-risk-in" type="number" step="0.25" min="0.1" aria-label="Risk %" value={settings.risk} onChange={(e) => setSettings({ ...settings, risk: e.target.value })} />
                </div></div>
              <div className="pt-capline"><span>Capital {capital ? inr(capital) : "-"}</span><button type="button" className="tp-link" onClick={() => setShowSet(true)}>Change</button></div>
              {calc.wrong ? <p className="pt-warn">{pos.side === "long" ? "For a long, SL must be below the entry and the target above it." : "For a short, SL must be above the entry and the target below it."}</p>
                : !capital ? <p className="pt-warn">Set your capital in ⚙ settings to see the lots.</p> : (
                <div className="pt-out">
                  <div className={`pt-legs${calc.fut ? " two" : ""}`}>
                    {([calc.fut && ["Futures", calc.fut], ["Equity", calc.eq]].filter(Boolean) as [string, NonNullable<typeof calc.fut>][]).map(([name, g]) => (
                      <div key={name} className="pt-leg">
                        <small>{name}</small>
                        <b>{g.units.toLocaleString("en-IN")} <span>{name === "Futures" ? (g.units === 1 ? "lot" : "lots") : "shares"}</span></b>
                        <small className="muted">{name === "Futures" ? `${g.qty.toLocaleString("en-IN")} qty · lot ${g.lot}` : g.capped ? "limited by capital" : settings.eqMode === "mis" ? `intraday · ${lev}x` : "delivery"}</small>
                        {name === "Equity" && (
                          <div className="pt-seg pt-eqmode">
                            <button type="button" className={settings.eqMode === "cnc" ? "on" : ""} onClick={() => setSettings({ ...settings, eqMode: "cnc" })}>Delivery</button>
                            <button type="button" className={settings.eqMode === "mis" ? "on" : ""} onClick={() => setSettings({ ...settings, eqMode: "mis" })}>Intraday</button>
                          </div>
                        )}
                        {g.qty > 0 && <div className="pt-do">{pos.side === "long" ? "Buy" : "Sell"} <b>{g.qty.toLocaleString("en-IN")}</b> {name === "Futures" ? `qty (${g.units} lot${g.units === 1 ? "" : "s"})` : "shares"} at <b>{px(pos.entry)}</b> = <b>{inr(g.value)}</b></div>}
                        <div className="pt-pl up"><span>At target</span><b>+{inr(g.gain)}</b></div>
                        <div className="pt-pl down"><span>At stop</span><b>−{inr(g.loss)}</b></div>
                        {g.now != null && g.qty > 0 && <div className={`pt-pl ${g.now >= 0 ? "up" : "down"}`}><span>At {px(ltp!)} now</span><b>{g.now >= 0 ? "+" : "−"}{inr(Math.abs(g.now))}</b></div>}
                        <div className="pt-pl"><span>Value</span><b>{inr(g.value)}</b></div>
                        {name === "Futures" && mg?.future_per_lot && <div className="pt-pl"><span>Margin (Angel One)</span><b>{inr(mg.future_per_lot * g.units)} · {inr(mg.future_per_lot)}/lot</b></div>}
                        {name === "Equity" && <div className="pt-pl"><span>1 share</span><b>{inr(pos.entry)} delivery · {inr(mg?.intraday_per_share ?? pos.entry / misLev)} intraday{mg?.intraday_per_share ? "" : " (est.)"}</b></div>}
                        {g.margin != null && <div className="pt-pl"><span>{settings.eqMode === "mis" ? `Margin (${lev.toFixed(1).replace(/\.0$/, "")}x${mg?.intraday_leverage ? ", Angel One" : ", est."})` : "Cash needed"}</span><b>{inr(g.margin)}</b></div>}
                        {name === "Equity" && capital > 0 && (
                          <div className="pt-pl"><span>Max with capital</span>
                            <b>{Math.floor(capital / pos.entry).toLocaleString("en-IN")} delivery · {Math.floor(capital / (mg?.intraday_per_share ?? pos.entry / misLev)).toLocaleString("en-IN")} intraday</b></div>
                        )}
                        {name === "Equity" && g.qty > 0 && (
                          <div className="pt-mode-note">
                            {settings.eqMode === "mis"
                              ? <>Intraday blocks <b>{inr(g.qty * (mg?.intraday_per_share ?? pos.entry / misLev))}</b> instead of <b>{inr(g.value)}</b> in delivery{g.capped ? "" : ` · shares stay ${g.qty} because your ${riskPct}% risk sets them`}</>
                              : <>Delivery needs <b>{inr(g.value)}</b> cash · intraday would block only <b>{inr(g.qty * (mg?.intraday_per_share ?? pos.entry / misLev))}</b></>}
                          </div>
                        )}
                        {g.units === 0 && <small className="pt-warn">1 {name === "Futures" ? "lot" : "share"} risks {inr(g.perUnit)} &gt; budget</small>}
                      </div>
                    ))}
                  </div>
                  <ul>
                    <li><span>Risk / share</span><b>{px(calc.perShare)} ({((calc.perShare / pos.entry) * 100).toFixed(2)}%)</b></li>
                    <li><span>Risk budget</span><b>{inr(calc.budget)} ({riskPct}% of {inr(capital)})</b></li>
                    <li><span>Return at target</span><b className="up">+{((calc.gain / capital) * 100).toFixed(2)}% of capital</b></li>
                    <li><span>Reward : risk</span><b>1 : {calc.rr.toFixed(2)}</b></li>
                  </ul>
                </div>
              )}
              </>}
              {!mini && <small className="muted">Drag the box edges for entry, SL and target, the middle to move it, the right dot to widen · planning only, no order is placed</small>}
            </div>, document.body)}
          </>
        )}
      </div>
    </>
  );
}
