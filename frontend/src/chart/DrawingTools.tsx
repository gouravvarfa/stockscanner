import { useEffect, useRef, useState } from "react";
import type { ChartGeom } from "./PositionTool";

/**
 * Chart drawings (owner, 22 Dec 2026): horizontal line, trend line and trend channel, like TradingView.
 * A "+" sits on the price scale next to the crosshair: tap it for a horizontal line at that price, a trend line or a
 * trend channel (the ✎ button above the chart opens the same menu on touch screens). Handles are circles: in the
 * middle of a horizontal line, on both ends of a trend line, on all four corners of a channel. Tap a drawing to
 * select it, drag a handle (or the line) to move it, Delete removes it. Saved per stock on this device.
 */

type Pt = { l: number; p: number }; // logical bar index, price
type Drawing =
  | { id: string; kind: "h"; p: number; color: string }
  | { id: string; kind: "trend"; a: Pt; b: Pt; color: string }
  | { id: string; kind: "channel"; a: Pt; b: Pt; off: number; color: string };
type Kind = Drawing["kind"];

const COLORS = ["#2563eb", "#dc2626", "#16a34a", "#f59e0b", "#9333ea", "#0f172a"];
const key = (s: string) => `scanner.drawings.${s.toUpperCase()}`;
const load = (s: string): Drawing[] => { try { return JSON.parse(localStorage.getItem(key(s)) ?? "[]"); } catch { return []; } };
const uid = () => Math.random().toString(36).slice(2, 9);
const fmt = (v: number) => (v >= 1000 ? v.toFixed(1) : v.toFixed(2));

