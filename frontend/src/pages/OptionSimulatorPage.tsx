import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useMarketOpen } from "../hooks/useMarketOpen";
import { delta, impliedVol, maxPain, payoff, pcr, yearsToExpiry, type Leg as PayLeg } from "../services/optionMath";
import { optionSimApi, type Chain, type ChainRow, type SahiLeg, type SahiSnap, type Underlyings } from "../services/optionSimApi";
import {
  CHARGE_PER_ORDER, DEFAULT_CAPITAL, fill, marginOf, newAccount, onPrices, orderNeeds, setLevels, settleExpired, summary,
  type Account, type Contract, type Side, type Trade,
} from "../services/optionSim";

/**
 * Option Simulator (2026-12-21, owner: "ek proper option simulator banao"; live paper trading, NIFTY / BANKNIFTY / F&O
 * stock options). The option chain moves with Angel One's live prices; orders fill at the last traded price; the
 * account, positions and trades stay in this browser. Practice only - nothing is ever sent to a broker.
 */

const STORE = "optionSim.v1";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]}`;
const num = (v: number | null | undefined, d = 2) => (v == null ? "—" : v.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }));
const rs = (v: number | null | undefined) => (v == null ? "—" : `${v < 0 ? "−" : ""}₹${Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`);
const tone = (v: number | null | undefined) => (v == null || Math.abs(v) < 0.005 ? "" : v > 0 ? "text-success" : "text-danger");
const istNow = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 19);
const istDay = () => istNow().slice(0, 10);
const label = (c: Pick<Contract, "name" | "expiry" | "strike" | "kind">) => `${c.name} ${day(c.expiry)} ${num(c.strike, c.strike % 1 ? 2 : 0)} ${c.kind}`;

function load(): Account {
  try {
    const a = JSON.parse(localStorage.getItem(STORE) ?? "null") as Account | null;
    if (a && typeof a.capital === "number" && a.positions && a.trades) return settleExpired(a, istDay(), istNow());
  } catch { /* a broken save starts fresh */ }
  return newAccount(DEFAULT_CAPITAL, istDay());
}

/** [last price, previous close, day volume, open interest, OI change %] from /api/options/stream */
type Quote = [number, number | null, (number | null)?, (number | null)?, (number | null)?];
type Ticket = { c: Contract; side: Side };
type Status = "loading" | "connecting" | "live" | "closed" | "error";

export function OptionSimulatorPage() {
  const [acc, setAcc] = useState<Account>(load);
  useEffect(() => { try { localStorage.setItem(STORE, JSON.stringify(acc)); } catch { /* storage full: this visit still works */ } }, [acc]);

  const [unders, setUnders] = useState<Underlyings | null>(null);
  const [name, setName] = useState("NIFTY");
  const [expiry, setExpiry] = useState<string | undefined>(undefined);
  const [chain, setChain] = useState<Chain | null>(null);
  const [chainErr, setChainErr] = useState<string | null>(null);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  // SAHI's whole chain for the option chain only (owner, 2026-12-21: "poora sahi ka add karo ... bus option chain ke liya"):
  // OI, previous OI, IV and Greeks of every strike, every 3 s
  const [sahi, setSahi] = useState<{ key: string; spot: number | null; rows: SahiSnap["rows"] }>({ key: "", spot: null, rows: {} });
  const [status, setStatus] = useState<Status>("loading");
  const marketOpen = useMarketOpen(); // a page open from before 9:15 goes live when the session starts (2026-12-29)
  const [win, setWin] = useState<{ from: number; to: number } | null>(null);
  const [center, setCenter] = useState<number | null>(null);
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [notes, setNotes] = useState<Trade[]>([]);
  const [stockQuery, setStockQuery] = useState("");
  // leaving the full screen stays on this page (owner, 2026-12-21: "bahar ayenge toh ... ussi page par rahe or bole
  // enter into"): a landing card with the account and an Enter button. The stream keeps running here, so stop losses
  // and targets still work.
  const [full, setFull] = useState(true);
  const exit = () => setFull(false);

  useEffect(() => { optionSimApi.underlyings().then(setUnders).catch(() => setUnders({ indices: ["NIFTY", "BANKNIFTY"], stocks: [] })); }, []);
  useEffect(() => {
    let alive = true;
    setChainErr(null);
    optionSimApi.chain(name, expiry)
      .then((c) => { if (alive) { setChain(c); if (c.expiry !== expiry) setExpiry(c.expiry); } })
      .catch((e: Error) => { if (alive) { setChain(null); setChainErr(e.message || "Could not load the option chain"); } });
    return () => { alive = false; };
  }, [name, expiry]);

  // contracts of open positions keep their prices even when another chain is on screen
  const held = useMemo(() => Object.keys(acc.positions).sort(), [acc.positions]);
  // only positions outside this chain need extra contracts in the stream: a new order on a strike that is already
  // streamed must not reconnect it (that paused trading for a few seconds after every order)
  const heldKey = useMemo(() => {
    const inChain = new Set((chain?.strikes ?? []).flatMap((r) => [r.CE, r.PE]).filter(Boolean));
    return held.filter((s) => !inChain.has(s)).join(",");
  }, [held, chain]);
  useEffect(() => {
    if (!chain || chain.expiry !== expiry) return;
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const open = () => {
      setStatus((st) => (st === "live" ? st : "connecting"));
      source = new EventSource(optionSimApi.streamUrl(chain.name, chain.expiry, center, heldKey ? heldKey.split(",") : []));
      source.addEventListener("status", (ev) => {
        try {
          const s = JSON.parse((ev as MessageEvent).data) as { market: string; error?: string; from?: number; to?: number };
          if (s.market !== "MARKET_OPEN" || s.error) {
            setStatus(s.error ? "error" : "closed");
            stopped = true;
            source.close();
          } else {
            if (s.from != null && s.to != null) setWin({ from: s.from, to: s.to });
            setStatus("live");
          }
        } catch { /* ignore a bad message */ }
      });
      source.addEventListener("sahi", (ev) => {
        try {
          const snap = JSON.parse((ev as MessageEvent).data) as SahiSnap;
          const key = `${chain.name}:${chain.expiry}`;
          setSahi((cur) => ({ key, spot: snap.spot ?? (cur.key === key ? cur.spot : null), rows: cur.key === key ? { ...cur.rows, ...snap.rows } : snap.rows }));
        } catch { /* skip */ }
      });
      source.addEventListener("quotes", (ev) => {
        try {
          const { q } = JSON.parse((ev as MessageEvent).data) as { q: Record<string, Quote> };
          setQuotes((cur) => ({ ...cur, ...q }));
        } catch { /* skip */ }
      });
      source.onerror = () => {
        if (source.readyState === EventSource.CLOSED && !stopped) {
          clearTimeout(retry);
          retry = setTimeout(() => { if (!stopped) open(); }, 5000);
        }
      };
    };
    open();
    return () => { stopped = true; clearTimeout(retry); source.close(); };
  }, [chain, expiry, center, heldKey, marketOpen]);

  const sahiNow = chain && sahi.key === `${chain.name}:${chain.expiry}` ? sahi : null;
  const spot = quotes[name]?.[0] ?? sahiNow?.spot ?? null;
  const spotPrev = quotes[name]?.[1] ?? null;
  const step = chain && chain.strikes.length > 1 ? chain.strikes[1].strike - chain.strikes[0].strike : 0;
  // re-centre the streamed strikes when the price walks near the edge of the window
  useEffect(() => {
    if (spot == null || !win || !step) return;
    if (spot < win.from + 3 * step || spot > win.to - 3 * step) setCenter(Math.round(spot / step) * step);
  }, [spot, win, step]);

  // live prices: mark positions, run stop losses and targets
  const ltps = useMemo(() => {
    const out: Record<string, number> = {};
    if (chain && sahiNow) {  // contracts the Angel feed does not carry take SAHI's price
      for (const r of chain.strikes) {
        const legs = sahiNow.rows[String(r.strike)];
        if (!legs) continue;
        if (r.CE && legs[0]?.[0] != null) out[r.CE] = legs[0][0];
        if (r.PE && legs[1]?.[0] != null) out[r.PE] = legs[1][0];
      }
    }
    for (const [k, v] of Object.entries(quotes)) out[k] = v[0];
    return out;
  }, [quotes, chain, sahiNow]);
  const accRef = useRef(acc);
  useEffect(() => { accRef.current = acc; }, [acc]);
  useEffect(() => {
    const r = onPrices(accRef.current, ltps, istNow());
    if (r.acc === accRef.current) return;
    accRef.current = r.acc;
    setAcc(r.acc);
    if (r.exits.length) setNotes((n) => [...r.exits, ...n].slice(0, 4));
  }, [ltps]);

  const spots = useMemo(() => {
    const out: Record<string, number> = {};
    if (spot != null) out[name] = spot;
    return out;
  }, [spot, name]);
  const sum = summary(acc, spots);

  // the whole chain (owner, 2026-12-21: "sari chain dikhni chahiye"), scrolled to the at-the-money strike
  // plus the strikes only SAHI lists (owner: "usme bhot sari strike price milti hai"), shown with SAHI's prices
  const rows: ChainRow[] = useMemo(() => {
    const base = chain?.strikes ?? [];
    if (!sahiNow) return base;
    const have = new Set(base.map((r) => r.strike));
    const more = Object.entries(sahiNow.rows)
      .filter(([, legs]) => legs.some((l) => l && (l[0] || l[3])))  // strikes nobody trades or holds stay out
      .map(([k]) => Number(k)).filter((k) => Number.isFinite(k) && !have.has(k)).map((strike) => ({ strike }));
    return more.length ? [...base, ...more].sort((a, b) => a.strike - b.strike) : base;
  }, [chain, sahiNow]);
  const atm = spot != null && rows.length ? rows.reduce((b, r) => (Math.abs(r.strike - spot) < Math.abs(b.strike - spot) ? r : b), rows[0]).strike : null;

  const chainBox = useRef<HTMLDivElement>(null);
  const scrolledFor = useRef("");
  useEffect(() => {
    const key = `${chain?.name}:${chain?.expiry}`;
    if (atm == null || !chainBox.current || scrolledFor.current === key) return;
    const row = chainBox.current.querySelector<HTMLElement>(`[data-strike="${atm}"]`);
    if (!row) return;
    scrolledFor.current = key;
    chainBox.current.scrollTop = row.offsetTop - chainBox.current.clientHeight / 2 + row.clientHeight / 2;
  }, [atm, chain]);

  const contractOf = (r: ChainRow, kind: "CE" | "PE"): Contract | null => {
    const sym = r[kind];
    return chain && sym ? { symbol: sym, name: chain.name, expiry: chain.expiry, strike: r.strike, kind, lot: chain.lot, index: chain.index } : null;
  };
  const trading = status === "live";

  const pickUnderlying = (n: string) => {
    setName(n); setExpiry(undefined); setWin(null); setCenter(null); setTicket(null); setStatus("loading");
  };
  const reset = () => {
    const raw = window.prompt("Start again with a fresh account. Capital (₹):", String(acc.capital));
    if (raw == null) return;
    const cap = Number(raw.replace(/[^\d.]/g, ""));
    if (!(cap > 0)) return;
    setAcc(newAccount(cap, istDay()));
    setNotes([]);
  };

  const liveText = status === "live" ? "Live" : status === "closed" ? "Market closed" : status === "error" ? "Not available" : "Connecting…";
  // a full-screen trading screen, like the D · W · M chart (owner, 2026-12-21: "chain choti side me rahe or poora page cover
  // karle ... jaise apna multi time frame karta hai"; "ui ko thoda proffesional karo"): the chain in a narrow panel on the
  // left, the account, payoff, positions and orders on the right; each side scrolls on its own
  if (!full) {
    const open = Object.values(acc.positions);
    const enterWith = (n?: string) => { if (n && n !== name) pickUnderlying(n); setFull(true); };
    const steps = [
      ["Pick the underlying and expiry", "NIFTY, BANKNIFTY or any F&O stock; expiries are tabs with days left."],
      ["Press B or S on a strike", "Buy or write at the live price; lots, stop loss and target in the ticket."],
      ["Read the payoff", "P&L on expiry and today, max profit and loss, breakevens and chance of profit."],
      ["Manage the trade", "Live P&L, exit any time; stop losses and targets close on their own."],
    ];
    return (
      <div className="page os-landing">
        <section className="card os-land-hero">
          <div className="os-land-head">
            <span className="os-land-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3 17c4 0 5-10 9-10s5 10 9 10" /><path d="M12 4v16" strokeDasharray="2 3" /></svg>
            </span>
            <div className="os-land-title">
              <span className="os-land-kicker">Paper trading · live prices</span>
              <h1>Option Simulator</h1>
              <p>Buy and write NIFTY, BANKNIFTY and stock options with practice money — the full option chain, payoff chart, stop loss and target, as on a broker's screen.</p>
            </div>
            <div className="os-land-cta">
              <button type="button" className="primary-button os-enter" onClick={() => enterWith()}>Enter simulator <span aria-hidden="true">→</span></button>
              <span className={`os-live os-live-${status}`}><span className="or-live-dot" aria-hidden="true" />{liveText}</span>
            </div>
          </div>
          <div className="os-land-stats">
            <div><span>Capital</span><b>{rs(acc.capital)}</b></div>
            <div><span>Available</span><b>{rs(sum.available)}</b></div>
            <div><span>Margin used</span><b>{rs(sum.used)}</b></div>
            <div><span>Open P&amp;L</span><b className={tone(sum.unrealised)}>{rs(sum.unrealised)}</b></div>
            <div><span>Total P&amp;L</span><b className={tone(sum.total)}>{rs(sum.total)}</b></div>
          </div>
        </section>

        <div className="os-land-grid">
          <section className="card os-land-box">
            <h2>Start with</h2>
            <div className="os-land-picks">
              {(unders?.indices ?? ["NIFTY", "BANKNIFTY"]).map((n) => (
                <button key={n} type="button" className="os-land-pick" onClick={() => enterWith(n)}>
                  <b>{n}</b><span>{n === "NIFTY" ? "Weekly and monthly expiries" : "Monthly expiries"}</span>
                </button>
              ))}
            </div>
            <label className="os-land-search">
              <span>Stock options</span>
              <input list="os-stocks-l" placeholder="Type a stock, e.g. RELIANCE" value={stockQuery}
                onChange={(e) => {
                  const v = e.target.value.toUpperCase();
                  setStockQuery(v);
                  if (unders?.stocks.includes(v)) { setStockQuery(""); enterWith(v); }
                }} />
              <datalist id="os-stocks-l">{unders?.stocks.map((x) => <option key={x} value={x} />)}</datalist>
            </label>
          </section>
          <section className="card os-land-box">
            <h2>How it works</h2>
            <ol className="os-land-steps">
              {steps.map(([t, d], k) => <li key={t}><span className="os-step-n">{k + 1}</span><div><b>{t}</b><p>{d}</p></div></li>)}
            </ol>
          </section>
        </div>

        {open.length > 0 && (
          <section className="card os-land-box">
            <h2>Open positions <span className="os-land-count">{open.length}</span></h2>
            <div className="os-land-pos">
              {open.map((p) => (
                <div key={p.symbol}>
                  <span>{label(p)}</span>
                  <span className="muted">{p.qty > 0 ? "Bought" : "Written"} {Math.abs(p.qty)} @ {num(p.avg)}</span>
                  <b className={tone(p.ltp != null ? (p.ltp - p.avg) * p.qty : null)}>{p.ltp != null ? rs((p.ltp - p.avg) * p.qty) : "—"}</b>
                </div>
              ))}
            </div>
            <p className="os-land-note">Stop losses and targets keep running while this page is open.</p>
          </section>
        )}
      </div>
    );
  }

  // portalled to <body>: the page-in animation's transform would otherwise trap position: fixed inside the content area
  return createPortal(
    <div className="os-page os-term" role="region" aria-label="Option Simulator">
      <header className="os-top">
        <button type="button" className="os-exit" onClick={exit} aria-label="Leave full screen" title="Leave full screen">←</button>
        <div className="os-brand"><b>Option Simulator</b><span>Paper trading · practice money</span></div>
        <div className="os-under">
          {(unders?.indices ?? ["NIFTY", "BANKNIFTY"]).map((n) => (
            <button key={n} type="button" className={`os-chip${name === n ? " on" : ""}`} onClick={() => pickUnderlying(n)}>{n}</button>
          ))}
          {chain && !chain.index && <span className="os-chip on">{chain.name}</span>}
          <input
            className="os-search" list="os-stocks" placeholder="Stocks…" value={stockQuery}
            onChange={(e) => {
              const v = e.target.value.toUpperCase();
              setStockQuery(v);
              if (unders?.stocks.includes(v)) { pickUnderlying(v); setStockQuery(""); }
            }}
          />
          <datalist id="os-stocks">{unders?.stocks.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
        <div className="os-spot">
          <span className="os-spot-name">{name}</span>
          <b>{num(spot)}</b>
          {spot != null && spotPrev ? <span className={tone(spot - spotPrev)}>{spot >= spotPrev ? "+" : ""}{num(spot - spotPrev)} ({((spot / spotPrev - 1) * 100).toFixed(2)}%)</span> : null}
          {chain && <span className="os-lot">Lot {chain.lot.toLocaleString("en-IN")}</span>}
          <span className={`os-live os-live-${status}`}><span className="or-live-dot" aria-hidden="true" />{liveText}</span>
        </div>
      </header>

      {chain && (
        <div className="os-expiries" role="tablist" aria-label="Expiry">
          {chain.expiries.map((x) => {
            const dte = Math.max(0, Math.ceil(yearsToExpiry(x) * 365));
            return (
              <button key={x} type="button" role="tab" aria-selected={x === chain.expiry} className={`os-expiry${x === chain.expiry ? " on" : ""}`}
                onClick={() => { setExpiry(x); setWin(null); setCenter(null); }}>
                <b>{day(x)} '{x.slice(2, 4)}</b><span>{dte === 0 ? "Today" : `${dte}d`}</span>
              </button>
            );
          })}
          {status === "closed" && <span className="os-closed-note">Market closed · last prices · trading opens 9:15</span>}
          {chainErr && <span className="os-closed-note os-hint-err">{chainErr}</span>}
        </div>
      )}

      <div className="os-body">
        <div className="os-left">
          <ChainTable rows={rows} quotes={quotes} spot={spot} atm={atm} expiry={chain?.expiry ?? null} name={name}
            sahi={sahiNow?.rows ?? null} boxRef={chainBox} held={acc.positions} trading={trading} contractOf={contractOf} onPick={(c, side) => setTicket({ c, side })}
            empty={chainErr ? "—" : "Loading the option chain…"} />
        </div>
        <div className="os-right">
          <section className="os-account" aria-label="Account">
            <div><span>Capital</span><b>{rs(acc.capital)}</b></div>
            <div><span>Available</span><b>{rs(sum.available)}</b></div>
            <div><span>Margin used</span><b>{rs(sum.used)}</b></div>
            <div><span>Realised</span><b className={tone(acc.realised)}>{rs(acc.realised)}</b></div>
            <div><span>Open P&amp;L</span><b className={tone(sum.unrealised)}>{rs(sum.unrealised)}</b></div>
            <div><span>Total P&amp;L <em>· {rs(acc.charges)} charges</em></span><b className={tone(sum.total)}>{rs(sum.total)}</b></div>
            <button type="button" className="os-reset-mini" onClick={reset} title="Start again with fresh capital">Reset</button>
          </section>
          {notes.length > 0 && (
            <div className="os-notes">
              {notes.map((n) => (
                <div key={n.id} className="os-note">
                  <b>{n.reason}</b> · {label(n)} {n.side === "SELL" ? "sold" : "bought"} at {num(n.price)} · <span className={tone(n.realised)}>{rs(n.realised)}</span>
                  <button type="button" aria-label="Close" onClick={() => setNotes((x) => x.filter((y) => y.id !== n.id))}>×</button>
                </div>
              ))}
            </div>
          )}
          <PayoffPanel acc={acc} name={name} spot={spot} />
          <Positions acc={acc} setAcc={setAcc} trading={trading} />
          <Trades trades={acc.trades} />
        </div>
      </div>

      {ticket && <aside className="card os-ticket os-ticket-float">
        <OrderTicket key={`${ticket.c.symbol}-${ticket.side}`} t={ticket} acc={acc} ltp={ltps[ticket.c.symbol] ?? acc.positions[ticket.c.symbol]?.ltp ?? null}
          spot={spot} trading={trading} onSide={(side) => setTicket({ ...ticket, side })} onClose={() => setTicket(null)}
          onPlace={(qty, price, sl, target) => { setAcc((a) => fill(a, ticket.c, ticket.side, qty, price, istNow(), "Order", { sl, target })); setTicket(null); }} />
      </aside>}
    </div>,
    document.body,
  );
}

function OrderTicket({ t, acc, ltp, spot, trading, onSide, onClose, onPlace }: {
  t: Ticket; acc: Account; ltp: number | null; spot: number | null; trading: boolean;
  onSide: (s: Side) => void; onClose: () => void; onPlace: (qty: number, price: number, sl: number | null, target: number | null) => void;
}) {
  const [lots, setLots] = useState(1);
  const [sl, setSl] = useState("");
  const [target, setTarget] = useState("");
  const qty = Math.max(0, Math.floor(lots)) * t.c.lot;
  const needs = ltp != null ? orderNeeds(acc, t.c, t.side, qty, ltp, spot) : null;
  const avail = summary(acc, spot != null ? { [t.c.name]: spot } : {}).available;
  const short = needs != null && needs > avail;
  const lvl = (v: string) => (v.trim() === "" ? null : Number(v));
  const slV = lvl(sl), tgV = lvl(target);
  const long = t.side === "BUY";
  const badLevels = ltp != null && ((slV != null && (long ? slV >= ltp : slV <= ltp)) || (tgV != null && (long ? tgV <= ltp : tgV >= ltp)));
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  return (
    <div className="os-form">
      <div className="os-form-head">
        <b>{label(t.c)}</b>
        <button type="button" className="os-x" aria-label="Close the order" onClick={onClose}>×</button>
      </div>
      <div className="os-side" role="tablist">
        <button type="button" className={long ? "on buy" : ""} onClick={() => onSide("BUY")}>Buy</button>
        <button type="button" className={!long ? "on sell" : ""} onClick={() => onSide("SELL")}>Sell</button>
      </div>
      <div className="os-ltp"><span>Live price</span><b>{num(ltp)}</b></div>
      <label className="os-field"><span>Lots</span>
        <input ref={first} type="number" min={1} step={1} value={lots} onChange={(e) => setLots(Number(e.target.value))} />
        <em>{qty.toLocaleString("en-IN")} qty</em></label>
      <label className="os-field"><span>Stop loss</span>
        <input type="number" min={0} step={0.05} placeholder={long ? "below the price" : "above the price"} value={sl} onChange={(e) => setSl(e.target.value)} /></label>
      <label className="os-field"><span>Target</span>
        <input type="number" min={0} step={0.05} placeholder={long ? "above the price" : "below the price"} value={target} onChange={(e) => setTarget(e.target.value)} /></label>
      <div className="os-need"><span>Funds needed</span><b>{rs(needs)}</b></div>
      <div className="os-need"><span>Available</span><b>{rs(avail)}</b></div>
      {badLevels && <p className="os-warn">{long ? "Stop loss goes below the price and target above it." : "Stop loss goes above the price and target below it."}</p>}
      {short && <p className="os-warn">Not enough funds for this order.</p>}
      <button
        type="button" className={`primary-button os-place ${long ? "buy" : "sell"}`}
        disabled={!trading || ltp == null || qty <= 0 || short || badLevels}
        onClick={() => ltp != null && onPlace(qty, ltp, slV, tgV)}
      >
        {long ? "Buy" : "Sell"} {lots > 0 ? `${Math.floor(lots)} lot${lots > 1 ? "s" : ""}` : ""} at {num(ltp)}
      </button>
    </div>
  );
}

function Positions({ acc, setAcc, trading }: { acc: Account; setAcc: (f: (a: Account) => Account) => void; trading: boolean }) {
  const list = Object.values(acc.positions);
  const exit = (sym: string) => setAcc((a) => {
    const p = a.positions[sym];
    return p && p.ltp != null ? fill(a, p, p.qty > 0 ? "SELL" : "BUY", Math.abs(p.qty), p.ltp, istNow(), "Exit") : a;
  });
  const level = (sym: string, which: "sl" | "target", v: string) => setAcc((a) => {
    const p = a.positions[sym];
    if (!p) return a;
    const n = v.trim() === "" ? null : Number(v);
    return setLevels(a, sym, which === "sl" ? n : p.sl, which === "target" ? n : p.target);
  });
  const open = list.reduce((s, p) => s + (p.ltp != null ? (p.ltp - p.avg) * p.qty : 0), 0);
  return (
    <section className="card os-section">
      <div className="os-sec-head">
        <h2>Positions <span className="os-count">{list.length}</span></h2>
        {list.length > 0 && <span className={`os-sec-pnl ${tone(open)}`}>{rs(open)}</span>}
        {list.length > 0 && <button type="button" className="secondary-button" disabled={!trading} onClick={() => list.forEach((p) => exit(p.symbol))}>Exit all</button>}
      </div>
      {list.length === 0 ? <p className="os-empty">No open positions.</p> : (
        <div className="table-wrap">
          <table className="os-table">
            <thead><tr><th>Contract</th><th className="num-cell">Qty</th><th className="num-cell">Avg</th><th className="num-cell">LTP</th><th className="num-cell">P&amp;L</th><th>Stop loss</th><th>Target</th><th /></tr></thead>
            <tbody>
              {list.map((p) => {
                const pnl = p.ltp != null ? (p.ltp - p.avg) * p.qty : null;
                return (
                  <tr key={p.symbol}>
                    <td><b>{label(p)}</b><div className="muted small">{p.qty > 0 ? "Bought" : "Written"} · {p.opened.slice(11, 16)}</div></td>
                    <td className={`num-cell ${p.qty > 0 ? "text-success" : "text-danger"}`}>{p.qty > 0 ? "+" : ""}{p.qty.toLocaleString("en-IN")}<div className="muted small">{Math.abs(p.qty / p.lot)} lot</div></td>
                    <td className="num-cell">{num(p.avg)}</td>
                    <td className="num-cell">{num(p.ltp)}</td>
                    <td className={`num-cell ${tone(pnl)}`}>{rs(pnl)}{pnl != null && p.avg ? <div className="small">{(((p.ltp! - p.avg) / p.avg) * 100 * Math.sign(p.qty)).toFixed(1)}%</div> : null}</td>
                    <td><input className="os-lvl" type="number" step={0.05} defaultValue={p.sl ?? ""} placeholder="—" onBlur={(e) => level(p.symbol, "sl", e.target.value)} /></td>
                    <td><input className="os-lvl" type="number" step={0.05} defaultValue={p.target ?? ""} placeholder="—" onBlur={(e) => level(p.symbol, "target", e.target.value)} /></td>
                    <td><button type="button" className="secondary-button os-exit" disabled={!trading || p.ltp == null} onClick={() => exit(p.symbol)}>Exit</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Trades({ trades }: { trades: Trade[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? trades : trades.slice(0, 15);
  return (
    <section className="card os-section">
      <div className="os-sec-head"><h2>Orders <span className="os-count">{trades.length}</span></h2></div>
      {trades.length === 0 ? <p className="os-empty">No orders yet.</p> : (
        <div className="table-wrap">
          <table className="os-table">
            <thead><tr><th>Time</th><th>Contract</th><th>Side</th><th className="num-cell">Qty</th><th className="num-cell">Price</th><th className="num-cell">Booked P&amp;L</th><th>Why</th></tr></thead>
            <tbody>
              {shown.map((t) => (
                <tr key={t.id}>
                  <td className="muted">{day(t.at.slice(0, 10))} {t.at.slice(11, 16)}</td>
                  <td>{label(t)}</td>
                  <td className={t.side === "BUY" ? "text-success" : "text-danger"}>{t.side === "BUY" ? "Buy" : "Sell"}</td>
                  <td className="num-cell">{t.qty.toLocaleString("en-IN")}</td>
                  <td className="num-cell">{num(t.price)}</td>
                  <td className={`num-cell ${tone(t.realised)}`}>{t.realised ? rs(t.realised) : "—"}</td>
                  <td className="muted">{t.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {trades.length > 15 && <button type="button" className="ors-link" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${trades.length}`}</button>}
    </section>
  );
}

