import { describe, expect, it } from "vitest";
import { sizeOption } from "./optionSize";

const base = { capital: 1_00_00_000, riskPct: 1, lotSize: 75 };

describe("sizeOption", () => {
  it("option buy with a stop: lots = budget / ((premium - stop) x lot)", () => {
    const r = sizeOption({ ...base, mode: "buy", premium: 200, stop: 150 });
    if (!r.ok) throw new Error(r.reason);
    // budget 1,00,000; loss per lot 50 x 75 = 3,750 -> 26 lots
    expect(r.riskBudget).toBe(100000);
    expect(r.lossPerLot).toBe(3750);
    expect(r.lots).toBe(26);
    expect(r.qty).toBe(1950);
    expect(r.maxLoss).toBe(97500);
  });
  it("option buy without a stop risks the whole premium", () => {
    const r = sizeOption({ ...base, mode: "buy", premium: 200, stop: null });
    if (!r.ok) throw new Error(r.reason);
    expect(r.lots).toBe(6); // 1,00,000 / (200 x 75)
  });
  it("hedged sell (CE spread): max loss = strike gap - credit", () => {
    const r = sizeOption({ ...base, mode: "spread", side: "CE", sellStrike: 24000, sellPremium: 120, hedgeStrike: 24200, hedgePremium: 40 });
    if (!r.ok) throw new Error(r.reason);
    // credit 80, gap 200 -> loss 120 x 75 = 9,000 per lot -> 11 lots
    expect(r.netCredit).toBe(80);
    expect(r.lossPerLot).toBe(9000);
    expect(r.lots).toBe(11);
    expect(r.maxProfit).toBe(11 * 75 * 80);
    expect(r.breakeven).toBe(24080);
  });
  it("PE spread needs the hedge strike below the sold one", () => {
    const r = sizeOption({ ...base, mode: "spread", side: "PE", sellStrike: 24000, sellPremium: 120, hedgeStrike: 24200, hedgePremium: 40 });
    expect(r.ok).toBe(false);
  });
  it("future + protective put: loss = future - put strike + put premium", () => {
    const r = sizeOption({ ...base, mode: "futHedge", futSide: "BUY", futPrice: 24050, hedgeStrike: 24000, hedgePremium: 100 });
    if (!r.ok) throw new Error(r.reason);
    // 50 + 100 = 150 x 75 = 11,250 per lot -> 8 lots
    expect(r.lossPerLot).toBe(11250);
    expect(r.lots).toBe(8);
    expect(r.breakeven).toBe(24150);
  });
  it("small capital caps the lots", () => {
    // budget 1,000; loss per lot 5 x 75 = 375 -> risk allows 2 lots, but one lot costs 400 x 75 = 30,000 -> 1 lot
    const r = sizeOption({ capital: 50000, riskPct: 2, lotSize: 75, mode: "buy", premium: 400, stop: 395 });
    if (!r.ok) throw new Error(r.reason);
    expect(r.lots).toBe(1);
    expect(r.cappedByCapital).toBe(true);
  });
  it("non-directional iron condor: max loss = wider wing - total credit", () => {
    const r = sizeOption({ ...base, mode: "condor", sellStrike: 26200, sellPremium: 60, hedgeStrike: 26400, hedgePremium: 20,
      putSellStrike: 25800, putSellPremium: 70, putHedgeStrike: 25600, putHedgePremium: 25 });
    if (!r.ok) throw new Error(r.reason);
    // credit 60 + 70 - 20 - 25 = 85; wing 200 -> loss 115 x 75 = 8,625 per lot -> 11 lots
    expect(r.netCredit).toBe(85);
    expect(r.lossPerLot).toBe(8625);
    expect(r.lots).toBe(11);
    expect(r.breakeven).toBe(26285);
    expect(r.breakevenLow).toBe(25715);
  });
  it("iron fly: the same sold strike on both sides works", () => {
    const r = sizeOption({ ...base, mode: "condor", sellStrike: 26000, sellPremium: 150, hedgeStrike: 26300, hedgePremium: 40,
      putSellStrike: 26000, putSellPremium: 140, putHedgeStrike: 25700, putHedgePremium: 35 });
    if (!r.ok) throw new Error(r.reason);
    expect(r.netCredit).toBe(215);
    expect(r.lossPerUnit).toBe(85);
  });
});
