import { describe, expect, it } from "vitest";
import { sizePosition, sizeWarnings } from "./positionSize";

describe("position size", () => {
  it("sizes by risk: 5 lakh, 1% risk, entry 1250, stop 1200 -> 100 shares", () => {
    const r = sizePosition({ capital: 500000, riskPct: 1, entry: 1250, stop: 1200, target: 1400 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.riskBudget).toBe(5000);
    expect(r.qty).toBe(100);
    expect(r.cost).toBe(125000);
    expect(r.loss).toBe(5000);
    expect(r.oneR).toBe(1300);
    expect(r.profit).toBe(15000);
    expect(r.rr).toBe(3);
    expect(r.cappedByCapital).toBe(false);
    expect(sizeWarnings(r, 1)).toEqual([]);
  });

  it("never buys more than the capital allows", () => {
    const r = sizePosition({ capital: 100000, riskPct: 2, entry: 500, stop: 498 });
    if (!r.ok) throw new Error(r.reason);
    expect(r.qty).toBe(200);
    expect(r.cappedByCapital).toBe(true);
    expect(r.loss).toBe(400);
  });

  it("refuses a stop above the entry", () => {
    expect(sizePosition({ capital: 100000, riskPct: 1, entry: 500, stop: 510 })).toEqual({ ok: false, reason: "Stop-loss must be below the entry price." });
  });

  it("warns about a small reward and a big position", () => {
    const r = sizePosition({ capital: 100000, riskPct: 1, entry: 1000, stop: 990, target: 1010 });
    if (!r.ok) throw new Error(r.reason);
    expect(r.qty).toBe(100);
    const w = sizeWarnings(r, 1);
    expect(w.some((s) => s.includes("1.0x the risk"))).toBe(true);
    expect(w.some((s) => s.includes("100% of your capital"))).toBe(true);
  });
  it("without a stop-loss the whole price is the risk", () => {
    const r = sizePosition({ capital: 1_00_00_000, riskPct: 1, entry: 1450, stop: null });
    if (!r.ok) throw new Error(r.reason);
    expect(r.noStop).toBe(true);
    expect(r.qty).toBe(68); // 1,00,000 / 1,450
    expect(r.loss).toBeLessThanOrEqual(100000);
  });
});