const compact = (v: number | null | undefined) => {
  if (v == null) return "—";
  const a = Math.abs(v);
  return a >= 1e7 ? `${(v / 1e7).toFixed(2)}Cr` : a >= 1e5 ? `${(v / 1e5).toFixed(2)}L` : a >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : `${Math.round(v)}`;
};

type Leg = { sym?: string; ltp: number | null; chg: number | null; vol: number | null; oi: number | null; oiChg: number | null; oiPct: number | null; iv: number | null; delta: number | null };

/** One side of a strike: the Angel tick for the price when it has one (the fastest), SAHI's chain for OI change (from
 *  the previous day's OI), IV and delta, and for everything when Angel has no tick for the contract. */
function legOf(sym: string | undefined, q: Quote | undefined, kind: "CE" | "PE", strike: number, spot: number | null, t: number, s?: SahiLeg | null): Leg {
  if (s && s[0]) {
    const ltp = q?.[0] ?? s[0];
    const prev = q?.[1] ?? s[1];
    const oi = s[3] ?? q?.[3] ?? null;
    const oiChg = s[3] != null && s[4] != null ? s[3] - s[4] : null;
    const iv = s[5] ?? (spot != null ? impliedVol(kind, ltp, spot, strike, t) : null);
    return { sym, ltp, chg: prev ? (ltp / prev - 1) * 100 : null, vol: q?.[2] ?? s[2], oi, oiChg,
      oiPct: oiChg != null && s[4] ? (oiChg / s[4]) * 100 : null, iv,
      delta: s[6] ?? (spot != null && iv != null ? delta(kind, spot, strike, t, iv) : null) };
  }
  if (!q) return { sym, ltp: null, chg: null, vol: null, oi: null, oiChg: null, oiPct: null, iv: null, delta: null };
  const [ltp, prev, vol, oi, oiPct] = q;
  const oiChg = oi != null && oiPct != null && oiPct > -100 ? oi - oi / (1 + oiPct / 100) : null;
  const iv = spot != null ? impliedVol(kind, ltp, spot, strike, t) : null;
  return { sym, ltp, chg: prev ? (ltp / prev - 1) * 100 : null, vol: vol ?? null, oi: oi ?? null, oiChg, oiPct: oiPct ?? null,
    iv, delta: spot != null && iv != null ? delta(kind, spot, strike, t, iv) : null };
}

