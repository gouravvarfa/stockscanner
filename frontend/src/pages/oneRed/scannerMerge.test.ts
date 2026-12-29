import { describe, expect, it } from "vitest";
import { mergeLiveOneRed, prevTradingDay } from "./Scanner";

type Data = Parameters<typeof mergeLiveOneRed>[0];
type Live = Parameters<typeof mergeLiveOneRed>[1];

const base = (symbol: string) => ({
  symbol, close: 100, change_pct: 0, rsi: 60, above_sma20: true, rise_20d_pct: 10, turnover_cr: 50, greens: 3,
  rally_from: "2026-12-22", rally_pct: 8.1, a_group: false, strong_sector: true, sector: "Pharma", fno: true,
});
const signal = (symbol: string, red_date: string, status: "new" | "waiting" | "triggered", sessions_ago: number) => ({
  ...base(symbol), tf: "1d", status, red_date, sessions_ago, red: [1, 1, 1, 1], entry: 2904.95, stop: 2800, risk_pct: 3.6,
  rsi_at_red: 62, triggered_on: null,
});
// the evening file of Monday 28 Dec 2026: Laurus Labs' red came that day
const data = {
  data_as_of: "2026-12-28", generated_at: "2026-12-29T00:22:13Z", source: "NSE",
  signals: [signal("LAURUSLABS", "2026-12-28", "new", 0), signal("POLYMED", "2026-12-24", "waiting", 1),
    signal("GLAND", "2026-12-28", "triggered", 0)],
  watch: [{ ...base("YESBANK"), day_high: 21.3, day_low: 20.9 }],
} as unknown as Data;
const forming = [{ symbol: "YESBANK", tf: "1d", ltp: 21.0, open: 21.2, high: 21.25, low: 20.85, entry: 21.3, stop: 20.85, risk_pct: 2.1,
  greens: 3, rally_pct: 17.9 }] as Live["forming"];

const bySymbol = (rows: { symbol: string }[]) => Object.fromEntries(rows.map((r) => [r.symbol, r])) as Record<string, ReturnType<typeof mergeLiveOneRed>["signals"][number]>;

describe("mergeLiveOneRed", () => {
  it("in market hours the last session's red stays New red, and today's forming red joins it", () => {
    const m = mergeLiveOneRed(data, { forming, formingDay: "2026-12-29", formingFinal: false });
    const r = bySymbol(m.signals);
    expect(r.LAURUSLABS.status).toBe("new"); // owner, 29 Dec: it came yesterday - not "Waiting"
    expect(r.YESBANK.status).toBe("new");
    expect(r.YESBANK.live_today).toBe(true);
    expect(r.YESBANK.red_date).toBe("2026-12-29");
    expect(r.POLYMED.status).toBe("waiting");
    expect(r.POLYMED.sessions_ago).toBe(1);
    expect(r.GLAND.status).toBe("triggered");
    expect(m.watch.find((w) => w.symbol === "YESBANK")?.red_today).toBe(true);
    expect(m.today).toBe("2026-12-29");
  });

  it("after the close the day's reds are the newest and the older ones move to Waiting", () => {
    const m = mergeLiveOneRed(data, { forming, formingDay: "2026-12-29", formingFinal: true });
    const r = bySymbol(m.signals);
    expect(r.YESBANK.status).toBe("new");
    expect(r.LAURUSLABS.status).toBe("waiting");
    expect(r.LAURUSLABS.sessions_ago).toBe(1);
    expect(r.POLYMED.sessions_ago).toBe(2);
    expect(r.GLAND.status).toBe("triggered");
  });

  it("an empty closing list still moves the older reds on", () => {
    const m = mergeLiveOneRed(data, { forming: [], formingDay: "2026-12-29", formingFinal: true });
    expect(bySymbol(m.signals).LAURUSLABS.status).toBe("waiting");
  });

  it("a list of a session the evening file already holds changes nothing (an app left open overnight)", () => {
    const m = mergeLiveOneRed(data, { forming, formingDay: "2026-12-28", formingFinal: true });
    expect(m.signals).toBe(data.signals);
    expect(m.today).toBeNull();
  });
});

describe("prevTradingDay", () => {
  it("skips weekends and NSE holidays", () => {
    expect(prevTradingDay("2026-12-29")).toBe("2026-12-28");
    expect(prevTradingDay("2026-12-28")).toBe("2026-12-24"); // Christmas, then the weekend
  });
});
