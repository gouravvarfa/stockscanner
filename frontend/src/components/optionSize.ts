/**
 * Lots for an F&O trade (2026-12-10, owner: "1 crore hai, 1 percent risk lenge toh kitne lots lene padenge", with a
 * special hedging option). Lots = risk budget / the most one lot can lose; never more than the capital can pay for.
 *
 *  - buy:       an option bought; it can lose (premium - stop) per unit, or the whole premium without a stop.
 *  - spread:    a hedged sell - sell one option, buy a further one as the hedge. Max loss per unit =
 *               strike gap - net credit; max profit = net credit.
 *  - futHedge:  a future with a protective option (long future + put, short future + call). Max loss per unit =
 *               the distance to the hedge strike + the hedge premium.
 *  - condor:    non-directional (2026-12-10, owner: "non direction bana rahe hai toh kaise hoga") - sell a CE above and
 *               a PE below, buy a further CE and PE as the hedges (Iron Condor; the same sold strike = Iron Fly). The
 *               market can end beyond only ONE side, so max loss per unit = the wider wing - the total net credit.
 */
export type OptionMode = "buy" | "spread" | "futHedge" | "condor";
export type OptSide = "CE" | "PE";
export type FutSide = "BUY" | "SELL";

export interface OptionInput {
  mode: OptionMode;
  capital: number;
  riskPct: number;
  lotSize: number;
  // buy
  premium?: number;
  stop?: number | null;      // premium stop-loss; null = the whole premium is at risk
  target?: number | null;
  // spread
  side?: OptSide;
  sellStrike?: number;
  sellPremium?: number;
  hedgeStrike?: number;
  hedgePremium?: number;
  // futHedge
  futSide?: FutSide;
  futPrice?: number;
  // condor: the call side uses sellStrike/sellPremium/hedgeStrike/hedgePremium, the put side these
  putSellStrike?: number;
  putSellPremium?: number;
  putHedgeStrike?: number;
  putHedgePremium?: number;
}

export interface OptionResult {
  ok: true;
  riskBudget: number;
  lossPerUnit: number;
  lossPerLot: number;
  lots: number;
  qty: number;              // lots x lot size
  maxLoss: number;          // lots x lossPerLot
  maxProfit: number | null; // null = open-ended (a bought option, a hedged future)
  capitalNeeded: number;    // premium paid, or the approximate margin of a hedged position
  capitalIsMargin: boolean;
  capitalPct: number;
  cappedByCapital: boolean;
  breakeven: number | null;
  breakevenLow?: number | null; // condor: the lower breakeven (breakeven = the upper one)
  netCredit: number | null; // spread only
  lossPct: number | null;   // buy: stop distance in % of the premium
}

export type OptionOutcome = OptionResult | { ok: false; reason: string };

const pos = (v: number | undefined | null): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const floor = (v: number) => Math.max(0, Math.floor(v + 1e-9));