/** The option chain, laid out like a broker's (owner, 2026-12-21: "sahi wala proper option chain deta hai ... ui sahi
 *  karo"): OI with a bar, OI change, volume, IV and LTP each side of the strike; a line marks the underlying's price;
 *  Buy / Sell appear on the row under the pointer; PCR, max pain and ATM IV on top. */
function ChainTable({ rows, quotes, sahi, spot, atm, expiry, name, boxRef, held, trading, contractOf, onPick, empty }: {
  rows: ChainRow[]; quotes: Record<string, Quote>; sahi: SahiSnap["rows"] | null; spot: number | null; atm: number | null; expiry: string | null; name: string;
  boxRef: RefObject<HTMLDivElement | null>; held: Account["positions"]; trading: boolean;
  contractOf: (r: ChainRow, kind: "CE" | "PE") => Contract | null; onPick: (c: Contract, side: Side) => void; empty: string;
}) {
  const t = expiry ? yearsToExpiry(expiry) : 0;
  const legs = rows.map((r) => {
    const s = sahi?.[String(r.strike)];
    return {
      r, ce: legOf(r.CE, r.CE ? quotes[r.CE] : undefined, "CE", r.strike, spot, t, s?.[0]),
      pe: legOf(r.PE, r.PE ? quotes[r.PE] : undefined, "PE", r.strike, spot, t, s?.[1]),
    };
  });
  const maxOi = Math.max(1, ...legs.flatMap((l) => [l.ce.oi ?? 0, l.pe.oi ?? 0]));
  const oiRows = legs.map((l) => ({ strike: l.r.strike, ceOi: l.ce.oi, peOi: l.pe.oi }));
  const ratio = pcr(oiRows);
  const pain = maxPain(oiRows);
  const atmLeg = legs.find((l) => l.r.strike === atm);
  const atmIv = atmLeg ? [atmLeg.ce.iv, atmLeg.pe.iv].filter((x): x is number => x != null) : [];
  const totCe = oiRows.reduce((a, r) => a + (r.ceOi ?? 0), 0), totPe = oiRows.reduce((a, r) => a + (r.peOi ?? 0), 0);
  const days = expiry ? Math.max(0, Math.ceil(t * 365)) : null;
  const spotAfter = spot == null ? -1 : legs.findIndex((l) => l.r.strike > spot); // the spot line goes before this row

  const side = (l: Leg, kind: "CE" | "PE", r: ChainRow) => {
    const c = contractOf(r, kind);
    const itm = spot != null && (kind === "CE" ? r.strike < spot : r.strike > spot);
    const cls = itm ? " oc-itm" : "";
    const ltpCell = (
      <td className={`oc-ltp${cls}`}>
        <span className="oc-price">{num(l.ltp)}</span>
        <span className={`oc-chg ${tone(l.chg)}`}>{l.chg == null ? "" : `${l.chg >= 0 ? "+" : ""}${l.chg.toFixed(1)}%`}</span>
        {l.delta != null && Math.abs(l.delta) >= 0.01 && <span className="oc-delta" title="Delta">Δ {l.delta.toFixed(2)}</span>}
        {held[l.sym ?? ""] && <span className="oc-held" title="Open position" />}
        <span className="oc-bs">
          <button type="button" className="os-b" disabled={!c || l.ltp == null || !trading} onClick={() => c && onPick(c, "BUY")}>B</button>
          <button type="button" className="os-s" disabled={!c || l.ltp == null || !trading} onClick={() => c && onPick(c, "SELL")}>S</button>
        </span>
      </td>
    );
    const oiCell = (
      <td className={`oc-oi${cls}`}>
        <span className={`oc-bar oc-bar-${kind}`} style={{ width: `${((l.oi ?? 0) / maxOi) * 100}%` }} />
        <span className="oc-num">{compact(l.oi)}</span>
      </td>
    );
    const cells = [
      oiCell,
      <td key="oic" className={`oc-n${cls} ${tone(l.oiChg)}`}>{l.oiChg == null ? "—" : `${l.oiChg > 0 ? "+" : ""}${compact(l.oiChg)}`}</td>,
      <td key="vol" className={`oc-n${cls}`}>{compact(l.vol)}</td>,
      <td key="iv" className={`oc-n${cls}`}>{l.iv == null ? "—" : (l.iv * 100).toFixed(1)}</td>,
      ltpCell,
    ];
    return kind === "CE" ? cells : [...cells].reverse();
  };

  return (
    <section className="card os-chain-card">
      <div className="oc-stats">
        <div><span>PCR</span><b>{ratio == null ? "—" : ratio.toFixed(2)}</b></div>
        <div><span>Max pain</span><b>{pain == null ? "—" : num(pain, 0)}</b></div>
        <div><span>ATM IV</span><b>{atmIv.length ? `${((atmIv.reduce((a, b) => a + b, 0) / atmIv.length) * 100).toFixed(1)}%` : "—"}</b></div>
        <div><span>Call OI</span><b>{compact(totCe || null)}</b></div>
        <div><span>Put OI</span><b>{compact(totPe || null)}</b></div>
        <div><span>Expiry</span><b>{expiry ? `${day(expiry)}${days != null ? ` · ${days}d` : ""}` : "—"}</b></div>
      </div>
      <div className="table-wrap os-chain-scroll" ref={boxRef}>
        <table className="oc">
          <thead>
            <tr className="oc-head-sides"><th colSpan={5} className="oc-calls">Calls</th><th /><th colSpan={5} className="oc-puts">Puts</th></tr>
            <tr>
              <th>OI</th><th>OI chg</th><th>Volume</th><th>IV</th><th className="oc-ltp-h">LTP</th>
              <th className="oc-strike">Strike</th>
              <th className="oc-ltp-h">LTP</th><th>IV</th><th>Volume</th><th>OI chg</th><th>OI</th>
            </tr>
          </thead>
          <tbody>
            {legs.map((l, i) => (
              <ChainRowView key={l.r.strike} spotLine={i === spotAfter && spot != null ? `${name} ${num(spot)}` : null}>
                <tr data-strike={l.r.strike} className={l.r.strike === atm ? "oc-atm" : ""}>
                  {side(l.ce, "CE", l.r)}
                  <td className="oc-strike">{num(l.r.strike, l.r.strike % 1 ? 2 : 0)}</td>
                  {side(l.pe, "PE", l.r)}
                </tr>
              </ChainRowView>
            ))}
            {!legs.length && <tr><td colSpan={11} className="muted">{empty}</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="oc-foot muted small">{sahi ? "Live prices · OI, IV and delta from SAHI" : "Live prices and OI · IV from the price (Black-Scholes)"} · hover a row for B / S</p>
    </section>
  );
}

function ChainRowView({ spotLine, children }: { spotLine: string | null; children: ReactNode }) {
  return (
    <>
      {spotLine && <tr className="oc-spot"><td colSpan={11}><div className="oc-spotline"><span>{spotLine}</span></div></td></tr>}
      {children}
    </>
  );
}

const fmtK = (v: number) => (Math.abs(v) >= 1e5 ? `${(v / 1e5).toFixed(1)}L` : Math.abs(v) >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : `${Math.round(v)}`);

/** Payoff of the open positions in this underlying (2026-12-21, StockMock's simulator as a reference, live): the P&L at
 *  the first expiry and right now across the underlying's price, with margin, max profit / loss, R:R, chance of profit,
 *  net premium and breakevens. */
function PayoffPanel({ acc, name, spot }: { acc: Account; name: string; spot: number | null }) {
  const [hover, setHover] = useState<number | null>(null);
  // drawn at its real width so text and lines keep their size on any screen
  const [boxW, setBoxW] = useState(640);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!box) return;
    const ro = new ResizeObserver(([e]) => setBoxW(Math.max(320, Math.round(e.contentRect.width))));
    ro.observe(box);
    return () => ro.disconnect();
  }, [box]);
  const pos = Object.values(acc.positions).filter((p) => p.name === name);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(id); }, []);
  const legs: PayLeg[] = pos.map((p) => {
    const t = yearsToExpiry(p.expiry, now);
    return { kind: p.kind, strike: p.strike, qty: p.qty, avg: p.avg, expiry: p.expiry, ltp: p.ltp,
      iv: spot != null && p.ltp != null ? impliedVol(p.kind, p.ltp, spot, p.strike, t) : null };
  });
  const pf = spot != null ? payoff(legs, spot, now) : null;
  const margin = pos.reduce((m, p) => m + marginOf(p, spot), 0);
  const open = pos.reduce((m, p) => m + (p.ltp != null ? (p.ltp - p.avg) * p.qty : 0), 0);
  const W = boxW, H = 260, L = 52, R = 14, T = 16, B = 26;
  if (!pos.length || !pf) {
    return (
      <section className="card os-payoff">
        <div className="os-payoff-head"><b>Payoff</b><span>{name}</span></div>
        <div className="os-pstats os-pstats-empty">
          {["Est. margin", "Open P&L", "Max profit", "Max loss", "R:R", "POP", "Net premium", "Breakevens"].map((k) => <div key={k}><span>{k}</span><b>—</b></div>)}
        </div>
        <div className="os-chart-empty">
          {pos.length ? <p>Waiting for the live price…</p> : <>
            <p>Press <span className="os-b os-mini">B</span> to buy or <span className="os-s os-mini">S</span> to write a strike in the chain.</p>
            <p className="muted">The payoff on expiry and today, breakevens and the chance of profit show here. Orders fill at the live price · ₹{CHARGE_PER_ORDER} an order · written options block about 12% (index) or 20% (stock) as margin.</p>
          </>}
        </div>
      </section>
    );
  }
  const ys = [...pf.atExpiry, ...pf.today, 0];
  let yMin = Math.min(...ys), yMax = Math.max(...ys);
  const pad = (yMax - yMin) * 0.08 || 1;
  yMin -= pad; yMax += pad;
  const x0 = pf.xs[0], x1 = pf.xs[pf.xs.length - 1];
  const sx = (x: number) => L + ((x - x0) / (x1 - x0)) * (W - L - R);
  const sy = (y: number) => T + ((yMax - y) / (yMax - yMin)) * (H - T - B);
  const line = (vals: number[]) => vals.map((v, i) => `${i ? "L" : "M"}${sx(pf.xs[i]).toFixed(1)},${sy(v).toFixed(1)}`).join("");
  const area = `${line(pf.atExpiry)}L${sx(x1)},${sy(0)}L${sx(x0)},${sy(0)}Z`;
  const nT = Math.max(4, Math.min(8, Math.round(W / 150)));
  const ticks = Array.from({ length: nT }, (_, i) => x0 + ((x1 - x0) * (i + 0.5)) / nT);
  const hi = hover != null ? Math.round(((hover - L) / (W - L - R)) * (pf.xs.length - 1)) : null;
  const hx = hi != null && hi >= 0 && hi < pf.xs.length ? hi : null;
  const rr = pf.maxProfit != null && pf.maxLoss != null && pf.maxLoss < 0 ? pf.maxProfit / -pf.maxLoss : null;
  const expDay = new Date(pf.expiryMs + 330 * 60_000).toISOString().slice(0, 10);
  return (
    <section className="card os-payoff">
      <div className="os-payoff-head"><b>Payoff</b><span>{name} · {pos.length} leg{pos.length === 1 ? "" : "s"}</span></div>
      <div className="os-pstats">
        <div><span>Est. margin</span><b>{rs(margin)}</b></div>
        <div><span>Open P&amp;L</span><b className={tone(open)}>{rs(open)}</b></div>
        <div><span>Max profit</span><b className="text-success">{pf.maxProfit == null ? "Unlimited" : rs(pf.maxProfit)}</b></div>
        <div><span>Max loss</span><b className="text-danger">{pf.maxLoss == null ? "Unlimited" : rs(pf.maxLoss)}</b></div>
        <div><span>R:R</span><b>{rr == null ? "—" : `${rr.toFixed(2)} : 1`}</b></div>
        <div><span>POP</span><b>{pf.pop == null ? "—" : `${(pf.pop * 100).toFixed(1)}%`}</b></div>
        <div><span>{pf.netPremium >= 0 ? "Net credit" : "Net debit"}</span><b>{rs(Math.abs(pf.netPremium))}</b></div>
        <div><span>Breakevens</span><b>{pf.breakevens.length ? pf.breakevens.map((b) => num(b, 0)).join(" · ") : "—"}</b></div>
      </div>
      <div ref={setBox} className="os-chart-box">
      <svg className="os-chart" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Payoff chart"
        onMouseMove={(e) => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); setHover(((e.clientX - r.left) / r.width) * W); }}
        onMouseLeave={() => setHover(null)}>
        <defs>
          <clipPath id="os-up"><rect x={0} y={0} width={W} height={sy(0)} /></clipPath>
          <clipPath id="os-dn"><rect x={0} y={sy(0)} width={W} height={H} /></clipPath>
        </defs>
        <path d={area} className="os-area-up" clipPath="url(#os-up)" />
        <path d={area} className="os-area-dn" clipPath="url(#os-dn)" />
        <line x1={L} x2={W - R} y1={sy(0)} y2={sy(0)} className="os-zero" />
        {ticks.map((x) => (
          <g key={x}>
            <line x1={sx(x)} x2={sx(x)} y1={T} y2={H - B} className="os-grid" />
            <text x={sx(x)} y={H - 8} className="os-axis" textAnchor="middle">{Math.round(x).toLocaleString("en-IN")}</text>
          </g>
        ))}
        {[yMax - pad, 0, yMin + pad].filter((y) => y === 0 || Math.abs(sy(y) - sy(0)) > 14).map((y) => <text key={y} x={L - 6} y={sy(y) + 4} className="os-axis" textAnchor="end">{fmtK(y)}</text>)}
        {pf.breakevens.map((b) => <line key={b} x1={sx(b)} x2={sx(b)} y1={T} y2={H - B} className="os-be" />)}
        <path d={line(pf.today)} className="os-today" />
        <path d={line(pf.atExpiry)} className="os-expiry-line" />
        {spot != null && <>
          <line x1={sx(spot)} x2={sx(spot)} y1={T} y2={H - B} className="os-spot-line" />
          <text x={sx(spot)} y={T + 10} className="os-spot-label" textAnchor="middle">{name} {num(spot, 0)}</text>
        </>}
        {hx != null && <>
          <line x1={sx(pf.xs[hx])} x2={sx(pf.xs[hx])} y1={T} y2={H - B} className="os-hover" />
          <circle cx={sx(pf.xs[hx])} cy={sy(pf.atExpiry[hx])} r={3.5} className="os-dot-exp" />
          <circle cx={sx(pf.xs[hx])} cy={sy(pf.today[hx])} r={3.5} className="os-dot-today" />
        </>}
      </svg>
      </div>
      <div className="os-legend">
        {hx != null
          ? <span>At <b>{num(pf.xs[hx], 0)}</b> ({(((pf.xs[hx] / (spot ?? pf.xs[hx])) - 1) * 100).toFixed(1)}%): on {day(expDay)} <b className={tone(pf.atExpiry[hx])}>{rs(pf.atExpiry[hx])}</b> · today <b className={tone(pf.today[hx])}>{rs(pf.today[hx])}</b></span>
          : <><span><i className="os-key os-key-exp" />On expiry ({day(expDay)})</span><span><i className="os-key os-key-today" />Today</span><span className="muted">Move the pointer over the chart to read a price</span></>}
      </div>
    </section>
  );
}
