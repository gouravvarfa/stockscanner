// Planet positions, Panchang timings and a market-day score, all worked out in the browser (owner, 2026-12-21: a
// Trading Panchang - "hnn banao"). Low-precision orbital elements (Paul Schlyter's method): about a few arc-minutes
// for the Sun and planets and the Moon with its main perturbations, enough for rashi, nakshatra and their change times
// to a few minutes. Sidereal = tropical minus the Lahiri ayanamsa. Timings for Mumbai (NSE).

const RAD = Math.PI / 180;
const sin = (d: number) => Math.sin(d * RAD);
const cos = (d: number) => Math.cos(d * RAD);
const atan2 = (y: number, x: number) => Math.atan2(y, x) / RAD;
const norm = (d: number) => ((d % 360) + 360) % 360;

export const MUMBAI = { lat: 19.076, lon: 72.8777 };
const IST_OFFSET_MIN = 330;

export const RASHIS = ["Mesha", "Vrishabha", "Mithuna", "Karka", "Simha", "Kanya", "Tula", "Vrishchika", "Dhanu", "Makara", "Kumbha", "Meena"];
export const RASHI_SHORT = ["Mes", "Vri", "Mit", "Kar", "Sim", "Kan", "Tul", "Vrs", "Dha", "Mak", "Kum", "Mee"];
export const RASHI_GLYPH = ["♈", "♉", "♊", "♋", "♌", "♍", "♎", "♏", "♐", "♑", "♒", "♓"];
export const NAKSHATRAS = ["Ashwini", "Bharani", "Krittika", "Rohini", "Mrigashira", "Ardra", "Punarvasu", "Pushya", "Ashlesha",
  "Magha", "Purva Phalguni", "Uttara Phalguni", "Hasta", "Chitra", "Swati", "Vishakha", "Anuradha", "Jyeshtha", "Mula",
  "Purva Ashadha", "Uttara Ashadha", "Shravana", "Dhanishta", "Shatabhisha", "Purva Bhadrapada", "Uttara Bhadrapada", "Revati"];

export type Planet = "Sun" | "Moon" | "Mars" | "Mercury" | "Jupiter" | "Venus" | "Saturn" | "Rahu" | "Ketu";
export const PLANETS: Planet[] = ["Sun", "Moon", "Mars", "Mercury", "Jupiter", "Venus", "Saturn", "Rahu", "Ketu"];

/** Days since 2000 Jan 0.0 UT (Schlyter's d). */
const dayNumber = (t: Date) => t.getTime() / 86400000 + 2440587.5 - 2451543.5;

type El = { N: number; i: number; w: number; a: number; e: number; M: number };
function elements(p: Exclude<Planet, "Rahu" | "Ketu">, d: number): El {
  switch (p) {
    case "Sun": return { N: 0, i: 0, w: 282.9404 + 4.70935e-5 * d, a: 1, e: 0.016709 - 1.151e-9 * d, M: 356.047 + 0.9856002585 * d };
    case "Moon": return { N: 125.1228 - 0.0529538083 * d, i: 5.1454, w: 318.0634 + 0.1643573223 * d, a: 60.2666, e: 0.0549, M: 115.3654 + 13.0649929509 * d };
    case "Mercury": return { N: 48.3313 + 3.24587e-5 * d, i: 7.0047 + 5e-8 * d, w: 29.1241 + 1.01444e-5 * d, a: 0.387098, e: 0.205635 + 5.59e-10 * d, M: 168.6562 + 4.0923344368 * d };
    case "Venus": return { N: 76.6799 + 2.4659e-5 * d, i: 3.3946 + 2.75e-8 * d, w: 54.891 + 1.38374e-5 * d, a: 0.72333, e: 0.006773 - 1.302e-9 * d, M: 48.0052 + 1.6021302244 * d };
    case "Mars": return { N: 49.5574 + 2.11081e-5 * d, i: 1.8497 - 1.78e-8 * d, w: 286.5016 + 2.92961e-5 * d, a: 1.523688, e: 0.093405 + 2.516e-9 * d, M: 18.6021 + 0.5240207766 * d };
    case "Jupiter": return { N: 100.4542 + 2.76854e-5 * d, i: 1.303 - 1.557e-7 * d, w: 273.8777 + 1.64505e-5 * d, a: 5.20256, e: 0.048498 + 4.469e-9 * d, M: 19.895 + 0.0830853001 * d };
    case "Saturn": return { N: 113.6634 + 2.3898e-5 * d, i: 2.4886 - 1.081e-7 * d, w: 339.3939 + 2.97661e-5 * d, a: 9.55475, e: 0.055546 - 9.499e-9 * d, M: 316.967 + 0.0334442282 * d };
  }
}

