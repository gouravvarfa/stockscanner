import { describe, expect, it } from "vitest";
import { marketPhase } from "./useMarketOpen";

// an IST wall-clock time as a Date (IST = UTC + 5:30)
const ist = (s: string) => new Date(`${s}+05:30`);
const MIN = 60_000;

describe("marketPhase", () => {
  it("before 9:15 on a trading day: shut, opening a few seconds after 9:15", () => {
    const p = marketPhase(ist("2026-12-29T09:00:00"));
    expect(p.open).toBe(false);
    expect(p.changeInMs).toBe(15 * MIN + 5_000);
  });

  it("in the session: open until just after 15:30", () => {
    const p = marketPhase(ist("2026-12-29T15:00:00"));
    expect(p.open).toBe(true);
    expect(p.changeInMs).toBe(30 * MIN + 5_000);
  });

  it("after the close: the next weekday's open", () => {
    const p = marketPhase(ist("2026-12-29T20:00:00"));
    expect(p.open).toBe(false);
    expect(p.changeInMs).toBe((13 * 60 + 15) * MIN + 5_000);
  });

  it("skips the weekend and NSE holidays", () => {
    // Thursday 24 Dec 2026 evening: Friday 25 Dec is Christmas, then the weekend - next open Monday 28 Dec
    const p = marketPhase(ist("2026-12-24T16:00:00"));
    expect(p.open).toBe(false);
    expect(p.changeInMs).toBe(ist("2026-12-28T09:15:05").getTime() - ist("2026-12-24T16:00:00").getTime());
    expect(marketPhase(ist("2026-12-25T11:00:00")).open).toBe(false);
    expect(marketPhase(ist("2026-12-26T11:00:00")).open).toBe(false);
  });
});
