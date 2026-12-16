/**
 * Numerology (2026-12-16, owner: "personal year, personal month, or kya kya rehta hai ... ek bar banao poora").
 * Pure functions only: core numbers from the date of birth and the name (Pythagorean or Chaldean letters), the
 * personal / universal cycles, pinnacles and challenges, the Lo Shu grid and the traditional Indian Mulank / Bhagyank
 * tables. Everything runs on the device; nothing is sent anywhere.
 */

export type LetterSystem = "pythagorean" | "chaldean";
export const MASTERS = [11, 22, 33];
export const KARMIC_DEBT = [13, 14, 16, 19];

const digitSum = (n: number) => String(Math.abs(n)).split("").reduce((s, d) => s + Number(d), 0);

/** Adds the digits until one digit is left; 11, 22 and 33 stay when keepMaster. */
export function reduce(n: number, keepMaster = true): number {
  let v = Math.abs(n);
  while (v > 9 && !(keepMaster && MASTERS.includes(v))) v = digitSum(v);
  return v;
}
/** 11 -> 2, 22 -> 4, 33 -> 6 (for tables that know only 1-9). */
export const single = (n: number) => reduce(n, false);

/** Every intermediate total on the way down, e.g. 1990 -> [1990, 19, 10, 1] (used for karmic debt). */
function chain(n: number): number[] {
  const out = [n];
  let v = n;
  while (v > 9) { v = digitSum(v); out.push(v); }
  return out;
}
const debtIn = (n: number) => chain(n).find((v) => KARMIC_DEBT.includes(v)) ?? null;

export type Dob = { day: number; month: number; year: number };
export function parseDob(iso: string): Dob | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { day, month, year };
}

export type Core = {
  lifePath: number; lifePathDebt: number | null;
  birthday: number; birthdayDebt: number | null;
  attitude: number;
  /** Indian names: Mulank = the birth day reduced (1-9), Bhagyank = the whole date reduced (1-9). */
  mulank: number; bhagyank: number;
  /** The Life Path worked out step by step, e.g. "14 → 5 · 12 → 3 · 1990 → 1 · 5 + 3 + 1 = 9". */
  lifePathWork: string;
};

export function coreNumbers(d: Dob): Core {
  const rd = reduce(d.day), rm = reduce(d.month), ry = reduce(d.year);
  const total = rd + rm + ry;
  const lifePath = reduce(total);
  return {
    lifePath,
    lifePathDebt: debtIn(total),
    birthday: reduce(d.day),
    birthdayDebt: KARMIC_DEBT.includes(d.day) ? d.day : null,
    attitude: reduce(d.day + d.month),
    mulank: single(d.day),
    bhagyank: single(digitSum(d.day) + digitSum(d.month) + digitSum(d.year)),
    lifePathWork: `${d.day} → ${rd} · ${d.month} → ${rm} · ${d.year} → ${ry} · ${rd} + ${rm} + ${ry} = ${total}${total !== lifePath ? ` → ${lifePath}` : ""}`,
  };
}

// ---- name numbers ----------------------------------------------------------------------------------------------------
const PYTH: Record<string, number> = {};
"ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").forEach((c, i) => { PYTH[c] = (i % 9) + 1; });
const CHALD: Record<string, number> = {
  A: 1, I: 1, J: 1, Q: 1, Y: 1, B: 2, K: 2, R: 2, C: 3, G: 3, L: 3, S: 3, D: 4, M: 4, T: 4,
  E: 5, H: 5, N: 5, X: 5, U: 6, V: 6, W: 6, O: 7, Z: 7, F: 8, P: 8,
};
const VOWELS = new Set(["A", "E", "I", "O", "U"]);
export const letterValue = (c: string, sys: LetterSystem) => (sys === "chaldean" ? CHALD : PYTH)[c.toUpperCase()] ?? 0;

