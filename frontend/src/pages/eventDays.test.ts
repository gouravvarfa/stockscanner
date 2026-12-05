import { describe, expect, it } from "vitest";
import { buildTimeline, expectedResults } from "./EventDays";

const rows = [
  { date: "2026-10-17", purpose: "Financial Results", stock: 1, nifty: 0, next5: 0 },
  { date: "2026-07-18", purpose: "Financial Results", stock: 1, nifty: 0, next5: 0 },
  { date: "2026-01-17", purpose: "Financial Results", stock: 1, nifty: 0, next5: 0 },
  { date: "2025-01-22", purpose: "Financial Results", stock: 1, nifty: 0, next5: 0 },
  { date: "2024-01-16", purpose: "Financial Results", stock: 1, nifty: 0, next5: 0 },
];

describe("event days", () => {
  it("expects the next results in the usual month and day", () => {
    expect(expectedResults(rows, "2026-12-05")).toBe("2027-01-17");
  });

  it("shows only coming dates, soonest first, and an announced date replaces the expected one", () => {
    const data = {
      heavy: [
        { symbol: "HDFCBANK", company: "HDFC Bank", next: null, rows },
        { symbol: "TCS", company: "TCS", next: null, rows },
      ],
      companies: [
        { date: "2026-12-01", symbol: "OLD", company: "Old Co", purpose: "Financial Results", desc: "", heavy: false },
        { date: "2027-01-10", symbol: "TCS", company: "TCS", purpose: "Financial Results", desc: "", heavy: true },
      ],
      companies_as_of: "2026-12-05",
      upcoming: [
        { date: "2026-12-04", name: "RBI policy decision", note: "past" },
        { date: "2027-02-01", name: "Union Budget 2027-28", note: "Expected date" },
      ],
      past: [],
    };
    const t = buildTimeline(data, "2026-12-05");
    expect(t.map((i) => [i.date, i.title, i.status])).toEqual([
      ["2027-01-10", "TCS", "announced"],
      ["2027-01-17", "HDFC Bank", "expected"],
      ["2027-02-01", "Union Budget 2027-28", "expected"],
    ]);
  });
});
