import { describe, expect, it } from "vitest";
import { expectedDay } from "./Scanner";

describe("One Red scanner: expected update day", () => {
  it("before 9 pm IST expects the previous weekday; after it, today", () => {
    expect(expectedDay(new Date("2026-12-18T10:00:00Z"))).toBe("2026-12-17"); // Fri 3:30 pm IST
    expect(expectedDay(new Date("2026-12-18T16:00:00Z"))).toBe("2026-12-18"); // Fri 9:30 pm IST
  });
  it("skips the weekend", () => {
    expect(expectedDay(new Date("2026-12-19T14:00:00Z"))).toBe("2026-12-18"); // Saturday
    expect(expectedDay(new Date("2026-12-21T05:00:00Z"))).toBe("2026-12-18"); // Monday morning
  });
  it("skips NSE holidays", () => {
    expect(expectedDay(new Date("2026-12-26T06:00:00Z"))).toBe("2026-12-24"); // Sat after Christmas (Fri holiday)
    expect(expectedDay(new Date("2026-12-25T16:00:00Z"))).toBe("2026-12-24"); // Christmas evening
  });
});

import { bestScore } from "./Scanner";
describe("One Red scanner: best pick", () => {
  const base = { symbol: "X", close: 100, change_pct: 0, rsi: 60, above_sma20: true, rise_20d_pct: 0, turnover_cr: 50, greens: 3,
    rally_from: "2026-12-15", a_group: false, strong_sector: false, sector: null, status: "new" as const, red_date: "2026-12-18",
    sessions_ago: 0, red: [1, 2, 0, 1] as [number, number, number, number], entry: 100, stop: 98, rsi_at_red: 60, triggered_on: null };
  it("a strong-sector A Group stock with a fresh red beats a bigger rally elsewhere; wide stops are left out", () => {
    const glen = bestScore({ ...base, rally_pct: 12.2, risk_pct: 1.6, strong_sector: true, a_group: true, fno: true });
    const other = bestScore({ ...base, rally_pct: 20, risk_pct: 3 });
    expect(glen).toBeGreaterThan(other);
    expect(bestScore({ ...base, rally_pct: 20, risk_pct: 3, status: "waiting" })).toBe(-Infinity);
    expect(bestScore({ ...base, rally_pct: 40, risk_pct: 9 })).toBe(-Infinity);
    expect(bestScore({ ...base, rally_pct: 40, risk_pct: 2, status: "triggered" })).toBe(-Infinity); // already broke out
  });
});