/** Position in its own orbit -> ecliptic rectangular coordinates (x, y, z) and longitude. */
function orbit(el: El) {
  const M = norm(el.M);
  let E = M + (180 / Math.PI) * el.e * sin(M) * (1 + el.e * cos(M));
  for (let k = 0; k < 6; k++) E = E - (E - (180 / Math.PI) * el.e * sin(E) - M) / (1 - el.e * cos(E));
  const xv = el.a * (cos(E) - el.e);
  const yv = el.a * Math.sqrt(1 - el.e * el.e) * sin(E);
  const v = atan2(yv, xv);
  const r = Math.hypot(xv, yv);
  const x = r * (cos(el.N) * cos(v + el.w) - sin(el.N) * sin(v + el.w) * cos(el.i));
  const y = r * (sin(el.N) * cos(v + el.w) + cos(el.N) * sin(v + el.w) * cos(el.i));
  const z = r * sin(v + el.w) * sin(el.i);
  return { x, y, z, lon: norm(atan2(y, x)), r };
}

/** Tropical ecliptic longitude of a body seen from the Earth, degrees. */
export function tropical(p: Planet, t: Date): number {
  const d = dayNumber(t);
  if (p === "Rahu") return norm(125.1228 - 0.0529538083 * d);
  if (p === "Ketu") return norm(125.1228 - 0.0529538083 * d + 180);
  const sunEl = elements("Sun", d);
  const sun = orbit(sunEl);
  if (p === "Sun") return sun.lon;
  if (p === "Moon") {
    const m = elements("Moon", d);
    let lon = orbit(m).lon;
    const Ms = norm(sunEl.M), Mm = norm(m.M);
    const Ls = norm(sunEl.M + sunEl.w), Lm = norm(m.M + m.w + m.N);
    const D = Lm - Ls, F = Lm - m.N;
    lon += -1.274 * sin(Mm - 2 * D) + 0.658 * sin(2 * D) - 0.186 * sin(Ms) - 0.059 * sin(2 * Mm - 2 * D)
      - 0.057 * sin(Mm - 2 * D + Ms) + 0.053 * sin(Mm + 2 * D) + 0.046 * sin(2 * D - Ms) + 0.041 * sin(Mm - Ms)
      - 0.035 * sin(D) - 0.031 * sin(Mm + Ms) - 0.015 * sin(2 * F - 2 * D) + 0.011 * sin(Mm - 4 * D);
    return norm(lon);
  }
  const h = orbit(elements(p, d));
  let hx = h.x, hy = h.y;
  if (p === "Jupiter" || p === "Saturn") {
    const Mj = norm(elements("Jupiter", d).M), Msa = norm(elements("Saturn", d).M);
    let dl = 0;
    if (p === "Jupiter") dl = -0.332 * sin(2 * Mj - 5 * Msa - 67.6) - 0.056 * sin(2 * Mj - 2 * Msa + 21) + 0.042 * sin(3 * Mj - 5 * Msa + 21)
      - 0.036 * sin(Mj - 2 * Msa) + 0.022 * cos(Mj - Msa) + 0.023 * sin(2 * Mj - 3 * Msa + 52) - 0.016 * sin(Mj - 5 * Msa - 69);
    else dl = 0.812 * sin(2 * Mj - 5 * Msa - 67.6) - 0.229 * cos(2 * Mj - 4 * Msa - 2) + 0.119 * sin(Mj - 2 * Msa - 3)
      + 0.046 * sin(2 * Mj - 6 * Msa - 69) + 0.014 * sin(Mj - 3 * Msa + 32);
    const lon = atan2(hy, hx) + dl, r = Math.hypot(hx, hy);
    hx = r * cos(lon); hy = r * sin(lon);
  }
  const sx = sun.r * cos(sun.lon), sy = sun.r * sin(sun.lon);
  return norm(atan2(hy + sy, hx + sx));
}

