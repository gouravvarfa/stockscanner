import { describe, expect, it } from "vitest";
import { upcomingHoliday } from "../data/nseHolidays";
import { marketNotices } from "./HolidayBanner";

describe("market notices", () => {
  it("a holiday shows from 3 days before until the day", () => {
    expect(upcomingHoliday(new Date("2026-11-21T04:00:00Z"))).toEqual({ date: "2026-11-24", name: "Guru Nanak Jayanti", inDays: 3 });
    expect(marketNotices(null, new Date("2026-11-21T04:00:00Z")).map((n) => [n.kind, n.inDays])).toEqual([["holiday", 3]]);
    expect(marketNotices(null, new Date("2026-11-20T04:00:00Z"))).toEqual([]);
    expect(marketNotices(null, new Date("2026-11-25T04:00:00Z"))).toEqual([]);
  });
  it("heavyweight company and market events within 3 days, once each", () => {
    const ev = {
      heavy: [{ symbol: "INFY", company: "Infosys Ltd.", next: { date: "2027-01-13", purpose: "Financial Results" } }],
      companies: [
        { date: "2027-01-13", symbol: "INFY", company: "Infosys Ltd.", purpose: "Financial Results", heavy: true },
        { date: "2027-01-12", symbol: "SMALL", company: "Small Co", purpose: "Dividend", heavy: false },
      ],
      upcoming: [{ date: "2027-02-01", name: "Union Budget 2027-28" }],
    };
    const n = marketNotices(ev, new Date("2027-01-11T04:00:00Z"));
    expect(n).toHaveLength(1);
    expect(n[0].title).toBe("Infosys (INFY) — Financial Results");
    expect(marketNotices(ev, new Date("2027-01-30T04:00:00Z")).map((x) => x.title)).toEqual(["Union Budget 2027-28"]);
  });
});