export function sizeOption(i: OptionInput): OptionOutcome {
  if (!pos(i.capital)) return { ok: false, reason: "Enter your capital." };
  if (!pos(i.riskPct)) return { ok: false, reason: "Enter the risk % per trade." };
  if (!pos(i.lotSize)) return { ok: false, reason: "Enter the lot size." };
  const riskBudget = (i.capital * i.riskPct) / 100;
  const L = Math.round(i.lotSize);

  if (i.mode === "buy") {
    if (!pos(i.premium)) return { ok: false, reason: "Enter the option premium." };
    const stop = pos(i.stop) ? i.stop : null;
    if (stop != null && stop >= i.premium) return { ok: false, reason: "The stop-loss must be below the premium." };
    const lossPerUnit = i.premium - (stop ?? 0);
    const lossPerLot = lossPerUnit * L;
    const byRisk = floor(riskBudget / lossPerLot);
    const byCapital = floor(i.capital / (i.premium * L));
    const lots = Math.min(byRisk, byCapital);
    const target = pos(i.target) && i.target > i.premium ? i.target : null;
    const cost = lots * L * i.premium;
    return {
      ok: true, riskBudget, lossPerUnit, lossPerLot, lots, qty: lots * L, maxLoss: lots * lossPerLot,
      maxProfit: target != null ? lots * L * (target - i.premium) : null,
      capitalNeeded: cost, capitalIsMargin: false, capitalPct: (cost / i.capital) * 100, cappedByCapital: byCapital < byRisk,
      breakeven: null, netCredit: null, lossPct: (lossPerUnit / i.premium) * 100,
    };
  }

  if (i.mode === "spread") {
    const side = i.side ?? "CE";
    if (!pos(i.sellStrike) || !pos(i.sellPremium)) return { ok: false, reason: "Enter the sell strike and its premium." };
    if (!pos(i.hedgeStrike) || i.hedgePremium == null || !Number.isFinite(i.hedgePremium) || i.hedgePremium < 0)
      return { ok: false, reason: "Enter the hedge (buy) strike and its premium." };
    const further = side === "CE" ? i.hedgeStrike > i.sellStrike : i.hedgeStrike < i.sellStrike;
    if (!further)
      return { ok: false, reason: side === "CE" ? "The hedge CE strike must be above the sold strike." : "The hedge PE strike must be below the sold strike." };
    const credit = i.sellPremium - i.hedgePremium;
    if (credit <= 0) return { ok: false, reason: "The hedge costs more than the sold option: there is no credit." };
    const width = Math.abs(i.hedgeStrike - i.sellStrike);
    if (credit >= width) return { ok: false, reason: "The credit cannot be more than the strike gap - check the premiums." };
    const lossPerUnit = width - credit;
    const lossPerLot = lossPerUnit * L;
    // a hedged sell's margin is close to its max loss (an estimate; the broker's SPAN figure decides)
    const byRisk = floor(riskBudget / lossPerLot);
    const byCapital = floor(i.capital / lossPerLot);
    const lots = Math.min(byRisk, byCapital);
    const margin = lots * lossPerLot;
    return {
      ok: true, riskBudget, lossPerUnit, lossPerLot, lots, qty: lots * L, maxLoss: lots * lossPerLot,
      maxProfit: lots * L * credit, capitalNeeded: margin, capitalIsMargin: true, capitalPct: (margin / i.capital) * 100,
      cappedByCapital: byCapital < byRisk, breakeven: side === "CE" ? i.sellStrike + credit : i.sellStrike - credit,
      netCredit: credit, lossPct: null,
    };
  }

  if (i.mode === "condor") {
    const okNum = (v: number | undefined) => typeof v === "number" && Number.isFinite(v) && v >= 0;
    if (!pos(i.sellStrike) || !pos(i.sellPremium) || !pos(i.hedgeStrike) || !okNum(i.hedgePremium))
      return { ok: false, reason: "Enter the call side: sold CE, hedge CE and their premiums." };
    if (!pos(i.putSellStrike) || !pos(i.putSellPremium) || !pos(i.putHedgeStrike) || !okNum(i.putHedgePremium))
      return { ok: false, reason: "Enter the put side: sold PE, hedge PE and their premiums." };
    if (i.hedgeStrike <= i.sellStrike) return { ok: false, reason: "The hedge CE strike must be above the sold CE." };
    if (i.putHedgeStrike >= i.putSellStrike) return { ok: false, reason: "The hedge PE strike must be below the sold PE." };
    if (i.putSellStrike > i.sellStrike) return { ok: false, reason: "The sold PE strike should be at or below the sold CE strike." };
    const credit = i.sellPremium + i.putSellPremium - i.hedgePremium! - i.putHedgePremium!;
    if (credit <= 0) return { ok: false, reason: "The hedges cost more than the sold options: there is no credit." };
    const wing = Math.max(i.hedgeStrike - i.sellStrike, i.putSellStrike - i.putHedgeStrike);
    const lossPerUnit = wing - credit;
    if (!(lossPerUnit > 0)) return { ok: false, reason: "The credit cannot be more than the wider wing - check the premiums." };
    const lossPerLot = lossPerUnit * L;
    const byRisk = floor(riskBudget / lossPerLot);
    const byCapital = floor(i.capital / lossPerLot);
    const lots = Math.min(byRisk, byCapital);
    const margin = lots * lossPerLot;
    return {
      ok: true, riskBudget, lossPerUnit, lossPerLot, lots, qty: lots * L, maxLoss: lots * lossPerLot,
      maxProfit: lots * L * credit, capitalNeeded: margin, capitalIsMargin: true, capitalPct: (margin / i.capital) * 100,
      cappedByCapital: byCapital < byRisk, breakeven: i.sellStrike + credit, breakevenLow: i.putSellStrike - credit,
      netCredit: credit, lossPct: null,
    };
  }

  // futHedge
  const fs = i.futSide ?? "BUY";
  if (!pos(i.futPrice)) return { ok: false, reason: "Enter the future price." };
  if (!pos(i.hedgeStrike) || i.hedgePremium == null || !Number.isFinite(i.hedgePremium) || i.hedgePremium < 0)
    return { ok: false, reason: `Enter the hedge ${fs === "BUY" ? "PE" : "CE"} strike and its premium.` };
  const gap = fs === "BUY" ? i.futPrice - i.hedgeStrike : i.hedgeStrike - i.futPrice;
  if (gap < 0)
    return { ok: false, reason: fs === "BUY" ? "The hedge PE strike should be at or below the future price." : "The hedge CE strike should be at or above the future price." };
  const lossPerUnit = gap + i.hedgePremium;
  if (!(lossPerUnit > 0)) return { ok: false, reason: "Enter the hedge premium." };
  const lossPerLot = lossPerUnit * L;
  // margin of a hedged future: roughly the max loss plus the premium paid (an estimate; the broker decides)
  const perLotCapital = lossPerLot + i.hedgePremium * L;
  const byRisk = floor(riskBudget / lossPerLot);
  const byCapital = floor(i.capital / perLotCapital);
  const lots = Math.min(byRisk, byCapital);
  const capitalNeeded = lots * perLotCapital;
  return {
    ok: true, riskBudget, lossPerUnit, lossPerLot, lots, qty: lots * L, maxLoss: lots * lossPerLot, maxProfit: null,
    capitalNeeded, capitalIsMargin: true, capitalPct: (capitalNeeded / i.capital) * 100, cappedByCapital: byCapital < byRisk,
    breakeven: fs === "BUY" ? i.futPrice + i.hedgePremium : i.futPrice - i.hedgePremium, netCredit: null, lossPct: null,
  };
}

/** Plain warnings under the result; empty when the trade is sized sensibly. */
export function optionWarnings(r: OptionResult, i: OptionInput): string[] {
  const w: string[] = [];
  if (r.lots === 0) w.push("One lot already risks more than your budget: raise the risk %, tighten the stop or pick a nearer hedge.");
  if (i.riskPct > 2) w.push(`${i.riskPct}% risk on one trade is aggressive: most traders keep it at 1-2%.`);
  if (i.mode === "buy" && r.lossPct != null && r.lossPct >= 99) w.push("No stop-loss: the whole premium is counted as the risk, so the lots are fewer.");
  if (r.cappedByCapital) w.push("Your capital limits the lots, so the real risk is below your budget.");
  else if (r.capitalPct > 60) w.push(`This one trade uses about ${r.capitalPct.toFixed(0)}% of your capital.`);
  if (r.capitalIsMargin) w.push("Margin is an estimate - check the exact margin with your broker before placing the order.");
  return w;
}
