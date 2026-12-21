/**
 * Option maths for the simulator's chain (2026-12-21): Black-Scholes price, implied volatility and delta, worked out in
 * the browser from the live option price, the underlying's price and the time left to expiry (15:30 IST on the expiry
 * day). Rate RISK_FREE; no dividends. Plus the chain summaries a broker shows: PCR and max pain.
 */

export const RISK_FREE = 0.065;
const YEAR_MS = 365 * 24 * 3600 * 1000;

function ncdf(x: number): number {
  // Abramowitz-Stegun 7.1.26 via erf, |error| < 1.5e-7
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Years from `nowMs` to 15:30 IST on `expiry` (YYYY-MM-DD). */
export function yearsToExpiry(expiry: string, nowMs = Date.now()): number {
  const end = Date.parse(`${expiry}T15:30:00+05:30`);
  return Math.max(0, (end - nowMs) / YEAR_MS);
}

export function bsPrice(kind: "CE" | "PE", s: number, k: number, t: number, vol: number, r = RISK_FREE): number {
  if (t <= 0 || vol <= 0) return Math.max(0, kind === "CE" ? s - k : k - s);
  const d1 = (Math.log(s / k) + (r + vol * vol / 2) * t) / (vol * Math.sqrt(t));
  const d2 = d1 - vol * Math.sqrt(t);
  return kind === "CE" ? s * ncdf(d1) - k * Math.exp(-r * t) * ncdf(d2) : k * Math.exp(-r * t) * ncdf(-d2) - s * ncdf(-d1);
}

/** Implied volatility (0.25 = 25%) by bisection; null when the price is below intrinsic value or no time is left. */
export function impliedVol(kind: "CE" | "PE", price: number, s: number, k: number, t: number, r = RISK_FREE): number | null {
  if (!(price > 0) || !(s > 0) || !(k > 0) || t <= 1e-6) return null;
  let lo = 0.001, hi = 5;
  if (price < bsPrice(kind, s, k, t, lo, r) || price > bsPrice(kind, s, k, t, hi, r)) return null;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (bsPrice(kind, s, k, t, mid, r) > price) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

export function delta(kind: "CE" | "PE", s: number, k: number, t: number, vol: number, r = RISK_FREE): number {
  if (t <= 0 || vol <= 0) return kind === "CE" ? (s > k ? 1 : 0) : (s < k ? -1 : 0);
  const d1 = (Math.log(s / k) + (r + vol * vol / 2) * t) / (vol * Math.sqrt(t));
  return kind === "CE" ? ncdf(d1) : ncdf(d1) - 1;
}

/** Put-call ratio of open interest. */
export function pcr(rows: { ceOi: number | null; peOi: number | null }[]): number | null {
  let c = 0, p = 0;
  for (const r of rows) { c += r.ceOi ?? 0; p += r.peOi ?? 0; }
  return c > 0 ? p / c : null;
}

/** Max pain: the expiry price at which option writers pay out the least. */
export function maxPain(rows: { strike: number; ceOi: number | null; peOi: number | null }[]): number | null {
  if (!rows.some((r) => (r.ceOi ?? 0) + (r.peOi ?? 0) > 0)) return null;
  let best: number | null = null, bestPay = Infinity;
  for (const at of rows) {
    let pay = 0;
    for (const r of rows) pay += (r.ceOi ?? 0) * Math.max(0, at.strike - r.strike) + (r.peOi ?? 0) * Math.max(0, r.strike - at.strike);
    if (pay < bestPay) { bestPay = pay; best = at.strike; }
  }
  return best;
}

/* ---- Payoff of the open positions (2026-12-21, owner: StockMock's simulator as a reference, "iss time ka karna hai") */
export type Leg = { kind: "CE" | "PE"; strike: number; qty: number; avg: number; expiry: string; iv: number | null; ltp: number | null };
const DEFAULT_IV = 0.15;

function legValue(l: Leg, s: number, atMs: number): number {
  const t = yearsToExpiry(l.expiry, atMs);
  return t <= 0 ? Math.max(0, l.kind === "CE" ? s - l.strike : l.strike - s) : bsPrice(l.kind, s, l.strike, t, l.iv ?? DEFAULT_IV);
}

/** P&L of all legs if the underlying is at `s` at the moment `atMs`. */
export function pnlAt(legs: Leg[], s: number, atMs: number): number {
  return legs.reduce((sum, l) => sum + (legValue(l, s, atMs) - l.avg) * l.qty, 0);
}

export type Payoff = {
  xs: number[]; atExpiry: number[]; today: number[]; expiryMs: number;
  maxProfit: number | null; maxLoss: number | null; // null = unlimited
  breakevens: number[]; pop: number | null; netPremium: number;
};

/** The payoff on the first expiry among the legs (later legs valued with their time left) and right now. */
export function payoff(legs: Leg[], spot: number, nowMs = Date.now(), span = 0.08, points = 161): Payoff | null {
  if (!legs.length || !(spot > 0)) return null;
  const expiry = legs.map((l) => l.expiry).sort()[0];
  const expiryMs = Date.parse(`${expiry}T15:30:00+05:30`);
  const lo = spot * (1 - span), hi = spot * (1 + span);
  const xs = Array.from({ length: points }, (_, i) => lo + ((hi - lo) * i) / (points - 1));
  const atExpiry = xs.map((x) => pnlAt(legs, x, expiryMs));
  const today = xs.map((x) => pnlAt(legs, x, nowMs));
  // unlimited when the payoff keeps rising / falling past the edges (more calls bought than written, etc.)
  const far = (x: number) => pnlAt(legs, x, expiryMs);
  const edgeUp = far(spot * 3) - far(hi), edgeDown = far(spot * 0.01) - far(lo);
  const top = Math.max(...atExpiry), bottom = Math.min(...atExpiry);
  const maxProfit = edgeUp > 1 || edgeDown > 1 ? null : Math.max(top, far(spot * 3), far(spot * 0.01));
  const maxLoss = edgeUp < -1 || edgeDown < -1 ? null : Math.min(bottom, far(spot * 3), far(spot * 0.01));
  const breakevens: number[] = [];
  for (let i = 1; i < xs.length; i++) {
    const a = atExpiry[i - 1], b = atExpiry[i];
    if ((a < 0 && b >= 0) || (a >= 0 && b < 0)) breakevens.push(xs[i - 1] + ((xs[i] - xs[i - 1]) * -a) / (b - a));
  }
  // chance of a profit at expiry: the underlying lognormal with the legs' average IV
  const ivs = legs.map((l) => l.iv).filter((v): v is number => v != null && v > 0);
  const vol = ivs.length ? ivs.reduce((a, b) => a + b, 0) / ivs.length : DEFAULT_IV;
  const t = yearsToExpiry(expiry, nowMs);
  let pop: number | null = null;
  if (t > 0) {
    const cdf = (x: number) => ncdfPublic((Math.log(x / spot) - (RISK_FREE - vol * vol / 2) * t) / (vol * Math.sqrt(t)));
    pop = 0;
    for (let i = 0; i < xs.length; i++) {
      if (atExpiry[i] <= 0) continue;
      const left = i === 0 ? 0 : cdf((xs[i - 1] + xs[i]) / 2);
      const right = i === xs.length - 1 ? 1 : cdf((xs[i] + xs[i + 1]) / 2);
      pop += right - left;
    }
  }
  const netPremium = legs.reduce((s, l) => s - l.avg * l.qty, 0); // + credit, - debit
  return { xs, atExpiry, today, expiryMs, maxProfit, maxLoss, breakevens, pop, netPremium };
}

export const ncdfPublic = ncdf;
