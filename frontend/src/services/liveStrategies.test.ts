import baseJson from "../../public/eod/live_base.json";
import { describe, expect, it } from "vitest";
import { LIVE_STRATEGIES, classify, reading, stepRsi, type BaseStock, type LiveBase } from "./liveStrategies";

describe("stepRsi", () => {
  it("matches the Python step (backend/eod/live_base.step)", () => {
    const s = { ag: 1.234567, al: 0.987654, c: 250.5, rsi: 0 };
    expect(stepRsi(s, 255.25)).toBeCloseTo(61.831355051639214, 10);
    expect(stepRsi(s, 240.0)).toBeCloseTo(40.745951274107284, 10);
    expect(stepRsi({ ag: 1, al: 0, c: 10, rsi: 100 }, 9.5)).toBeCloseTo(96.29629629629629, 10);
  });
});

describe("weekly / monthly period choice", () => {
  const st: BaseStock = {
    d: { ag: 1, al: 1, c: 100, rsi: 50 },
    w: { period_end: "2026-12-18", cur: { ag: 2, al: 1, c: 100, rsi: 66.7 }, prev: { ag: 1, al: 1, c: 95, rsi: 50 } },
    m: { period_end: "2026-12-31", cur: { ag: 2, al: 1, c: 100, rsi: 66.7 }, prev: { ag: 1, al: 1, c: 90, rsi: 50 } },
    div: false, fno: false, strong: true, leading: false, sector: "X", close: 100,
  };
  it("a new week steps from cur, the running month from prev", () => {
    const r = reading(st, "2026-12-18", "2026-12-21", 101);
    expect(r.live).toBe(true);
    expect(r.w).toBeCloseTo(stepRsi(st.w!.cur!, 101), 12);
    expect(r.m).toBeCloseTo(stepRsi(st.m!.prev!, 101), 12);
  });
  it("no live price: the evening values", () => {
    const r = reading(st, "2026-12-18", "2026-12-21", undefined);
    expect([r.d, r.w, r.m, r.live]).toEqual([50, 66.7, 66.7, false]);
  });
});

describe("the evening file", () => {
  const base = baseJson as unknown as LiveBase;
  it("without live prices the browser's rules give exactly the scanner's lists", () => {
    for (const name of LIVE_STRATEGIES) {
      const got = classify(base, name, {}, "2099-01-01").now.map((r) => r.symbol).sort();
      const want = base.eod[name].map((r) => r.symbol).sort();
      expect(got, name).toEqual(want);
    }
  });
});
