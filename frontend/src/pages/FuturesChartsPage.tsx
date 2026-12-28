import { useEffect, useMemo, useRef, useState } from "react";
import { Pane } from "../chart/MultiTimeframeView";
import { IndicatorsMenu } from "../chart/IndicatorsMenu";
import { INDICATOR_PREFS_STORAGE_KEY } from "../chart/chartConfig";
import { DEFAULT_INDICATOR_SETTINGS, type IndicatorSettings, type Timeframe } from "../chart/chartTypes";
import { FNO_SYMBOLS } from "../data_fno";

/**
 * Futures Charts (2026-12-28, owner: "ek or system karo jisme me alag alag stock laga du waha par futures me jaise ki
 * abhi kaise multi time frame ke liye laga rahe hai ... par waha stock lagayenge"): the D · W · M screen, but each
 * pane holds its own stock's futures (front month, live) with its own timeframe. The picks stay in this browser.
 */

const STORE = "futuresCharts.v1";
const IND_STORE = "futuresCharts.ind";
const LAYOUTS = [2, 3, 4, 6] as const;
type Layout = (typeof LAYOUTS)[number];
type Slot = { s: string; tf: Timeframe };
const DEFAULT_SLOTS: Slot[] = ["RELIANCE", "HDFCBANK", "ICICIBANK", "INFY", "TCS", "SBIN"].map((s) => ({ s, tf: "15m" }));
const QUICK_TFS: [Timeframe, string][] = [["5m", "5 min"], ["15m", "15 min"], ["1H", "1 hour"], ["1D", "Daily"]];
const INDEX_FUTURES: [string, string][] = [["NIFTY", "Nifty 50"], ["BANKNIFTY", "Nifty Bank"], ["FINNIFTY", "Nifty Financial Services"], ["MIDCPNIFTY", "Nifty Midcap Select"]];

function loadState(): { n: Layout; slots: Slot[] } {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "null") as { n?: number; slots?: Slot[] } | null;
    const n = LAYOUTS.find((x) => x === v?.n) ?? 4;
    const slots = DEFAULT_SLOTS.map((d, i) => (v?.slots?.[i]?.s ? { s: v.slots[i].s, tf: v.slots[i].tf ?? d.tf } : d));
    return { n, slots };
  } catch {
    return { n: 4, slots: DEFAULT_SLOTS };
  }
}

function loadIndicators(): IndicatorSettings {
  try {
    const own = JSON.parse(localStorage.getItem(IND_STORE) ?? "null") as Partial<IndicatorSettings> | null;
    const main = JSON.parse(localStorage.getItem(INDICATOR_PREFS_STORAGE_KEY) ?? "null") as Partial<IndicatorSettings> | null;
    return { ...DEFAULT_INDICATOR_SETTINGS, ...(main ?? {}), volume: true, ...(own ?? {}), astro: false };
  } catch {
    return { ...DEFAULT_INDICATOR_SETTINGS, volume: true, astro: false };
  }
}

type Item = { s: string; n: string; index: boolean };
let listing: Promise<Item[]> | null = null;
const loadItems = () => (listing ??= import("../data/nse_listing.json").then((m) => {
  const stocks = ((m.default ?? m) as unknown as { stocks: [string, string, string][] }).stocks;
  const names = new Map(stocks.map(([sy, n]) => [sy, n]));
  return [
    ...INDEX_FUTURES.map(([s, n]) => ({ s, n, index: true })),
    ...[...FNO_SYMBOLS].sort().map((s) => ({ s, n: names.get(s) ?? "", index: false })),
  ];
}));

