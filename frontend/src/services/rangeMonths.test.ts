import { describe, expect, it } from "vitest";
import { backtest, monthAt, rankBacktest, rankCurrent, type RMFile, type RMStock } from "./rangeMonths";

const stock = (s: string, f: number, p: (number | null)[], c: (number | null)[], extra: Partial<RMStock> = {}): RMStock => ({
  s, n: null, ind: null, st: null, ld: null, fno: false, to: 10, f, p, c, cur: null, ...extra,
});
const file = (stocks: RMStock[]): RMFile => ({
  data_as_of: "2027-01-01", generated_at: "", rules: { min_turnover_cr: 5, min_price: 20, min_days: 10 },
  current: { year: 2027, month: 1 }, strong_sectors: [], leading_sectors: [], stocks,
});

describe("range months", () => {
  it("maps an index to its month", () => {
    expect(monthAt(202411, 0)).toEqual({ year: 2024, month: 11 });
    expect(monthAt(202411, 2)).toEqual({ year: 2025, month: 1 });
  });

  it("backtests one month and a mix of months", () => {
    // Jan 2024 .. Mar 2025
    const a = stock("AAA", 202401, [35, -22, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 31, 12, -40], [5, -3, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10, 2, -8]);
    const jan = backtest(file([a]), { months: [1], fromYear: 2000, toYear: 2030, minYears: 2 })[0];
    expect(jan.years).toBe(2);
    expect(jan.ge30).toBe(2);
    expect(jan.avgChg).toBeCloseTo(7.5);
    const q1 = backtest(file([a]), { months: [1, 2, 3], fromYear: 2000, toYear: 2030, minYears: 1 })[0];
    expect(q1.samples).toBe(6);
    expect(q1.ge30).toBe(3);
    expect(q1.up).toBe(4); // negative values are down months
    expect(q1.perYear.map((y) => y.year)).toEqual([2024, 2025]);
    expect(q1.perYear[1].chg).toBeCloseTo((1.1 * 1.02 * 0.92 - 1) * 100);
    expect(backtest(file([a]), { months: [1], fromYear: 2000, toYear: 2030, minYears: 3 })).toEqual([]);
  });

  it("puts strong / leading sector stocks on top", () => {
    const hi = stock("HI", 202401, [50], [20]);
    const lo = stock("LO", 202401, [5], [1], { st: "Pharma" });
    const rows = backtest(file([hi, lo]), { months: [1], fromYear: 2000, toYear: 2030, minYears: 1 });
    expect(rankBacktest(rows, "gain", false).map((r) => r.stock.s)).toEqual(["HI", "LO"]);
    expect(rankBacktest(rows, "gain", true).map((r) => r.stock.s)).toEqual(["LO", "HI"]);
    const cur = file([
      stock("X", 202401, [], [], { cur: { pct: 12, up: true, chg: 9, days: 3, close: 100 } }),
      stock("Y", 202401, [], [], { cur: { pct: 30, up: false, chg: -4, days: 3, close: 100 } }),
    ]);
    expect(rankCurrent(cur, "gain", true).map((s) => s.s)).toEqual(["X", "Y"]);
    expect(rankCurrent(cur, "move", true).map((s) => s.s)).toEqual(["Y", "X"]);
  });
});