export type NameNumbers = {
  letters: { ch: string; value: number; vowel: boolean }[];
  total: number; destiny: number; destinyDebt: number | null;
  soulUrge: number; personality: number;
  /** Numbers 1-9 that no letter of the name carries. */
  karmicLessons: number[];
  /** The number(s) the name carries most often. */
  hiddenPassion: number[];
  counts: number[]; // index 1-9
};

export function nameNumbers(name: string, sys: LetterSystem): NameNumbers | null {
  const letters = name.toUpperCase().replace(/[^A-Z]/g, "").split("").map((ch) => ({ ch, value: letterValue(ch, sys), vowel: VOWELS.has(ch) }));
  if (!letters.length) return null;
  const sum = (xs: typeof letters) => xs.reduce((s, l) => s + l.value, 0);
  const total = sum(letters);
  const counts = Array(10).fill(0);
  letters.forEach((l) => { counts[l.value] += 1; });
  const max = Math.max(...counts.slice(1));
  return {
    letters, total,
    destiny: reduce(total), destinyDebt: debtIn(total),
    soulUrge: reduce(sum(letters.filter((l) => l.vowel))),
    personality: reduce(sum(letters.filter((l) => !l.vowel))),
    karmicLessons: [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => counts[n] === 0 && !(sys === "chaldean" && n === 9)),
    hiddenPassion: [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => counts[n] === max),
    counts,
  };
}

// ---- cycles ----------------------------------------------------------------------------------------------------------
/** Personal Year for a calendar year: birth day + birth month + that year, reduced to 1-9. */
export const personalYear = (d: Dob, year: number) => single(single(d.day) + single(d.month) + single(year));
export const personalMonth = (d: Dob, year: number, month: number) => single(personalYear(d, year) + month);
export const personalDay = (d: Dob, date: Date) =>
  single(personalMonth(d, date.getFullYear(), date.getMonth() + 1) + date.getDate());
export const universalYear = (year: number) => single(year);
export const universalMonth = (year: number, month: number) => single(universalYear(year) + month);
export const universalDay = (date: Date) => single(universalMonth(date.getFullYear(), date.getMonth() + 1) + date.getDate());

export type Pinnacle = { n: number; challenge: number; fromAge: number; toAge: number | null };
/** The four pinnacles (life stages) with their challenges. The first ends at 36 minus the Life Path (as 1-9). */
export function pinnacles(d: Dob): Pinnacle[] {
  const m = single(d.month), dd = single(d.day), y = single(d.year);
  const p1 = reduce(m + dd), p2 = reduce(dd + y), p3 = reduce(p1 + p2), p4 = reduce(m + y);
  const c1 = Math.abs(m - dd), c2 = Math.abs(dd - y), c3 = Math.abs(c1 - c2), c4 = Math.abs(m - y);
  const end1 = 36 - single(coreNumbers(d).lifePath);
  return [
    { n: p1, challenge: c1, fromAge: 0, toAge: end1 },
    { n: p2, challenge: c2, fromAge: end1 + 1, toAge: end1 + 9 },
    { n: p3, challenge: c3, fromAge: end1 + 10, toAge: end1 + 18 },
    { n: p4, challenge: c4, fromAge: end1 + 19, toAge: null },
  ];
}

export type Period = { n: number; label: string; fromAge: number; toAge: number | null };
/** The three period cycles (month, day, year), the first ending in the first Personal Year 1 from age 27 on. */
export function periodCycles(d: Dob): Period[] {
  let y = d.year + 27;
  while (personalYear(d, y) !== 1) y++;
  const end1 = y - d.year;
  const end2 = end1 + 27;
  return [
    { n: reduce(d.month), label: "Formative", fromAge: 0, toAge: end1 },
    { n: reduce(d.day), label: "Productive", fromAge: end1 + 1, toAge: end2 },
    { n: reduce(d.year), label: "Harvest", fromAge: end2 + 1, toAge: null },
  ];
}

export function ageOn(d: Dob, on: Date): number {
  let age = on.getFullYear() - d.year;
  if (on.getMonth() + 1 < d.month || (on.getMonth() + 1 === d.month && on.getDate() < d.day)) age--;
  return age;
}