/** The stock of one pane: its symbol as a button; tap it to search the F&O list. */
function FutPicker({ value, onPick }: { value: string; onPick: (s: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [all, setAll] = useState<Item[]>([]);
  const [hi, setHi] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { void loadItems().then(setAll); }, []);
  useEffect(() => { if (open) { setQ(""); setHi(0); setTimeout(() => inputRef.current?.focus(), 0); } }, [open]);
  const name = all.find((x) => x.s === value)?.n ?? "";
  const list = useMemo(() => {
    const t = q.trim().toUpperCase();
    if (!t) return all.slice(0, 60);
    const starts = all.filter((x) => x.s.startsWith(t));
    const rest = all.filter((x) => !x.s.startsWith(t) && (x.s.includes(t) || x.n.toUpperCase().includes(t)));
    return [...starts, ...rest].slice(0, 60);
  }, [all, q]);
  const pick = (s: string) => { onPick(s); setOpen(false); };
  return (
    <span className="fc-pick" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false); }}>
      <button type="button" className="fc-pick-btn" onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open} title="Change the stock">
        <b>{value}</b><i className="fc-fut-tag">FUT</i><span className="fc-pick-name">{name}</span><span aria-hidden="true" className="fc-caret">▾</span>
      </button>
      {open && (
        <span className="sym-drop fc-drop" tabIndex={-1}>
          <input ref={inputRef} className="fc-search" value={q} placeholder="Search an F&O stock or index" aria-label="Search an F&O stock or index"
            onChange={(e) => { setQ(e.target.value); setHi(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, list.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
              else if (e.key === "Enter" && list[hi]) { e.preventDefault(); pick(list[hi].s); }
              else if (e.key === "Escape") setOpen(false);
            }} />
          {!all.length ? <span className="sym-empty">Loading the list…</span> : list.length === 0 ? <span className="sym-empty">No F&O match</span> : list.map((x, i) => (
            <button key={x.s} type="button" className={`sym-row${i === hi ? " hi" : ""}`} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(x.s)} onMouseEnter={() => setHi(i)}>
              <b>{x.s}</b><span>{x.n}</span><i className={`sym-g ${x.index ? "sym-g-index" : "sym-g-fno"}`}>{x.index ? "Index" : "F&O"}</i>
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

export function FuturesChartsPage() {
  const [{ n, slots }, setState] = useState(loadState);
  const [gen, setGen] = useState(0); // bumped when every pane's timeframe is set at once, to reopen the panes on it
  const [ind, setInd] = useState<IndicatorSettings>(loadIndicators);
  const [full, setFull] = useState(false);
  useEffect(() => { try { localStorage.setItem(STORE, JSON.stringify({ n, slots })); } catch { /* not saved */ } }, [n, slots]);
  useEffect(() => { try { localStorage.setItem(IND_STORE, JSON.stringify(ind)); } catch { /* not saved */ } }, [ind]);
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setFull(false); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [full]);

  const setSlot = (i: number, next: Partial<Slot>) => setState((st) => ({ n: st.n, slots: st.slots.map((x, j) => (j === i ? { ...x, ...next } : x)) }));
  const allTf = (tf: Timeframe) => { setState((st) => ({ n: st.n, slots: st.slots.map((x) => ({ ...x, tf })) })); setGen((g) => g + 1); };
  const shown = slots.slice(0, n);
  const sameTf = shown.every((x) => x.tf === shown[0].tf) ? shown[0].tf : null;

  return (
    <div className={`page fc-page${full ? " fc-full" : ""}`}>
      <section className="card fc-bar">
        <div className="fc-title">
          <h1>Futures Charts</h1>
          <p className="muted small">Each chart is one stock's futures (front month, live). Tap a stock's name to change it; each chart has its own timeframe.</p>
        </div>
        <div className="fc-controls">
          <div className="fc-seg" role="group" aria-label="Charts on screen">
            {LAYOUTS.map((k) => <button key={k} type="button" className={n === k ? "on" : ""} onClick={() => setState((st) => ({ n: k, slots: st.slots }))}>{k} charts</button>)}
          </div>
          <div className="fc-seg" role="group" aria-label="Timeframe of every chart">
            {QUICK_TFS.map(([tf, label]) => <button key={tf} type="button" className={sameTf === tf ? "on" : ""} onClick={() => allTf(tf)}>{label}</button>)}
          </div>
          <IndicatorsMenu value={ind} onChange={setInd} />
          <button type="button" className="chart-toolbar-btn" onClick={() => setFull((f) => !f)}>{full ? "Exit full screen" : "Full screen"}</button>
        </div>
      </section>
      <div className="mtf-grid fc-grid" data-n={n}>
        {shown.map((x, i) => (
          <Pane key={`${i}:${x.s}:${gen}`} symbol={`FUT:${x.s}`} title={x.s} start={x.tf} indicators={ind} live
            onTf={(tf) => setSlot(i, { tf })}
            head={<FutPicker value={x.s} onPick={(s) => setSlot(i, { s })} />} />
        ))}
      </div>
      <p className="muted small fc-note">Futures history is as long as the live contracts (about 3 months of days): the daily chart is short, the weekly and monthly charts only a few candles. Live candles move on 15 min, 1 hour and daily.</p>
    </div>
  );
}
