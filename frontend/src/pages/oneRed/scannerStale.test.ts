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
