import { describe, expect, it } from "vitest";
import { RASHIS, NAKSHATRAS, PLANETS, hhmm, istDate, keyTimes, moonChanges, rashiOf, sidereal } from "./astro";

describe("panchang astro", () => {
  it("matches the published panchang of 22 Dec 2026 (Mumbai)", () => {
    const kt = keyTimes("2026-12-22");
    const w = Object.fromEntries(kt.windows.map((x) => [x.name, `${hhmm(x.start)}-${hhmm(x.end)}`]));
    console.log(hhmm(kt.rise), hhmm(kt.set), w);
    const noon = istDate("2026-12-22", 720);
    console.log(PLANETS.map((p) => `${p}:${RASHIS[rashiOf(sidereal(p, noon))]}`).join(" "));
    const ch = moonChanges("2026-12-22");
    console.log(ch.map((c) => `${hhmm(c.at)} ${c.kind} ${c.kind === "nakshatra" ? NAKSHATRAS[c.to] : RASHIS[c.to]}`));
    expect(Math.abs(kt.rise - (7 * 60 + 7))).toBeLessThan(4);
    expect(Math.abs(kt.set - (18 * 60 + 6))).toBeLessThan(4);
    expect(RASHIS[rashiOf(sidereal("Moon", noon))]).toBe("Vrishabha");
    const rohini = ch.find((c) => c.kind === "nakshatra" && NAKSHATRAS[c.to] === "Rohini");
    expect(rohini).toBeTruthy();
    expect(Math.abs(rohini!.at - (10 * 60 + 45))).toBeLessThan(20);
  });
});
