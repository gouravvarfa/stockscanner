/**
 * Position size for a buy (2026-12-06, user: capital + risk % -> quantity, then what to do).
 * Quantity = (capital x risk %) / (entry - stop), never more than the capital can buy.
 * 2026-12-10 (owner: "stop loss nhi lagaye toh optional karo"): the stop-loss is optional. Without one the whole price
 * is counted as the risk per share (the worst case), so the quantity is risk budget / entry.
 */
export interface SizeInput { capital: number; riskPct: number; entry: number; stop?: number | null; target?: number | null }

export interface SizeResult {
  ok: true;
  riskBudget: number;   // what the user is ready to lose: capital x risk %
  perShare: number;     // entry - stop
  stopPct: number;      // stop distance in % of entry
  qty: number;
  cappedByCapital: boolean;
  cost: number;         // qty x entry
  costPct: number;      // cost in % of capital
  loss: number;         // real loss if the stop hits: qty x perShare
  oneR: number;         // price where the gain equals the risk: move the stop to entry there
  twoR: number;         // a target at twice the risk
  profit: number | null;
  rr: number | null;    // reward : risk
  noStop: boolean;      // no stop-loss given: the whole price is the risk
}

export type SizeOutcome = SizeResult | { ok: false; reason: string };

export function sizePosition({ capital, riskPct, entry, stop, target }: SizeInput): SizeOutcome {
  if (!(capital > 0)) return { ok: false, reason: "Enter your capital." };
  if (!(riskPct > 0)) return { ok: false, reason: "Enter the risk % per trade." };
  if (!(entry > 0)) return { ok: false, reason: "Enter the entry price." };
  const noStop = !(typeof stop === "number" && stop > 0);
  if (!noStop && stop! >= entry) return { ok: false, reason: "Stop-loss must be below the entry price." };
  const riskBudget = (capital * riskPct) / 100;
  const perShare = noStop ? entry : entry - stop!;
  const byRisk = Math.floor(riskBudget / perShare + 1e-9);
  const byCapital = Math.floor(capital / entry + 1e-9);
  const qty = Math.max(0, Math.min(byRisk, byCapital));
  const cost = qty * entry;
  const hasTarget = target != null && target > entry;
  return {
    ok: true,
    riskBudget,
    perShare,
    stopPct: (perShare / entry) * 100,
    qty,
    cappedByCapital: byCapital < byRisk,
    cost,
    costPct: (cost / capital) * 100,
    loss: qty * perShare,
    oneR: entry + perShare,
    twoR: entry + 2 * perShare,
    profit: hasTarget ? qty * (target! - entry) : null,
    rr: hasTarget ? (target! - entry) / perShare : null,
    noStop,
  };
}

/** Plain warnings shown under the steps; empty when the trade is sized sensibly. */
export function sizeWarnings(r: SizeResult, riskPct: number): string[] {
  const w: string[] = [];
  if (r.qty === 0) w.push("The risk budget is smaller than the risk of one share: widen the risk %, or pick a closer stop.");
  if (riskPct > 2) w.push(`${riskPct}% risk on one trade is aggressive: most traders keep it at 1-2%.`);
  if (r.rr != null && r.rr < 2) w.push(`The target gives only ${r.rr.toFixed(1)}x the risk: aim for at least 2x, or skip the trade.`);
  if (r.noStop) w.push("No stop-loss: the whole price is counted as the risk, so the quantity is small. A stop-loss (a recent swing low) lets you buy more for the same risk.");
  else if (r.stopPct > 10) w.push(`The stop is ${r.stopPct.toFixed(1)}% away, so the quantity is small: a closer stop (a recent swing low) gives a better trade.`);
  if (r.cappedByCapital) w.push("Your capital limits the quantity, so the real risk is below your risk budget.");
  else if (r.costPct > 30) w.push(`This one stock takes ${r.costPct.toFixed(0)}% of your capital: keep a single stock under 25-30%.`);
  return w;
}
