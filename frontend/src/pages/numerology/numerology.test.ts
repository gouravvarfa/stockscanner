import { describe, expect, it } from "vitest";
import {
  coreNumbers, loShu, nameNumbers, pairMatch, parseDob, periodCycles, personalDay, personalMonth, personalYear,
  pinnacles, reduce, universalDay, universalYear,
} from "./numerology";

const dob = parseDob("1990-12-14")!;

describe("numerology", () => {
  it("reduces and keeps master numbers", () => {
    expect(reduce(27)).toBe(9);
    expect(reduce(29)).toBe(11);
    expect(reduce(29, false)).toBe(2);
    expect(reduce(1990)).toBe(1);
  });

  it("core numbers from the date of birth", () => {
    const c = coreNumbers(dob);
    expect(c.lifePath).toBe(9); // 5 + 3 + 1
    expect(c.birthday).toBe(5);
    expect(c.attitude).toBe(8); // 14 + 12 = 26
    expect(c.mulank).toBe(5);
    expect(c.bhagyank).toBe(9); // 1+4+1+2+1+9+9+0 = 27
    expect(c.birthdayDebt).toBe(14);
  });

  it("keeps a master Life Path", () => {
    expect(coreNumbers(parseDob("1975-02-09")!).lifePath).toBe(33); // 9 + 2 + (1975 -> 22) = 33
    expect(coreNumbers(parseDob("2000-02-09")!).lifePath).toBe(4); // 9 + 2 + 2 = 13 -> 4
    expect(coreNumbers(parseDob("2000-02-09")!).lifePathDebt).toBe(13);
  });

  it("personal and universal cycles", () => {
    expect(personalYear(dob, 2026)).toBe(9); // 5 + 3 + 1
    expect(personalYear(dob, 2027)).toBe(1);
    expect(personalMonth(dob, 2026, 1)).toBe(1); // 9 + 1
    expect(personalMonth(dob, 2026, 12)).toBe(3); // 9 + 12 = 21
    expect(personalDay(dob, new Date(2026, 11, 16))).toBe(1); // 3 + 16 = 19 -> 1
    expect(universalYear(2026)).toBe(1);
    expect(universalDay(new Date(2026, 11, 16))).toBe(2); // UM 1 + 12 -> 4, 4 + 16 = 20 -> 2
  });

  it("name numbers in both letter systems", () => {
    const p = nameNumbers("Ravi Kumar", "pythagorean")!;
    // R9 A1 V4 I9 K2 U3 M4 A1 R9 = 42 -> 6; vowels A I U A = 1+9+3+1 = 14 -> 5; consonants 28 -> 1
    expect(p.total).toBe(42);
    expect(p.destiny).toBe(6);
    expect(p.soulUrge).toBe(5);
    expect(p.personality).toBe(1);
    const c = nameNumbers("Ravi Kumar", "chaldean")!;
    // R2 A1 V6 I1 K2 U6 M4 A1 R2 = 25 -> 7
    expect(c.total).toBe(25);
    expect(c.destiny).toBe(7);
    expect(nameNumbers("  ", "pythagorean")).toBeNull();
  });

  it("pinnacles, challenges and periods", () => {
    const p = pinnacles(dob);
    expect(p.map((x) => x.n)).toEqual([8, 6, 5, 4]); // 3+5, 5+1, 8+6=14->5, 3+1
    expect(p.map((x) => x.challenge)).toEqual([2, 4, 2, 2]);
    expect(p[0].toAge).toBe(27); // 36 - 9
    const per = periodCycles(dob);
    expect(per[0].n).toBe(3);
    expect(per[0].toAge).toBeGreaterThanOrEqual(27);
  });

  it("Lo Shu counts the date digits plus Mulank and Bhagyank", () => {
    const g = loShu(dob); // 1,4,1,2,1,9,9,0 + mulank 5 + bhagyank 9
    expect(g[1]).toBe(3);
    expect(g[9]).toBe(3);
    expect(g[5]).toBe(1);
    expect(g[3]).toBe(0);
  });

  it("traditional pair reading", () => {
    expect(pairMatch(1, 2)).toBe("friendly");
    expect(pairMatch(1, 8)).toBe("challenging");
    expect(pairMatch(5, 4)).toBe("friendly");
  });
});