// ---- Lo Shu grid -----------------------------------------------------------------------------------------------------
export const LOSHU_LAYOUT = [[4, 9, 2], [3, 5, 7], [8, 1, 6]];
export const LOSHU_PLANES: { name: string; nums: number[]; meaning: string }[] = [
  { name: "Soch (upar ki line)", nums: [4, 9, 2], meaning: "sochna, yaad rakhna, planning" },
  { name: "Bhavna (beech ki line)", nums: [3, 5, 7], meaning: "feelings, balance, andar ki aawaz" },
  { name: "Practical (neeche ki line)", nums: [8, 1, 6], meaning: "paisa, kaam, cheezein poori karna" },
  { name: "Idea (baayin line)", nums: [4, 3, 8], meaning: "naye idea aur unhe saja kar rakhna" },
  { name: "Iccha shakti (beech khadi line)", nums: [9, 5, 1], meaning: "pakka iraada aur aage badhne ki chaah" },
  { name: "Action (daayin line)", nums: [2, 7, 6], meaning: "plan ko kaam me badalna" },
  { name: "Golden Yog (tirchhi)", nums: [4, 5, 6], meaning: "tarakki aur safalta (paramparik)" },
  { name: "Silver Yog (tirchhi)", nums: [2, 5, 8], meaning: "property, sthirta, kismat (paramparik)" },
];
/** Counts of 1-9 in the date of birth digits plus the Mulank (driver) and Bhagyank (conductor), as Indian charts do. */
export function loShu(d: Dob): number[] {
  const counts = Array(10).fill(0);
  const digits = `${String(d.day).padStart(2, "0")}${String(d.month).padStart(2, "0")}${d.year}`.split("").map(Number);
  const c = coreNumbers(d);
  const extra = [c.bhagyank];
  if (d.day > 9 && d.day !== 10 && d.day !== 20 && d.day !== 30) extra.push(c.mulank); // a one-digit day is already there
  for (const n of [...digits, ...extra]) if (n > 0) counts[n] += 1;
  return counts;
}

// ---- traditional Indian tables (Mulank / Bhagyank) -------------------------------------------------------------------
export const PLANET: Record<number, string> = {
  1: "Sun (Surya)", 2: "Moon (Chandra)", 3: "Jupiter (Guru)", 4: "Rahu", 5: "Mercury (Budh)", 6: "Venus (Shukra)",
  7: "Ketu", 8: "Saturn (Shani)", 9: "Mars (Mangal)",
};
export const LUCKY: Record<number, { days: string; colours: string; friends: number[]; avoid: number[] }> = {
  1: { days: "Sunday, Monday", colours: "Gold, orange, yellow", friends: [1, 2, 3, 5, 9], avoid: [8] },
  2: { days: "Monday, Friday", colours: "White, cream, light green", friends: [1, 2, 3, 5], avoid: [4, 8, 9] },
  3: { days: "Thursday, Tuesday", colours: "Yellow, saffron, pink", friends: [1, 2, 3, 5, 9], avoid: [6] },
  4: { days: "Saturday, Sunday", colours: "Blue, grey, khaki", friends: [1, 5, 6, 7, 8], avoid: [2, 9] },
  5: { days: "Wednesday, Friday", colours: "Green, light grey", friends: [1, 2, 3, 5, 6], avoid: [] },
  6: { days: "Friday, Wednesday", colours: "White, light blue, pink", friends: [4, 5, 6, 7, 8], avoid: [3] },
  7: { days: "Monday, Sunday", colours: "Light green, white, light yellow", friends: [1, 4, 5, 6], avoid: [] },
  8: { days: "Saturday, Friday", colours: "Dark blue, black, dark grey", friends: [4, 5, 6, 7], avoid: [1, 2] },
  9: { days: "Tuesday, Thursday", colours: "Red, coral, maroon", friends: [1, 2, 3, 5, 9], avoid: [4] },
};
/** Traditional pair reading of two Mulank / Bhagyank numbers. */
export function pairMatch(a: number, b: number): "friendly" | "neutral" | "challenging" {
  const x = single(a), y = single(b);
  if (LUCKY[x].avoid.includes(y) || LUCKY[y].avoid.includes(x)) return "challenging";
  if (LUCKY[x].friends.includes(y) || LUCKY[y].friends.includes(x)) return "friendly";
  return "neutral";
}

