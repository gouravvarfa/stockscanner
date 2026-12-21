/**
 * Option Simulator - paper trading engine (2026-12-21, owner: "ek proper option simulator banao"). Pure functions over
 * one account kept in this browser: market orders fill at the live price, positions net per contract (average price,
 * realised P&L on every reduction), stop loss / target on the premium, an approximate margin for written options and a
 * flat charge per order. Nothing here places a real order.
 */

export type Side = "BUY" | "SELL";
export type Contract = { symbol: string; name: string; expiry: string; strike: number; kind: "CE" | "PE"; lot: number; index: boolean };
export type Position = Contract & {
  qty: number; // + long, - short (units, not lots)
  avg: number;
  sl: number | null;
  target: number | null;
  ltp: number | null;
  opened: string;
};
export type Trade = Contract & { id: string; at: string; side: Side; qty: number; price: number; realised: number; reason: string };
export type Account = { capital: number; realised: number; charges: number; positions: Record<string, Position>; trades: Trade[]; day: string };

export const CHARGE_PER_ORDER = 20;
/** margin blocked per unit of a written option, as a share of the underlying's price (approximate SPAN + exposure) */
export const SHORT_MARGIN = { index: 0.12, stock: 0.2 };
export const DEFAULT_CAPITAL = 10_00_000;

export function newAccount(capital = DEFAULT_CAPITAL, day = ""): Account {
  return { capital, realised: 0, charges: 0, positions: {}, trades: [], day };
}

const id = () => Math.random().toString(36).slice(2, 10);

/** Fill a market order at `price`: adds to, reduces, closes or flips the position in that contract. */
export function fill(acc: Account, c: Contract, side: Side, qty: number, price: number, at: string, reason = "Order",
  opts: { sl?: number | null; target?: number | null } = {}): Account {
  if (!(qty > 0) || !(price >= 0)) return acc;
  const signed = side === "BUY" ? qty : -qty;
  const cur = acc.positions[c.symbol];
  const positions = { ...acc.positions };
  let realised = 0;
  if (!cur || cur.qty === 0) {
    positions[c.symbol] = { ...c, qty: signed, avg: price, sl: opts.sl ?? null, target: opts.target ?? null, ltp: price, opened: at };
  } else if (Math.sign(cur.qty) === Math.sign(signed)) {
    const q = cur.qty + signed;
    positions[c.symbol] = { ...cur, qty: q, avg: (cur.avg * Math.abs(cur.qty) + price * qty) / Math.abs(q), ltp: price,
      sl: opts.sl !== undefined ? opts.sl : cur.sl, target: opts.target !== undefined ? opts.target : cur.target };
  } else {
    const closing = Math.min(Math.abs(cur.qty), qty);
    realised = (price - cur.avg) * closing * Math.sign(cur.qty);
    const left = cur.qty + signed;
    if (left === 0) delete positions[c.symbol];
    else if (Math.sign(left) === Math.sign(cur.qty)) positions[c.symbol] = { ...cur, qty: left, ltp: price };
    else positions[c.symbol] = { ...c, qty: left, avg: price, sl: opts.sl ?? null, target: opts.target ?? null, ltp: price, opened: at };
  }
  const trade: Trade = { ...c, id: id(), at, side, qty, price, realised, reason };
  return { ...acc, positions, realised: acc.realised + realised, charges: acc.charges + CHARGE_PER_ORDER, trades: [trade, ...acc.trades].slice(0, 500) };
}

/** Margin a position holds: the premium paid for a long, an approximate margin for a short. */
export function marginOf(p: Position, spot: number | null | undefined): number {
  if (p.qty > 0) return p.avg * p.qty;
  const base = spot && spot > 0 ? spot : p.strike;
  return base * Math.abs(p.qty) * (p.index ? SHORT_MARGIN.index : SHORT_MARGIN.stock);
}

export type Summary = { used: number; available: number; unrealised: number; total: number; equity: number };

export function summary(acc: Account, spots: Record<string, number>): Summary {
  let used = 0, unrealised = 0;
  for (const p of Object.values(acc.positions)) {
    used += marginOf(p, spots[p.name]);
    if (p.ltp != null) unrealised += (p.ltp - p.avg) * p.qty;
  }
  const total = acc.realised + unrealised - acc.charges;
  // a written option's premium is received in cash, so it does not reduce what is available
  const shortPremium = Object.values(acc.positions).reduce((s, p) => s + (p.qty < 0 ? p.avg * -p.qty : 0), 0);
  return { used, unrealised, total, equity: acc.capital + total, available: acc.capital + acc.realised - acc.charges - used + shortPremium + Math.min(0, unrealised) };
}

/** Funds an order needs before it is placed (the reducing part of an order needs none). */
export function orderNeeds(acc: Account, c: Contract, side: Side, qty: number, price: number, spot: number | null | undefined): number {
  const cur = acc.positions[c.symbol]?.qty ?? 0;
  const signed = side === "BUY" ? qty : -qty;
  const opening = Math.sign(cur) === Math.sign(signed) || cur === 0 ? qty : Math.max(0, qty - Math.abs(cur));
  if (opening === 0) return CHARGE_PER_ORDER;
  const probe: Position = { ...c, qty: side === "BUY" ? opening : -opening, avg: price, sl: null, target: null, ltp: price, opened: "" };
  return marginOf(probe, spot) - (side === "SELL" ? price * opening : 0) + CHARGE_PER_ORDER;
}

/** New prices: marks every position and exits the ones whose stop loss or target was hit. */
export function onPrices(acc: Account, quotes: Record<string, number>, at: string): { acc: Account; exits: Trade[] } {
  let next = acc;
  let changed = false;
  const exits: Trade[] = [];
  for (const p of Object.values(acc.positions)) {
    const ltp = quotes[p.symbol];
    if (ltp == null || ltp === p.ltp) continue;
    changed = true;
    const long = p.qty > 0;
    const hitSl = p.sl != null && (long ? ltp <= p.sl : ltp >= p.sl);
    const hitTarget = p.target != null && (long ? ltp >= p.target : ltp <= p.target);
    if (hitSl || hitTarget) {
      next = fill(next, p, long ? "SELL" : "BUY", Math.abs(p.qty), ltp, at, hitSl ? "Stop loss" : "Target");
      exits.push(next.trades[0]);
    } else {
      next = { ...next, positions: { ...next.positions, [p.symbol]: { ...next.positions[p.symbol], ltp } } };
    }
  }
  return { acc: changed ? next : acc, exits };
}

export function setLevels(acc: Account, symbol: string, sl: number | null, target: number | null): Account {
  const p = acc.positions[symbol];
  return p ? { ...acc, positions: { ...acc.positions, [symbol]: { ...p, sl, target } } } : acc;
}

/** Expired contracts are closed at their last known price (the simulator has no settlement prices). */
export function settleExpired(acc: Account, today: string, at: string): Account {
  let next = acc;
  for (const p of Object.values(acc.positions)) {
    if (p.expiry < today) next = fill(next, p, p.qty > 0 ? "SELL" : "BUY", Math.abs(p.qty), p.ltp ?? p.avg, at, "Expired");
  }
  return next;
}
