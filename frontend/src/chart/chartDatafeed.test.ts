import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/api", () => ({
  api: { getChartCandles: vi.fn() },
}));

import { api } from "../services/api";
import { clearChartCache, fetchCandles, fetchTodayFill, istToday, periodStart, samePeriod, withDay } from "./chartDatafeed";

const getChartCandles = api.getChartCandles as unknown as ReturnType<typeof vi.fn>;

function bar(close: number) {
  return { time: 1, open: close, high: close, low: close, close, volume: 1 };
}

beforeEach(() => {
  vi.useFakeTimers();
  clearChartCache();
  getChartCandles.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("chartDatafeed caching", () => {
  it("serves a repeat request within the TTL from cache, not the network", async () => {
    getChartCandles.mockResolvedValueOnce({ candles: [bar(100)] });
    await fetchCandles("ACC", "1D");
    await fetchCandles("ACC", "1D");
    expect(getChartCandles).toHaveBeenCalledTimes(1);
  });

  it("re-fetches once the TTL expires (regression: ACC's 1D chart froze on the first fetch of the session, hiding every later trading day)", async () => {
    getChartCandles.mockResolvedValueOnce({ candles: [bar(100)] }).mockResolvedValueOnce({ candles: [bar(101)] });
    const first = await fetchCandles("ACC", "1D");
    vi.advanceTimersByTime(31_000);
    const second = await fetchCandles("ACC", "1D");
    expect(getChartCandles).toHaveBeenCalledTimes(2);
    expect(first[0].close).toBe(100);
    expect(second[0].close).toBe(101);
  });

  it("keeps the long-history (Cup) variant in a separate cache key from the normal one", async () => {
    getChartCandles.mockResolvedValueOnce({ candles: [bar(1)] }).mockResolvedValueOnce({ candles: [bar(2)] });
    await fetchCandles("ACC", "1D", undefined, false);
    await fetchCandles("ACC", "1D", undefined, true);
    expect(getChartCandles).toHaveBeenCalledTimes(2);
  });

  it("clearChartCache forces the next fetch for that symbol to hit the network", async () => {
    getChartCandles.mockResolvedValue({ candles: [bar(1)] });
    await fetchCandles("ACC", "1D");
    clearChartCache("ACC");
    await fetchCandles("ACC", "1D");
    expect(getChartCandles).toHaveBeenCalledTimes(2);
  });
});

describe("today's candle on top of the end-of-day file", () => {
  const DAY = 86_400;
  const mon = Date.UTC(2026, 11, 7) / 1000; // Mon 7 Dec 2026
  const d = (t: number, o: number, h: number, l: number, c: number) => ({ time: t, open: o, high: h, low: l, close: c, volume: 10 });

  it("istToday: the IST date, open from 09:15 on weekdays only", () => {
    expect(istToday(new Date("2026-12-08T03:44:00Z"))).toEqual({ time: mon + DAY, open: false }); // 09:14 IST
    expect(istToday(new Date("2026-12-08T03:45:00Z"))).toEqual({ time: mon + DAY, open: true });
    expect(istToday(new Date("2026-12-07T20:00:00Z")).time).toBe(mon + DAY); // 01:30 IST next day
    expect(istToday(new Date("2026-12-12T06:00:00Z")).open).toBe(false); // Saturday
  });

  it("1D: today's real candle is appended (its own open/high/low, not the live feed's slice)", () => {
    const bars = [d(mon, 70, 73, 69, 72.6)];
    const out = withDay(bars, "1D", d(mon + DAY, 72.8, 74, 72.1, 73.5));
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({ time: mon + DAY, open: 72.8, high: 74, low: 72.1, close: 73.5 });
  });

  it("1W: today extends this week's bar; a Monday starts a new week", () => {
    const week = [d(mon, 70, 73, 69, 72.6)];
    const out = withDay(week, "1W", d(mon + DAY, 72.8, 75, 68, 74));
    expect(out).toEqual([{ time: mon, open: 70, high: 75, low: 68, close: 74, volume: 20 }]);
    const prevWeek = [d(mon - 7 * DAY, 60, 66, 59, 65)];
    expect(withDay(prevWeek, "1W", d(mon, 65, 67, 64, 66))[1]).toMatchObject({ time: mon, open: 65, close: 66 });
  });

  it("1M: today extends this month's bar (1st of the month)", () => {
    const dec1 = Date.UTC(2026, 11, 1) / 1000;
    const out = withDay([d(dec1, 74.5, 74.5, 71.4, 72.6)], "1M", d(mon + DAY, 72.8, 76, 72, 75));
    expect(out).toEqual([{ time: dec1, open: 74.5, high: 76, low: 71.4, close: 75, volume: 20 }]);
  });

  it("fetchTodayFill: in market hours the end-of-day chart gets today's candle from the API", async () => {
    const file = { daily: [[mon, 70, 73, 69, 72.6, 10]], monthly: [[Date.UTC(2026, 11, 1) / 1000, 74.5, 74.5, 71.4, 72.6, 10]] };
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => file })));
    getChartCandles.mockResolvedValue({ candles: [d(mon, 70, 73, 69, 72.6), d(mon + DAY, 72.8, 74, 72.1, 73.5)] });
    const noon = new Date("2026-12-08T06:30:00Z");
    const out = await fetchTodayFill("FILLTEST", "1D", undefined, noon);
    expect(out?.[out.length - 1]).toMatchObject({ time: mon + DAY, open: 72.8, close: 73.5 });
    // before the open, or once the file already has today: nothing to fetch
    expect(await fetchTodayFill("FILLTEST", "1D", undefined, new Date("2026-12-08T02:00:00Z"))).toBeNull();
    expect(getChartCandles).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe("live candle periods", () => {
  it("a live weekly bar labelled Friday and monthly labelled the 31st match the Monday / 1st end-of-day bars", () => {
    const mon = Date.UTC(2026, 11, 7) / 1000, fri = Date.UTC(2026, 11, 11) / 1000;
    expect(samePeriod(mon, fri, "1W")).toBe(true);
    expect(samePeriod(mon - 3 * 86_400, fri, "1W")).toBe(false); // the Friday before
    expect(samePeriod(Date.UTC(2026, 11, 1) / 1000, Date.UTC(2026, 11, 31) / 1000, "1M")).toBe(true);
    expect(periodStart(fri, "1W")).toBe(mon);
    expect(samePeriod(mon, mon + 86_400, "1D")).toBe(false);
  });
});
