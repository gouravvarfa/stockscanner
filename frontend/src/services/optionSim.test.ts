import { describe, expect, it } from "vitest";
import { CHARGE_PER_ORDER, fill, newAccount, onPrices, orderNeeds, settleExpired, summary, type Contract } from "./optionSim";

const ce: Contract = { symbol: "NIFTY22DEC2626000CE", name: "NIFTY", expiry: "2026-12-22", strike: 26000, kind: "CE", lot: 65, index: true };
const t = "2026-12-21T10:00:00";

describe("paper trading", () => {
  it("averages adds, realises on reduction, closes and flips", () => {
    let a = newAccount(1_000_000);
    a = fill(a, ce, "BUY", 65, 100, t);
    a = fill(a, ce, "BUY", 65, 120, t);
    expect(a.positions[ce.symbol].qty).toBe(130);
    expect(a.positions[ce.symbol].avg).toBe(110);
    a = fill(a, ce, "SELL", 65, 130, t);
    expect(a.realised).toBe(20 * 65);
    expect(a.positions[ce.symbol].qty).toBe(65);
    a = fill(a, ce, "SELL", 130, 90, t); // closes 65 at a loss of 20, opens a 65 short at 90
    expect(a.realised).toBe(20 * 65 - 20 * 65);
    expect(a.positions[ce.symbol]).toMatchObject({ qty: -65, avg: 90 });
    expect(a.charges).toBe(4 * CHARGE_PER_ORDER);
    expect(a.trades).toHaveLength(4);
  });

  it("stop loss and target exit on the live price", () => {
    let a = fill(newAccount(), ce, "BUY", 65, 100, t, "Order", { sl: 80, target: 150 });
    let r = onPrices(a, { [ce.symbol]: 95 }, t);
    expect(r.exits).toHaveLength(0);
    expect(r.acc.positions[ce.symbol].ltp).toBe(95);
    r = onPrices(r.acc, { [ce.symbol]: 79.5 }, t);
    expect(r.exits[0]).toMatchObject({ side: "SELL", reason: "Stop loss", price: 79.5 });
    expect(r.acc.positions[ce.symbol]).toBeUndefined();
    a = fill(newAccount(), ce, "SELL", 65, 100, t, "Order", { sl: 130, target: 60 });
    r = onPrices(a, { [ce.symbol]: 59 }, t);
    expect(r.exits[0]).toMatchObject({ side: "BUY", reason: "Target" });
    expect(r.acc.realised).toBe(41 * 65);
  });

  it("funds: premium for a buy, approximate margin for a sell", () => {
    const a = newAccount(1_000_000);
    expect(orderNeeds(a, ce, "BUY", 65, 100, 26000)).toBe(6500 + CHARGE_PER_ORDER);
    expect(orderNeeds(a, ce, "SELL", 65, 100, 26000)).toBeCloseTo(26000 * 65 * 0.12 - 6500 + CHARGE_PER_ORDER, 6);
    const b = fill(a, ce, "BUY", 65, 100, t);
    expect(orderNeeds(b, ce, "SELL", 65, 120, 26000)).toBe(CHARGE_PER_ORDER); // only closes
    const s = summary(onPrices(b, { [ce.symbol]: 110 }, t).acc, { NIFTY: 26000 });
    expect(s.unrealised).toBe(650);
    expect(s.used).toBe(6500);
    expect(s.available).toBe(1_000_000 - CHARGE_PER_ORDER - 6500);
    expect(s.total).toBe(650 - CHARGE_PER_ORDER);
  });

  it("expired contracts close at their last price", () => {
    const a = onPrices(fill(newAccount(), ce, "BUY", 65, 100, t), { [ce.symbol]: 140 }, t).acc;
    const b = settleExpired(a, "2026-12-23", t);
    expect(b.positions[ce.symbol]).toBeUndefined();
    expect(b.trades[0].reason).toBe("Expired");
    expect(b.realised).toBe(40 * 65);
  });
});