// ---- meanings --------------------------------------------------------------------------------------------------------
export const NUMBER_MEANING: Record<number, { word: string; text: string }> = {
  1: { word: "Leader", text: "Independent, original, ambitious; starts things and likes to be first." },
  2: { word: "Peacemaker", text: "Sensitive, cooperative, diplomatic; works best in partnership." },
  3: { word: "Communicator", text: "Creative, expressive, social; ideas, words and joy." },
  4: { word: "Builder", text: "Practical, disciplined, steady; hard work and solid foundations." },
  5: { word: "Free spirit", text: "Curious, adaptable, restless; change, travel and new experience." },
  6: { word: "Nurturer", text: "Responsible, caring, family-minded; home, service and beauty." },
  7: { word: "Seeker", text: "Analytical, inward, spiritual; research, study and inner wisdom." },
  8: { word: "Achiever", text: "Ambitious, authoritative, money-minded; power, business and results." },
  9: { word: "Humanitarian", text: "Generous, compassionate, wise; completion and giving back." },
  11: { word: "Master 11 · Intuitive", text: "Inspiration and insight; a higher, more sensitive 2." },
  22: { word: "Master 22 · Master builder", text: "Big visions made real; a higher, more demanding 4." },
  33: { word: "Master 33 · Master teacher", text: "Healing and guidance; a higher, more selfless 6." },
};
export const YEAR_MEANING: Record<number, { theme: string; text: string }> = {
  1: { theme: "New beginnings", text: "Start a fresh 9-year cycle: new projects, new direction, take the initiative." },
  2: { theme: "Patience & partnership", text: "Slow growth; cooperate, build relationships, wait for results." },
  3: { theme: "Expression & joy", text: "Creativity, social life and communication expand; enjoy and share." },
  4: { theme: "Work & foundations", text: "Hard work, order and discipline; build the base, watch health and money." },
  5: { theme: "Change & freedom", text: "Movement, travel and surprises; adapt, but avoid rash moves." },
  6: { theme: "Home & responsibility", text: "Family, duties, love and service; settle and take care." },
  7: { theme: "Reflection & study", text: "Look inward; research, learn, rest; not the year to force things." },
  8: { theme: "Power & money", text: "Career, business and finance come forward; results of past effort." },
  9: { theme: "Completion & release", text: "End what is finished, clear the old, give; prepare for the new cycle." },
};
export const CHALLENGE_MEANING: Record<number, string> = {
  0: "Choice: no single weakness, all lessons are open",
  1: "Self-confidence and standing on your own",
  2: "Over-sensitivity; trust and cooperation",
  3: "Scattered energy; self-expression",
  4: "Discipline, patience and order",
  5: "Restlessness; using freedom well",
  6: "Responsibility versus perfectionism",
  7: "Faith and opening up to others",
  8: "Money and power in balance",
};
export const KARMIC_DEBT_MEANING: Record<number, string> = {
  13: "13/4 — success through steady hard work, no shortcuts",
  14: "14/5 — freedom with self-control and moderation",
  16: "16/7 — ego and sudden change; rebuild on humility",
  19: "19/1 — independence while still accepting help",
};

/** The reduction written out, e.g. 66 -> "66 → 6+6 = 12 → 1+2 = 3" (master numbers stop it when keepMaster). */
export function reduceSteps(n: number, keepMaster = true): string {
  const parts = [String(n)];
  let v = Math.abs(n);
  while (v > 9 && !(keepMaster && MASTERS.includes(v))) {
    const digits = String(v).split("");
    v = digits.reduce((s, d) => s + Number(d), 0);
    parts.push(`${digits.join("+")} = ${v}`);
  }
  return parts.join(" → ");
}