export function DrawingTools({ symbol, geom, wrapRef, menuSlot }: {
  symbol: string; geom: ChartGeom; wrapRef: React.RefObject<HTMLDivElement | null>; menuSlot?: (open: () => void) => void;
}) {
  const [items, setItemsState] = useState<Drawing[]>(() => load(symbol));
  const [sel, setSel] = useState<string | null>(null);
  const [hoverY, setHoverY] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ y: number; p: number } | null>(null);
  const [placing, setPlacing] = useState<{ kind: Kind; pts: Pt[] } | null>(null);
  const [ghost, setGhost] = useState<Pt | null>(null);
  const [color, setColor] = useState(COLORS[0]);
  const [, setFrame] = useState(0);
  const drag = useRef<{ id: string; h: string; start: Drawing; p0: number; l0: number } | null>(null);

  const setItems = (next: Drawing[] | ((cur: Drawing[]) => Drawing[])) => setItemsState((cur) => {
    const v = typeof next === "function" ? next(cur) : next;
    try { localStorage.setItem(key(symbol), JSON.stringify(v)); } catch { /* storage full */ }
    return v;
  });
  useEffect(() => { setItemsState(load(symbol)); setSel(null); setPlacing(null); setMenu(null); }, [symbol]);
  useEffect(() => { menuSlot?.(() => { const h = wrapRef.current?.clientHeight ?? 300; const p = geom.priceAt(h / 2.5); if (p != null) setMenu({ y: h / 2.5, p }); }); });

  // follow pan / zoom
  useEffect(() => {
    if (!items.length && !placing) return;
    let id = 0;
    let sig = "";
    const loop = () => { const k = `${geom.yOf(1000)}|${geom.yOf(1)}|${geom.xOfLogical(0)}|${geom.xOfLogical(100)}|${geom.lastClose?.() ?? ""}`; if (k !== sig) { sig = k; setFrame((f) => (f + 1) % 1e6); } id = requestAnimationFrame(loop); };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [items.length, placing]);

  const rel = (e: { clientX: number; clientY: number }) => {
    const r = wrapRef.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };
  const ptAt = (e: { clientX: number; clientY: number }): Pt | null => {
    const { x, y } = rel(e);
    const l = geom.logicalAt(x), p = geom.priceAt(y);
    return l == null || p == null ? null : { l, p };
  };

  // crosshair "+" follows the pointer over the chart
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const mv = (e: PointerEvent) => {
      const { x, y } = rel(e);
      const w = el.clientWidth;
      setHoverY(x > 0 && x < w && y > 30 && y < el.clientHeight - 30 ? y : null);
      if (placing) setGhost(ptAt(e));
    };
    const leave = () => setHoverY(null);
    // a tap on empty chart clears the selection
    const down = (e: PointerEvent) => {
      if (!(e.target as HTMLElement)?.closest?.(".dr-handle,.dr-hit,.dr-fill,.dr-selbar,.dr-menu,.dr-plus")) setSel(null);
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("pointerdown", down);
    return () => { el.removeEventListener("pointermove", mv); el.removeEventListener("pointerleave", leave); el.removeEventListener("pointerdown", down); };
  });

  const need = (k: Kind) => (k === "channel" ? 3 : 2);
  const place = (e: React.MouseEvent) => {
    if (!placing) return;
    const pt = ptAt(e);
    if (!pt) return;
    const pts = [...placing.pts, pt];
    if (pts.length < need(placing.kind)) { setPlacing({ ...placing, pts }); return; }
    const id = uid();
    if (placing.kind === "trend") setItems((c) => [...c, { id, kind: "trend", a: pts[0], b: pts[1], color }]);
    else {
      // the third click sets the parallel line: its price distance from the first line at that bar
      const [a, b, c3] = pts;
      const slope = (b.p - a.p) / (b.l - a.l || 1);
      const off = c3.p - (a.p + slope * (c3.l - a.l));
      setItems((c) => [...c, { id, kind: "channel", a, b, off, color }]);
    }
    setSel(id); setPlacing(null); setGhost(null);
  };
  const addH = (p: number) => { const id = uid(); setItems((c) => [...c, { id, kind: "h", p, color }]); setSel(id); setMenu(null); };

  const startDrag = (id: string, h: string) => (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    const d = items.find((x) => x.id === id);
    const pt = ptAt(e);
    if (!d || !pt) return;
    setSel(id);
    drag.current = { id, h, start: d, p0: pt.p, l0: pt.l };
    geom.setInteractive(false);
  };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const pt = ptAt(e);
      if (!pt) return;
      const dp = pt.p - d.p0, dl = pt.l - d.l0, s = d.start;
      const shift = (q: Pt): Pt => ({ l: q.l + dl, p: q.p + dp });
      let n: Drawing = s;
      if (s.kind === "h") n = { ...s, p: s.p + dp };
      else if (s.kind === "trend") n = d.h === "a" ? { ...s, a: pt } : d.h === "b" ? { ...s, b: pt } : { ...s, a: shift(s.a), b: shift(s.b) };
      else if (s.kind === "channel") {
        if (d.h === "a") n = { ...s, a: pt };
        else if (d.h === "b") n = { ...s, b: pt };
        else if (d.h === "c" || d.h === "d") n = { ...s, off: s.off + dp };
        else n = { ...s, a: shift(s.a), b: shift(s.b) };
      }
      setItems((c) => c.map((x) => (x.id === d.id ? n : x)));
    };
    const up = () => { if (drag.current) { drag.current = null; geom.setInteractive(true); } };
    const keyDown = (e: KeyboardEvent) => {
      if ((e.key === "Delete" || e.key === "Backspace") && sel && !(e.target as HTMLElement)?.closest("input,textarea")) { setItems((c) => c.filter((x) => x.id !== sel)); setSel(null); }
      if (e.key === "Escape") { setPlacing(null); setMenu(null); setSel(null); }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", keyDown);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); window.removeEventListener("keydown", keyDown); };
  });

  const W = wrapRef.current?.clientWidth ?? 0;
  const right = W - 64; // keep clear of the price scale
  const xy = (q: Pt) => { const x = geom.xOfLogical(q.l), y = geom.yOf(q.p); return x == null || y == null ? null : { x, y }; };
  const handle = (id: string, h: string, x: number, y: number, c: string) => (
    <circle key={h} cx={x} cy={y} r={6} className="dr-handle" style={{ stroke: c }} onPointerDown={startDrag(id, h)} />
  );
  const selected = items.find((x) => x.id === sel);

  const shapes = items.map((d) => {
    const on = d.id === sel;
    if (d.kind === "h") {
      const y = geom.yOf(d.p);
      if (y == null) return null;
      return (
        <g key={d.id}>
          <line x1={0} x2={right} y1={y} y2={y} stroke={d.color} strokeWidth={on ? 2 : 1.5} />
          <line x1={0} x2={right} y1={y} y2={y} className="dr-hit" onPointerDown={startDrag(d.id, "m")} />
          <foreignObject x={right - 70} y={y - 10} width={70} height={20} className="dr-tagwrap"><div className="dr-tag" style={{ background: d.color }}>{fmt(d.p)}</div></foreignObject>
          {on && handle(d.id, "m", right / 2, y, d.color)}
        </g>
      );
    }
    const A = xy(d.a), B = xy(d.b);
    if (!A || !B) return null;
    if (d.kind === "trend") {
      return (
        <g key={d.id}>
          <line x1={A.x} y1={A.y} x2={B.x} y2={B.y} stroke={d.color} strokeWidth={on ? 2.2 : 1.8} />
          <line x1={A.x} y1={A.y} x2={B.x} y2={B.y} className="dr-hit" onPointerDown={startDrag(d.id, "m")} />
          {on && <>{handle(d.id, "a", A.x, A.y, d.color)}{handle(d.id, "b", B.x, B.y, d.color)}</>}
        </g>
      );
    }
    const C = xy({ l: d.a.l, p: d.a.p + d.off }), D = xy({ l: d.b.l, p: d.b.p + d.off });
    if (!C || !D) return null;
    return (
      <g key={d.id}>
        <polygon points={`${A.x},${A.y} ${B.x},${B.y} ${D.x},${D.y} ${C.x},${C.y}`} fill={d.color} opacity={0.09} onPointerDown={startDrag(d.id, "m")} className="dr-fill" />
        <line x1={A.x} y1={A.y} x2={B.x} y2={B.y} stroke={d.color} strokeWidth={on ? 2.2 : 1.8} />
        <line x1={C.x} y1={C.y} x2={D.x} y2={D.y} stroke={d.color} strokeWidth={on ? 2.2 : 1.8} />
        <line x1={(A.x + C.x) / 2} y1={(A.y + C.y) / 2} x2={(B.x + D.x) / 2} y2={(B.y + D.y) / 2} stroke={d.color} strokeWidth={1} strokeDasharray="4 4" opacity={0.6} />
        <line x1={A.x} y1={A.y} x2={B.x} y2={B.y} className="dr-hit" onPointerDown={startDrag(d.id, "m")} />
        <line x1={C.x} y1={C.y} x2={D.x} y2={D.y} className="dr-hit" onPointerDown={startDrag(d.id, "m")} />
        {on && <>{handle(d.id, "a", A.x, A.y, d.color)}{handle(d.id, "b", B.x, B.y, d.color)}{handle(d.id, "c", C.x, C.y, d.color)}{handle(d.id, "d", D.x, D.y, d.color)}</>}
      </g>
    );
  });

  // preview while placing a trend line / channel
  let preview = null;
  if (placing && ghost) {
    const pts = [...placing.pts, ghost].map(xy).filter(Boolean) as { x: number; y: number }[];
    if (pts.length >= 2) preview = <polyline points={pts.map((q) => `${q.x},${q.y}`).join(" ")} fill="none" stroke={color} strokeWidth={1.5} strokeDasharray="5 4" />;
  }
  const plusP = hoverY != null ? geom.priceAt(hoverY) : null;

  return (
    <>
      <svg className="dr-svg" width="100%" height="100%">
        {shapes}
        {preview}
      </svg>
      {placing && (
        <div className="dr-catch" onClick={place}>
          <span>{placing.kind === "trend" ? (placing.pts.length ? "Click the second point" : "Click the first point of the trend line")
            : ["Click the first point of the channel", "Click the second point", "Click where the parallel line goes"][placing.pts.length]}
            <button type="button" onClick={(e) => { e.stopPropagation(); setPlacing(null); setGhost(null); }}>Cancel</button></span>
        </div>
      )}
      {!placing && hoverY != null && plusP != null && (
        <button type="button" className="dr-plus" style={{ top: hoverY - 11, left: right - 26 }} title="Draw at this price"
          onPointerDown={(e) => e.stopPropagation()} onClick={() => setMenu({ y: hoverY, p: plusP })}>+</button>
      )}
      {menu && (
        <div className="dr-menu" style={{ top: Math.min(menu.y, (wrapRef.current?.clientHeight ?? 400) - 190), left: Math.max(8, right - 230) }} onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" onClick={() => addH(menu.p)}><HIcon /> Horizontal line at {fmt(menu.p)}</button>
          <button type="button" onClick={() => { setPlacing({ kind: "trend", pts: [] }); setMenu(null); }}><TIcon /> Trend line</button>
          <button type="button" onClick={() => { setPlacing({ kind: "channel", pts: [] }); setMenu(null); }}><CIcon /> Trend channel</button>
          <div className="dr-colors">{COLORS.map((c) => <i key={c} style={{ background: c }} className={c === color ? "on" : ""} onClick={() => setColor(c)} />)}</div>
          {items.length > 0 && <button type="button" className="dr-danger" onClick={() => { setItems([]); setSel(null); setMenu(null); }}>Remove all drawings ({items.length})</button>}
          <button type="button" className="dr-close" onClick={() => setMenu(null)}>Close</button>
        </div>
      )}
      {selected && !placing && (
        <div className="dr-selbar" onPointerDown={(e) => e.stopPropagation()}>
          <span>{selected.kind === "h" ? `Horizontal ${fmt(selected.p)}` : selected.kind === "trend" ? "Trend line" : "Trend channel"}</span>
          {COLORS.map((c) => <i key={c} style={{ background: c }} className={c === selected.color ? "on" : ""} onClick={() => setItems((cur) => cur.map((x) => (x.id === selected.id ? { ...x, color: c } : x)))} />)}
          <button type="button" className="dr-danger" onClick={() => { setItems((c) => c.filter((x) => x.id !== selected.id)); setSel(null); }}>🗑 Delete</button>
        </div>
      )}
    </>
  );
}

const HIcon = () => <svg width="16" height="16" viewBox="0 0 16 16"><line x1="1" y1="8" x2="15" y2="8" stroke="currentColor" strokeWidth="1.6" /><circle cx="8" cy="8" r="2.2" fill="none" stroke="currentColor" /></svg>;
const TIcon = () => <svg width="16" height="16" viewBox="0 0 16 16"><line x1="2" y1="13" x2="14" y2="3" stroke="currentColor" strokeWidth="1.6" /><circle cx="2.5" cy="12.5" r="2" fill="none" stroke="currentColor" /><circle cx="13.5" cy="3.5" r="2" fill="none" stroke="currentColor" /></svg>;
const CIcon = () => <svg width="16" height="16" viewBox="0 0 16 16"><line x1="1" y1="10" x2="11" y2="3" stroke="currentColor" strokeWidth="1.5" /><line x1="5" y1="14" x2="15" y2="7" stroke="currentColor" strokeWidth="1.5" /></svg>;
