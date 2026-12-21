import { useEffect, useMemo, useRef, useState } from "react";
import { PageHero } from "../components/PageHero";
import { optionSimApi, type Chain, type ChainRow, type Underlyings } from "../services/optionSimApi";
import {
  CHARGE_PER_ORDER, DEFAULT_CAPITAL, fill, newAccount, onPrices, orderNeeds, setLevels, settleExpired, summary,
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

type Quote = [number, number | null];
type Ticket = { c: Contract; side: Side };
type Status = "loading" | "connecting" | "live" | "closed" | "error";

function Motif() {
  return (
    <svg viewBox="-110 -80 220 160" className="motif-svg">
      <path d="M-95 40 C -40 40, -20 -50, 0 -50 S 40 40, 95 40" fill="none" stroke="currentColor" strokeWidth={4} strokeLinecap="round" />
      <line x1={0} y1={-62} x2={0} y2={52} className="m-dash" />
      <circle cx={0} cy={-50} r={6} style={{ fill: "#16a34a" }} />
    </svg>
  );
}

export function OptionSimulatorPage() {
  const [acc, setAcc] = useState<Account>(load);
  useEffect(() => { try { localStorage.setItem(STORE, JSON.stringify(acc)); } catch { /* storage full: this visit still works */ } }, [acc]);

  const [unders, setUnders] = useState<Underlyings | null>(null);
  const [name, setName] = useState("NIFTY");
  const [expiry, setExpiry] = useState<string | undefined>(undefined);
  const [chain, setChain] = useState<Chain | null>(null);
  const [chainErr, setChainErr] = useState<string | null>(null);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [status, setStatus] = useState<Status>("loading");
  const [win, setWin] = useState<{ from: number; to: number } | null>(null);
  const [center, setCenter] = useState<number | null>(null);
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [notes, setNotes] = useState<Trade[]>([]);
  const [stockQuery, setStockQuery] = useState("");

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
  const heldKey = held.join(",");
  useEffect(() => {
    if (!chain || chain.expiry !== expiry) return;
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const open = () => {
      setStatus("connecting");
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
  }, [chain, expiry, center, heldKey]);

  const spot = quotes[name]?.[0] ?? null;
  const spotPrev = quotes[name]?.[1] ?? null;
  const step = chain && chain.strikes.length > 1 ? chain.strikes[1].strike - chain.strikes[0].strike : 0;
  // re-centre the streamed strikes when the price walks near the edge of the window
  useEffect(() => {
    if (spot == null || !win || !step) return;
    if (spot < win.from + 3 * step || spot > win.to - 3 * step) setCenter(Math.round(spot / step) * step);
  }, [spot, win, step]);

  // live prices: mark positions, run stop losses and targets
  const ltps = useMemo(() => Object.fromEntries(Object.entries(quotes).map(([k, v]) => [k, v[0]])), [quotes]);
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

  const rows: ChainRow[] = useMemo(() => {
    if (!chain) return [];
    if (win && status === "live") return chain.strikes.filter((r) => r.strike >= win.from && r.strike <= win.to);
    const mid = spot ?? chain.strikes[Math.floor(chain.strikes.length / 2)]?.strike ?? 0;
    const i = chain.strikes.reduce((b, r, k) => (Math.abs(r.strike - mid) < Math.abs(chain.strikes[b].strike - mid) ? k : b), 0);
    return chain.strikes.slice(Math.max(0, i - 12), i + 13);
  }, [chain, win, status, spot]);
  const atm = spot != null && rows.length ? rows.reduce((b, r) => (Math.abs(r.strike - spot) < Math.abs(b.strike - spot) ? r : b), rows[0]).strike : null;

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

  return (
    <div className="page os-page">
      <PageHero
        tone="b15"
        eyebrow="Paper trading · live prices"
        title="Option Simulator"
        subtitle="Buy and write NIFTY, BANKNIFTY and stock options at live prices with practice money — positions, stop loss, target and P&L, as on a broker's screen."
        motif={<Motif />}
      >
        <span className="hero-pill">Practice only — no real orders</span>
      </PageHero>

      <section className="os-account" aria-label="Account">
        <div><span>Capital</span><b>{rs(acc.capital)}</b></div>
        <div><span>Available</span><b>{rs(sum.available)}</b></div>
        <div><span>Margin used</span><b>{rs(sum.used)}</b></div>
        <div><span>Realised</span><b className={tone(acc.realised)}>{rs(acc.realised)}</b></div>
        <div><span>Open P&amp;L</span><b className={tone(sum.unrealised)}>{rs(sum.unrealised)}</b></div>
        <div><span>Total P&amp;L</span><b className={tone(sum.total)}>{rs(sum.total)}</b><em>after {rs(acc.charges)} charges</em></div>
        <button type="button" className="secondary-button os-reset" onClick={reset}>Reset</button>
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

      <section className="card os-bar">
        <div className="os-under">
          {(unders?.indices ?? ["NIFTY", "BANKNIFTY"]).map((n) => (
            <button key={n} type="button" className={`os-chip${name === n ? " on" : ""}`} onClick={() => pickUnderlying(n)}>{n}</button>
          ))}
          <input
            className="os-search" list="os-stocks" placeholder="Stock options…" value={stockQuery}
            onChange={(e) => {
              const v = e.target.value.toUpperCase();
              setStockQuery(v);
              if (unders?.stocks.includes(v)) { pickUnderlying(v); setStockQuery(""); }
            }}
          />
          <datalist id="os-stocks">{unders?.stocks.map((s) => <option key={s} value={s} />)}</datalist>
          {chain && !chain.index && <span className="os-chip on">{chain.name}</span>}
        </div>
        <label className="os-exp">
          <span>Expiry</span>
          <select value={expiry ?? ""} onChange={(e) => { setExpiry(e.target.value); setWin(null); setCenter(null); }}>
            {chain?.expiries.map((x) => <option key={x} value={x}>{day(x)} {x.slice(0, 4)}</option>)}
          </select>
        </label>
        <div className="os-spot">
          <span className="os-spot-name">{name}</span>
          <b>{num(spot)}</b>
          {spot != null && spotPrev ? <span className={tone(spot - spotPrev)}>{spot >= spotPrev ? "+" : ""}{num(spot - spotPrev)} ({((spot / spotPrev - 1) * 100).toFixed(2)}%)</span> : null}
          <span className={`os-live os-live-${status}`}><span className="or-live-dot" aria-hidden="true" />
            {status === "live" ? "Live" : status === "closed" ? "Market closed" : status === "error" ? "Not available" : "Connecting…"}</span>
        </div>
        {chain && <span className="muted small os-lot">Lot {chain.lot.toLocaleString("en-IN")}</span>}
      </section>

      {status === "closed" && <p className="os-hint">Paper trading runs in market hours, 9:15 to 3:30. The chain shows its strikes; prices come in when the market opens.</p>}
      {chainErr && <p className="os-hint os-hint-err">{chainErr}</p>}

      <div className="os-main">
        <section className="card os-chain-card">
          <div className="table-wrap">
            <table className="os-chain">
              <thead>
                <tr>
                  <th className="os-c">Calls</th><th className="num-cell os-c">LTP</th><th className="num-cell os-c">Chg</th>
                  <th className="os-strike">Strike</th>
                  <th className="num-cell os-p">Chg</th><th className="num-cell os-p">LTP</th><th className="os-p os-right">Puts</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const cq = r.CE ? quotes[r.CE] : undefined;
                  const pq = r.PE ? quotes[r.PE] : undefined;
                  const ce = contractOf(r, "CE");
                  const pe = contractOf(r, "PE");
                  const itmC = spot != null && r.strike < spot;
                  const itmP = spot != null && r.strike > spot;
                  const chg = (q?: Quote) => (q && q[1] ? ((q[0] / q[1] - 1) * 100) : null);
                  const btns = (c: Contract | null, q?: Quote) => (
                    <span className="os-bs">
                      <button type="button" className="os-b" disabled={!c || !q || !trading} onClick={() => c && setTicket({ c, side: "BUY" })}>B</button>
                      <button type="button" className="os-s" disabled={!c || !q || !trading} onClick={() => c && setTicket({ c, side: "SELL" })}>S</button>
                    </span>
                  );
                  return (
                    <tr key={r.strike} className={r.strike === atm ? "os-atm" : ""}>
                      <td className={itmC ? "os-itm" : ""}>{btns(ce, cq)}{acc.positions[r.CE ?? ""] && <span className="os-held" title="Open position">●</span>}</td>
                      <td className={`num-cell ${itmC ? "os-itm" : ""}`}><b>{num(cq?.[0])}</b></td>
                      <td className={`num-cell small ${itmC ? "os-itm" : ""} ${tone(chg(cq))}`}>{chg(cq) == null ? "" : `${chg(cq)!.toFixed(1)}%`}</td>
                      <td className="os-strike">{num(r.strike, r.strike % 1 ? 2 : 0)}{r.strike === atm && <span className="os-atm-tag">ATM</span>}</td>
                      <td className={`num-cell small ${itmP ? "os-itm" : ""} ${tone(chg(pq))}`}>{chg(pq) == null ? "" : `${chg(pq)!.toFixed(1)}%`}</td>
                      <td className={`num-cell ${itmP ? "os-itm" : ""}`}><b>{num(pq?.[0])}</b></td>
                      <td className={`os-right ${itmP ? "os-itm" : ""}`}>{acc.positions[r.PE ?? ""] && <span className="os-held" title="Open position">●</span>}{btns(pe, pq)}</td>
                    </tr>
                  );
                })}
                {!rows.length && <tr><td colSpan={7} className="muted">{chainErr ? "—" : "Loading the option chain…"}</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="card os-ticket">
          {ticket
            ? <OrderTicket key={`${ticket.c.symbol}-${ticket.side}`} t={ticket} acc={acc} ltp={quotes[ticket.c.symbol]?.[0] ?? acc.positions[ticket.c.symbol]?.ltp ?? null}
                spot={spot} trading={trading} onSide={(side) => setTicket({ ...ticket, side })} onClose={() => setTicket(null)}
                onPlace={(qty, price, sl, target) => { setAcc((a) => fill(a, ticket.c, ticket.side, qty, price, istNow(), "Order", { sl, target })); setTicket(null); }} />
            : <div className="os-ticket-empty">
                <b>Place an order</b>
                <p>Press <span className="os-b os-mini">B</span> to buy or <span className="os-s os-mini">S</span> to write an option in the chain. Orders fill at the live price; add a stop loss or target if you like.</p>
                <p className="muted small">Charges: ₹{CHARGE_PER_ORDER} an order. Written options block an approximate margin (12% of the index, 20% of the stock price).</p>
              </div>}
        </aside>
      </div>

      <Positions acc={acc} setAcc={setAcc} trading={trading} />
      <Trades trades={acc.trades} />
    </div>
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
