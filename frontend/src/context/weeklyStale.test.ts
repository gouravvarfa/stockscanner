import { describe, expect, it } from "vitest";
import { autoRunDue, isStale, lastClose } from "./WeeklyReportContext";

// IST = UTC+5:30; 15:30 IST = 10:00 UTC
describe("weekly report staleness", () => {
  it("last close on a weekday evening is today 15:30 IST", () => {
    expect(lastClose(new Date("2026-11-24T14:00:00Z")).toISOString()).toBe("2026-11-24T10:00:00.000Z");
  });
  it("before the close it is the previous trading day, skipping the weekend", () => {
    expect(lastClose(new Date("2026-11-23T05:00:00Z")).toISOString()).toBe("2026-11-20T10:00:00.000Z");
  });
  it("a report made after the last close is fresh outside market hours", () => {
    expect(isStale("2026-11-24T11:00:00Z", new Date("2026-11-24T16:00:00Z"))).toBe(false);
    expect(isStale("2026-11-24T09:00:00Z", new Date("2026-11-24T16:00:00Z"))).toBe(true);
  });
  it("during market hours a report over an hour old is stale", () => {
    expect(isStale("2026-11-25T04:00:00Z", new Date("2026-11-25T04:30:00Z"))).toBe(false);
    expect(isStale("2026-11-25T04:00:00Z", new Date("2026-11-25T05:30:00Z"))).toBe(true);
  });
  it("no report is stale", () => expect(isStale(undefined)).toBe(true));
  // 2026-12-08: one automatic run per close after the market, kept across app restarts
  it("after the close only one automatic run, even when the app is reopened", () => {
    const at1610 = new Date("2026-12-08T10:40:00Z"); // 16:10 IST
    expect(autoRunDue(0, at1610)).toBe(true);
    const ranAt1600 = new Date("2026-12-08T10:30:00Z").getTime();
    expect(autoRunDue(ranAt1600, new Date("2026-12-08T12:30:00Z"))).toBe(false); // 18:00 IST, 2 hours later
    const ranMorning = new Date("2026-12-08T05:00:00Z").getTime(); // 10:30 IST, before today's close
    expect(autoRunDue(ranMorning, at1610)).toBe(true);
  });
  it("in market hours no second automatic run after one since the last close", () => {
    const ran = new Date("2026-12-08T05:00:00Z").getTime(); // 10:30 IST, after the previous close
    expect(autoRunDue(ran, new Date("2026-12-08T05:50:00Z"))).toBe(false);
    expect(autoRunDue(ran, new Date("2026-12-08T09:50:00Z"))).toBe(false);
    expect(autoRunDue(ran, new Date("2026-12-08T10:40:00Z"))).toBe(true); // after today's close
  });
});