/** Lahiri ayanamsa, degrees (23°51' at 2000, 50.29" a year). */
export const ayanamsa = (t: Date) => 23.853 + ((t.getTime() - Date.UTC(2000, 0, 1, 12)) / (365.25 * 86400000)) * 0.013969;
export const sidereal = (p: Planet, t: Date) => norm(tropical(p, t) - ayanamsa(t));
export const rashiOf = (lon: number) => Math.floor(lon / 30);
export const nakshatraOf = (lon: number) => Math.floor(lon / (360 / 27));

/** IST wall clock helpers. A "day" is a yyyy-mm-dd in IST. */
export function istDate(day: string, minutes: number): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0) + (minutes - IST_OFFSET_MIN) * 60000);
}
export const minutesOfDay = (t: Date) => {
  const m = Math.round((t.getTime() / 60000 + IST_OFFSET_MIN) % 1440);
  return ((m % 1440) + 1440) % 1440;
};
export const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(Math.round(min % 60)).padStart(2, "0")}`;
export const todayIst = () => new Date(Date.now() + IST_OFFSET_MIN * 60000).toISOString().slice(0, 10);

/** Sunrise and sunset in IST minutes for a place (NOAA approach, -0.833° altitude). */
export function sunTimes(day: string, place = MUMBAI): { rise: number; set: number } {
  const noon = istDate(day, 12 * 60 + 30);
  const d = dayNumber(noon);
  const el = elements("Sun", d);
  const L = norm(el.M + el.w);
  const lon = tropical("Sun", noon);
  const eps = 23.4393 - 3.563e-7 * d;
  const ra = norm(atan2(cos(eps) * sin(lon), cos(lon)));
  const dec = Math.asin(sin(eps) * sin(lon)) / RAD;
  let eqt = (L - ra) * 4; // minutes
  if (eqt > 720) eqt -= 1440;
  if (eqt < -720) eqt += 1440;
  const ha = Math.acos((sin(-0.833) - sin(place.lat) * sin(dec)) / (cos(place.lat) * cos(dec))) / RAD;
  const solarNoonUt = 720 - 4 * place.lon - eqt;
  return { rise: solarNoonUt - ha * 4 + IST_OFFSET_MIN, set: solarNoonUt + ha * 4 + IST_OFFSET_MIN };
}

export type Window = { name: string; start: number; end: number; tone: "good" | "bad" | "info" };
/** Rahu Kaal, Yamaganda, Gulika (eighths of the daytime by weekday) and Abhijit (8th of 15 muhurtas). */
export function keyTimes(day: string): { rise: number; set: number; windows: Window[] } {
  const { rise, set } = sunTimes(day);
  const len = set - rise;
  const wd = new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  const RAHU = [8, 2, 7, 5, 6, 4, 3], YAMA = [5, 4, 3, 2, 1, 7, 6], GULIKA = [7, 6, 5, 4, 3, 2, 1];
  const part = (n: number) => ({ start: rise + (n - 1) * len / 8, end: rise + n * len / 8 });
  return {
    rise, set, windows: [
      { name: "Rahu Kaal", ...part(RAHU[wd]), tone: "bad" },
      { name: "Yamaganda", ...part(YAMA[wd]), tone: "bad" },
      { name: "Gulika", ...part(GULIKA[wd]), tone: "bad" },
      { name: "Abhijit", start: rise + 7 * len / 15, end: rise + 8 * len / 15, tone: "good" },
    ],
  };
}

/** Times (IST minutes) in [from, to] when the Moon enters a new nakshatra or rashi. */
export function moonChanges(day: string, from = 0, to = 1440): { at: number; kind: "nakshatra" | "rashi"; to: number }[] {
  const out: { at: number; kind: "nakshatra" | "rashi"; to: number }[] = [];
  let prev = sidereal("Moon", istDate(day, from));
  for (let m = from + 5; m <= to; m += 5) {
    const cur = sidereal("Moon", istDate(day, m));
    for (const kind of ["nakshatra", "rashi"] as const) {
      const f = kind === "nakshatra" ? nakshatraOf : rashiOf;
      if (f(cur) !== f(prev)) {
        let lo = m - 5, hi = m; // refine to the minute
        while (hi - lo > 1) { const mid = (lo + hi) / 2; if (f(sidereal("Moon", istDate(day, mid))) === f(prev)) lo = mid; else hi = mid; }
        out.push({ at: hi, kind, to: f(cur) });
      }
    }
    prev = cur;
  }
  return out;
}

export type Birth = { rashi: number; nakshatra: number; dob?: string; tob?: string; place?: string } | null;
export type ScorePart = { name: string; note: string; pts: number };

const houseFrom = (from: number, to: number) => ((to - from + 12) % 12) + 1;
/** The day's score out of 100. With birth details: Chandrabalam, Tarabalam, Saturn and Jupiter from the birth Moon.
 *  Without: a general reading from the Moon's nakshatra and the waxing / waning Moon. */
export function dayScore(t: Date, birth: Birth): { score: number; parts: ScorePart[]; label: string } {
  const moon = sidereal("Moon", t), sat = sidereal("Saturn", t), jup = sidereal("Jupiter", t);
  const parts: ScorePart[] = [];
  if (birth) {
    const ch = houseFrom(birth.rashi, rashiOf(moon));
    parts.push({ name: "Chandrabalam", note: `Moon ${ordinal(ch)} from your Moon`, pts: [1, 3, 6, 7, 10, 11].includes(ch) ? 15 : [4, 8, 12].includes(ch) ? -10 : 0 });
    const tara = ((nakshatraOf(moon) - birth.nakshatra + 27) % 27) % 9 + 1;
    const TARA = ["Janma", "Sampat", "Vipat", "Kshema", "Pratyak", "Sadhana", "Naidhana", "Mitra", "Parama Mitra"];
    parts.push({ name: "Tarabalam", note: `${TARA[tara - 1]} tara`, pts: [2, 4, 6, 8, 9].includes(tara) ? 10 : [3, 5, 7].includes(tara) ? -10 : 0 });
    const s = houseFrom(birth.rashi, rashiOf(sat));
    parts.push({ name: "Saturn", note: [12, 1, 2].includes(s) ? `Sade sati · ${ordinal(s)} from Moon` : `${[3, 6, 11].includes(s) ? "Good" : "Clear"} · ${ordinal(s)} from Moon`, pts: [3, 6, 11].includes(s) ? 5 : [12, 1, 2, 8].includes(s) ? -10 : 0 });
    const j = houseFrom(birth.rashi, rashiOf(jup));
    parts.push({ name: "Jupiter", note: `${ordinal(j)} from Moon`, pts: [2, 5, 7, 9, 11].includes(j) ? 5 : 0 });
  } else {
    const nk = nakshatraOf(moon);
    const GOOD = [0, 3, 4, 6, 7, 11, 12, 14, 16, 20, 21, 22, 23, 25, 26], BAD = [1, 5, 8, 17, 18];
    parts.push({ name: "Moon nakshatra", note: NAKSHATRAS[nk], pts: GOOD.includes(nk) ? 12 : BAD.includes(nk) ? -12 : 0 });
    const phase = norm(moon + ayanamsa(t) - tropical("Sun", t));
    parts.push({ name: "Moon phase", note: phase < 180 ? "Waxing (Shukla)" : "Waning (Krishna)", pts: phase < 180 ? 8 : -4 });
    const s = rashiOf(sat), m = rashiOf(moon);
    parts.push({ name: "Moon and Saturn", note: s === m ? "Together" : "Apart", pts: s === m ? -10 : 0 });
    const j = houseFrom(m, rashiOf(jup));
    parts.push({ name: "Jupiter", note: `${ordinal(j)} from Moon`, pts: [1, 5, 7, 9].includes(j) ? 8 : 0 });
  }
  const score = Math.max(0, Math.min(100, 60 + parts.reduce((a, p) => a + p.pts, 0)));
  return { score, parts, label: score >= 70 ? "Good day" : score >= 50 ? "Mixed day" : "Careful day" };
}

const ordinal = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;

export type Slot = { start: number; end: number; score: number; notes: string[] };
/** The market session (9:15-15:30) cut at every key time and Moon change, each piece scored from the day score. */
export function sessionSlots(day: string, birth: Birth): { slots: Slot[]; best: Slot | null; changes: ReturnType<typeof moonChanges> } {
  const OPEN = 555, CLOSE = 930;
  const { windows } = keyTimes(day);
  const changes = moonChanges(day, OPEN, CLOSE);
  const cuts = new Set<number>([OPEN, CLOSE]);
  for (const w of windows) for (const x of [w.start, w.end]) if (x > OPEN && x < CLOSE) cuts.add(Math.round(x));
  for (const c of changes) cuts.add(c.at);
  for (let m = 600; m < CLOSE; m += 60) cuts.add(m);
  const pts = [...cuts].sort((a, b) => a - b);
  const slots: Slot[] = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const start = pts[k], end = pts[k + 1];
    if (end - start < 3) continue;
    const mid = (start + end) / 2;
    let s = dayScore(istDate(day, mid), birth).score;
    const notes: string[] = [];
    for (const w of windows) if (mid >= w.start && mid < w.end) {
      s += w.name === "Abhijit" ? 15 : w.name === "Rahu Kaal" ? -25 : w.name === "Yamaganda" ? -15 : -10;
      notes.push(w.name);
    }
    if (mid < 585) { s -= 10; notes.push("Opening volatility"); }
    slots.push({ start, end, score: Math.max(0, Math.min(100, Math.round(s / 5) * 5)), notes });
  }
  const best = slots.reduce<Slot | null>((b, x) => (!b || x.score > b.score || (x.score === b.score && x.end - x.start > b.end - b.start) ? x : b), null);
  return { slots, best, changes };
}

// ---- Tithi, Yoga and Hora (owner, 2026-12-21: "jo sabse best lag raha hai usko add karo") ----
export const TITHIS = ["Pratipada", "Dwitiya", "Tritiya", "Chaturthi", "Panchami", "Shashthi", "Saptami", "Ashtami", "Navami",
  "Dashami", "Ekadashi", "Dwadashi", "Trayodashi", "Chaturdashi"];
export const YOGAS = ["Vishkambha", "Priti", "Ayushman", "Saubhagya", "Shobhana", "Atiganda", "Sukarma", "Dhriti", "Shula", "Ganda",
  "Vriddhi", "Dhruva", "Vyaghata", "Harshana", "Vajra", "Siddhi", "Vyatipata", "Variyana", "Parigha", "Shiva", "Siddha",
  "Sadhya", "Shubha", "Shukla", "Brahma", "Indra", "Vaidhriti"];
const BAD_YOGAS = new Set([0, 5, 8, 9, 12, 14, 16, 18, 26]);

/** Tithi 1-30 (1-15 Shukla, 16-30 Krishna) and its name. */
export function tithiOf(t: Date): { n: number; name: string; paksha: "Shukla" | "Krishna" } {
  const n = Math.floor(norm(tropical("Moon", t) - tropical("Sun", t)) / 12) + 1;
  const paksha = n <= 15 ? "Shukla" : "Krishna";
  const k = (n - 1) % 15;
  const name = k === 14 ? (n === 15 ? "Purnima" : "Amavasya") : TITHIS[k];
  return { n, name, paksha };
}
export function yogaOf(t: Date): { n: number; name: string; good: boolean } {
  const n = Math.floor(norm(sidereal("Sun", t) + sidereal("Moon", t)) / (360 / 27));
  return { n, name: YOGAS[n], good: !BAD_YOGAS.has(n) };
}

const HORA_ORDER: Planet[] = ["Sun", "Venus", "Mercury", "Moon", "Saturn", "Jupiter", "Mars"];
const DAY_LORD: Planet[] = ["Sun", "Moon", "Mars", "Mercury", "Jupiter", "Venus", "Saturn"];
export const HORA_NOTE: Partial<Record<Planet, { tone: "good" | "mid" | "bad"; text: string }>> = {
  Jupiter: { tone: "good", text: "Growth, banks, finance" }, Venus: { tone: "good", text: "Smooth trend, FMCG, auto" },
  Mercury: { tone: "good", text: "Quick trades, IT, news" }, Moon: { tone: "mid", text: "Swings with sentiment" },
  Sun: { tone: "mid", text: "Leaders, PSU, government" }, Mars: { tone: "bad", text: "Sharp, volatile moves" },
  Saturn: { tone: "bad", text: "Slow, heavy, delays" },
};
/** Planetary hours of the day (12 from sunrise), the first ruled by the weekday's lord. */
export function horas(day: string): { lord: Planet; start: number; end: number }[] {
  const { rise, set } = sunTimes(day);
  const len = (set - rise) / 12;
  const wd = new Date(`${day}T12:00:00Z`).getUTCDay();
  const first = HORA_ORDER.indexOf(DAY_LORD[wd]);
  return Array.from({ length: 12 }, (_, k) => ({ lord: HORA_ORDER[(first + k) % 7], start: rise + k * len, end: rise + (k + 1) * len }));
}

export type BacktestRow = { label: string; days: number; up: number; avg: number; avgAbs: number };
/** Nifty by score band: % of days that closed up and the average move, from daily NSE closes. */
export function backtest(series: [string, number, number][], birth: Birth): { rows: BacktestRow[]; from: string; to: string; total: number } {
  const bands: { label: string; test: (s: number) => boolean; ch: number[] }[] = [
    { label: "Good day (70+)", test: (s) => s >= 70, ch: [] },
    { label: "Mixed (50-69)", test: (s) => s >= 50 && s < 70, ch: [] },
    { label: "Careful (below 50)", test: (s) => s < 50, ch: [] },
  ];
  for (let k = 1; k < series.length; k++) {
    const [day, , close] = series[k];
    const ch = (close / series[k - 1][2] - 1) * 100;
    const s = dayScore(istDate(day, 11 * 60), birth).score;
    bands.find((b) => b.test(s))?.ch.push(ch);
  }
  const rows = bands.map((b) => ({
    label: b.label, days: b.ch.length,
    up: b.ch.length ? (b.ch.filter((x) => x > 0).length / b.ch.length) * 100 : 0,
    avg: b.ch.length ? b.ch.reduce((a, x) => a + x, 0) / b.ch.length : 0,
    avgAbs: b.ch.length ? b.ch.reduce((a, x) => a + Math.abs(x), 0) / b.ch.length : 0,
  }));
  return { rows, from: series[0]?.[0] ?? "", to: series[series.length - 1]?.[0] ?? "", total: series.length - 1 };
}
