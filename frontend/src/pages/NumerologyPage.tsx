import { useCallback, useEffect, useState } from "react";
import { PageHero } from "../components/PageHero";
import { MarketTab } from "./numerology/MarketTab";
import { CHALLENGE_TEXT, NumerologyPrint } from "./numerology/Report";
import { CYCLE_HI, GUIDE, GuideProvider, KARMIC_HI, MATCH_HI, NUMBER_HI, Help, PlanBlock, StartGuide, TAB_INTRO, useGuide, type GuideOpen } from "./numerology/guide";
import {
  LOSHU_LAYOUT, LOSHU_PLANES, LUCKY, PLANET,
  ageOn, coreNumbers, loShu, nameNumbers, pairMatch, parseDob, periodCycles, personalDay, personalMonth, personalYear,
  pinnacles, reduce, reduceSteps, single, universalDay, universalMonth, universalYear,
  type Dob, type LetterSystem,
} from "./numerology/numerology";

/**
 * Numerology (2026-12-16, owner: "personal year, personal month, or kya kya rehta hai ... ek bar banao poora").
 * One page: core numbers (date of birth and name), personal / universal cycles, life stages, the Lo Shu grid, a
 * two-person match and stock numbers from the NSE listing date. Inputs stay on this device only.
 */

type Tab = "core" | "cycles" | "stages" | "loshu" | "match" | "market";
const TABS: { id: Tab; label: string }[] = [
  { id: "core", label: "My numbers" },
  { id: "cycles", label: "Year · month · day" },
  { id: "stages", label: "Life stages" },
  { id: "loshu", label: "Lo Shu grid" },
  { id: "match", label: "Match" },
  { id: "market", label: "Market" },
];
const STORE = "scanner.numerology";
type Saved = { name: string; dob: string; sys: LetterSystem; tab: Tab; name2: string; dob2: string };
const DEFAULTS: Saved = { name: "", dob: "", sys: "pythagorean", tab: "core", name2: "", dob2: "" };
function readSaved(): Saved {
  try {
    const v = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE) ?? "{}") };
    return TABS.some((t) => t.id === v.tab) ? v : { ...v, tab: "core" };
  } catch { return DEFAULTS; }
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (d: Date) => d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

function LoShuMotif() {
  return (
    <svg viewBox="0 0 120 120" className="nm-motif">
      {LOSHU_LAYOUT.flatMap((row, r) => row.map((n, c) => (
        <g key={n}>
          <rect x={6 + c * 37} y={6 + r * 37} width={34} height={34} rx={7} />
          <text x={23 + c * 37} y={29 + r * 37} textAnchor="middle">{n}</text>
        </g>
      )))}
    </svg>
  );
}

/** Touch / click / Enter on a number opens its guide window. */
function tap(open: (g: GuideOpen) => void, g: GuideOpen) {
  return {
    role: "button" as const, tabIndex: 0, title: "Tap to open the guide",
    onClick: () => open(g),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(g); } },
  };
}

const numHi = (n: number) => NUMBER_HI[n] ?? NUMBER_HI[single(n)];
const CHALLENGE_HI = CHALLENGE_TEXT;

function NumTile({ label, n, sub, note, help, work }: { label: string; n: number | null; sub?: string; note?: string; help?: keyof typeof GUIDE; work?: string }) {
  const m = n != null ? numHi(n) : null;
  const open = useGuide();
  const props = help && n != null ? tap(open, { id: help, n, work }) : {};
  return (
    <div className={help && n != null ? "nm-tile nm-tap" : "nm-tile"} {...props}>
      <span className="nm-tile-label">{label}{help && n != null && <span className="nm-tap-hint">Guide ›</span>}</span>
      <div className="nm-tile-row">
        <b className="nm-num">{n ?? "—"}</b>
        <div>
          <span className="nm-word">{m?.naam ?? "Type your name above"}</span>
          {sub && <small className="muted">{sub}</small>}
        </div>
      </div>
      {m && <p className="nm-text">{m.gun}</p>}
      {note && <p className="nm-note">{note}</p>}
    </div>
  );
}

function CoreTab({ d, name, sys }: { d: Dob; name: string; sys: LetterSystem }) {
  const c = coreNumbers(d);
  const nn = nameNumbers(name, sys);
  const maturity = nn ? reduce(c.lifePath + nn.destiny) : null;
  const lucky = LUCKY[c.mulank];
  const debts = [c.lifePathDebt, c.birthdayDebt, nn?.destinyDebt ?? null].filter((x): x is number => x != null);
  const open = useGuide();
  const sumOf = (ls: { ch: string; value: number }[]) => ls.reduce((t, l) => t + l.value, 0);
  const letterWork = (ls: { ch: string; value: number }[]) => `${ls.map((l) => `${l.ch}(${l.value})`).join(" + ")} = ${reduceSteps(sumOf(ls))}`;
  const digits = `${String(d.day).padStart(2, "0")}${String(d.month).padStart(2, "0")}${d.year}`.split("");
  const bhagSum = digits.reduce((t, x) => t + Number(x), 0);
  return (
    <>
      <section className="card">
        <div className="dash-card-head"><div><h2>Numbers from your date of birth <Help id="dob" /></h2><p className="muted small">{c.lifePathWork}</p></div></div>
        <div className="nm-tiles">
          <NumTile help="lifePath" work={c.lifePathWork} label="Life Path" n={c.lifePath} sub="your most important number — your life's direction" />
          <NumTile help="birthday" work={`Day ${reduceSteps(d.day)}`} label="Birthday" n={c.birthday} sub="a talent you were born with" />
          <NumTile help="attitude" work={`Day ${d.day} + Month ${d.month} = ${reduceSteps(d.day + d.month)}`} label="Attitude" n={c.attitude} sub="how people see you at first" />
        </div>
      </section>

      <section className="card">
        <div className="dash-card-head">
          <div>
            <h2>Numbers from your name <Help id="name" /></h2>
            <p className="muted small">Each letter has a number: A=1 … I=9, then J=1 again · use the name people call you by</p>
          </div>
        </div>
        <div className="nm-tiles">
          <NumTile help="destiny" work={nn ? letterWork(nn.letters) : undefined} label="Destiny / Expression" n={nn?.destiny ?? null} sub={nn ? `total of all letters: ${nn.total}` : undefined} />
          <NumTile help="soulUrge" work={nn ? `Vowels: ${letterWork(nn.letters.filter((l) => l.vowel))}` : undefined} label="Soul Urge" n={nn?.soulUrge ?? null} sub="what you really want (from the vowels)" />
          <NumTile help="personality" work={nn ? `Consonants: ${letterWork(nn.letters.filter((l) => !l.vowel))}` : undefined} label="Personality" n={nn?.personality ?? null} sub="how others see you" />
          <NumTile help="maturity" work={nn ? `Life Path ${c.lifePath} + Destiny ${nn.destiny} = ${reduceSteps(c.lifePath + nn.destiny)}` : undefined} label="Maturity" n={maturity} sub="who you become after 40" />
        </div>
        {nn && (
          <div className="nm-letters" aria-label="Letter values">
            {nn.letters.map((l, i) => (
              <span key={i} className={l.vowel ? "nm-letter nm-vowel" : "nm-letter"}><b>{l.ch}</b>{l.value}</span>
            ))}
          </div>
        )}
        {nn && (
          <div className="nm-facts">
            <div><span className="muted small">Most common number <Help id="hiddenPassion" /></span><b>{nn.hiddenPassion.join(", ")}</b></div>
            <div><span className="muted small">Missing from your name (lessons) <Help id="karmicLessons" /></span><b>{nn.karmicLessons.length ? nn.karmicLessons.join(", ") : "none"}</b></div>
          </div>
        )}
      </section>

      <section className="card">
        <div className="dash-card-head"><div><h2>Mulank &amp; Bhagyank <Help id="mulank" /></h2><p className="muted small">The two numbers most used in India — from your date of birth</p></div></div>
        <div className="nm-facts nm-facts-wide">
          <div className="nm-tap" {...tap(open, { id: "mulank", n: c.mulank, work: `Mulank = birth day ${reduceSteps(d.day, false)}` })}><span className="muted small">Mulank (from birth day) <span className="nm-tap-hint">Guide ›</span></span><b>{c.mulank} · {PLANET[c.mulank]}</b></div>
          <div className="nm-tap" {...tap(open, { id: "mulank", n: c.bhagyank, work: `Bhagyank = ${digits.join("+")} = ${reduceSteps(bhagSum, false)}` })}><span className="muted small">Bhagyank (from full date) <span className="nm-tap-hint">Guide ›</span></span><b>{c.bhagyank} · {PLANET[c.bhagyank]}</b></div>
          <div><span className="muted small">Lucky days</span><b>{lucky.days}</b></div>
          <div><span className="muted small">Lucky colours</span><b>{lucky.colours}</b></div>
          <div><span className="muted small">Friendly numbers</span><b>{lucky.friends.join(", ")}</b></div>
          <div><span className="muted small">Less friendly numbers</span><b>{lucky.avoid.length ? lucky.avoid.join(", ") : "none"}</b></div>
        </div>
        <p className="muted small nm-pair">
          Mulank {c.mulank} with Bhagyank {c.bhagyank}: <b>{MATCH_HI[pairMatch(c.mulank, c.bhagyank)]}</b>
        </p>
        {debts.length > 0 && (
          <div className="nm-debt">
            <b>Karmic debt <Help id="karmicDebt" /></b>
            {[...new Set(debts)].map((k) => (
              <span key={k} className="nm-tap" {...tap(open, { id: "karmicDebt", n: k, kind: "plain", extra: `${k}/${single(k)}: ${KARMIC_HI[k].short} — ${KARMIC_HI[k].kya}` })}>
                <b>{k}/{single(k)}</b> — {KARMIC_HI[k].short} <span className="nm-tap-hint">Guide ›</span>
              </span>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <div className="dash-card-head"><div><h2>Your affirmations and action plan</h2><p className="muted small">Based on your Life Path {c.lifePath}{c.mulank !== single(c.lifePath) ? ` and Mulank ${c.mulank}` : ""} — what to work on and what to do every day</p></div></div>
        <h4 className="nm-plan-title">Life Path {c.lifePath} — {numHi(c.lifePath).naam}</h4>
        <PlanBlock n={c.lifePath} />
        {c.mulank !== single(c.lifePath) && (
          <>
            <h4 className="nm-plan-title">Mulank {c.mulank} — {numHi(c.mulank).naam}</h4>
            <PlanBlock n={c.mulank} />
          </>
        )}
      </section>
    </>
  );
}

function CyclesTab({ d }: { d: Dob }) {
  const today = new Date();
  const [year, setYear] = useState(today.getFullYear());
  const py = personalYear(d, today.getFullYear());
  const pm = personalMonth(d, today.getFullYear(), today.getMonth() + 1);
  const pd = personalDay(d, today);
  const yearPy = personalYear(d, year);
  // this month's personal days
  const first = new Date(today.getFullYear(), today.getMonth(), 1);
  const daysIn = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // Monday first
  const open = useGuide();
  const Y = today.getFullYear(), M = today.getMonth() + 1, D = today.getDate();
  const pyWork = (y: number) => `Day ${d.day} → ${single(d.day)} + Month ${d.month} → ${single(d.month)} + Year ${y} → ${single(y)} = ${reduceSteps(single(d.day) + single(d.month) + single(y), false)}`;
  const pmWork = (y: number, m: number) => `Personal Year ${personalYear(d, y)} + Month ${m} = ${reduceSteps(personalYear(d, y) + m, false)}`;
  const uy = universalYear(Y), um = universalMonth(Y, M), ud = universalDay(today);
  return (
    <>
      <section className="card">
        <div className="dash-card-head"><div><h2>Today · {fmtDate(today)} <Help id="today" /></h2><p className="muted small">"Personal" numbers are only yours (from your date of birth). "Universal" numbers are the same for everyone. Tap any box to read its full meaning.</p></div></div>
        <div className="nm-cycle-grid">
          <div className="nm-cycle nm-cycle-main nm-tap" {...tap(open, { id: "personalYear", n: py, kind: "cycle", work: pyWork(Y) })}><span>Personal Year</span><b>{py}</b><small>{CYCLE_HI[py].naam}</small></div>
          <div className="nm-cycle nm-cycle-main nm-tap" {...tap(open, { id: "personalMonth", n: pm, kind: "cycle", work: pmWork(Y, M) })}><span>Personal Month</span><b>{pm}</b><small>{CYCLE_HI[pm].naam}</small></div>
          <div className="nm-cycle nm-cycle-main nm-tap" {...tap(open, { id: "personalDay", n: pd, kind: "cycle", work: `Personal Month ${pm} + Date ${D} = ${reduceSteps(pm + D, false)}` })}><span>Personal Day</span><b>{pd}</b><small>{CYCLE_HI[pd].naam}</small></div>
          <div className="nm-cycle nm-tap" {...tap(open, { id: "universalYear", n: uy, kind: "cycle", work: `Year ${reduceSteps(Y, false)}` })}><span>Universal Year</span><b>{uy}</b><small>{CYCLE_HI[uy].naam}</small></div>
          <div className="nm-cycle nm-tap" {...tap(open, { id: "universalMonth", n: um, kind: "cycle", work: `Universal Year ${uy} + Month ${M} = ${reduceSteps(uy + M, false)}` })}><span>Universal Month</span><b>{um}</b><small>{CYCLE_HI[um].naam}</small></div>
          <div className="nm-cycle nm-tap" {...tap(open, { id: "universalDay", n: ud, kind: "cycle", work: `Universal Month ${um} + Date ${D} = ${reduceSteps(um + D, false)}` })}><span>Universal Day</span><b>{ud}</b><small>{CYCLE_HI[ud].naam}</small></div>
        </div>
        <p className="nm-year-text"><b>Personal Year {py} · {CYCLE_HI[py].naam}.</b> {CYCLE_HI[py].text}</p>
      </section>

      <section className="card">
        <div className="dash-card-head">
          <div><h2>Personal Year {yearPy} · {year} <Help id="monthsCal" /></h2><p className="muted small">{CYCLE_HI[yearPy].text}</p></div>
          <div className="nm-stepper">
            <button type="button" className="secondary-button" onClick={() => setYear((y) => y - 1)} aria-label="Previous year">‹</button>
            <span>{year}</span>
            <button type="button" className="secondary-button" onClick={() => setYear((y) => y + 1)} aria-label="Next year">›</button>
          </div>
        </div>
        <div className="nm-months">
          {MONTHS.map((m, i) => {
            const n = personalMonth(d, year, i + 1);
            const now = year === today.getFullYear() && i === today.getMonth();
            return (
              <div key={m} className={now ? "nm-month nm-now nm-tap" : "nm-month nm-tap"} {...tap(open, { id: "personalMonth", n, kind: "cycle", work: pmWork(year, i + 1) })}>
                <span>{m}</span><b>{n}</b><small>{CYCLE_HI[n].naam}</small>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card">
        <div className="dash-card-head"><div><h2>Personal days · {first.toLocaleDateString("en-IN", { month: "long", year: "numeric" })} <Help id="daysCal" /></h2><p className="muted small">Each date with its personal day number</p></div></div>
        <div className="nm-cal">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((w) => <span key={w} className="nm-cal-head">{w}</span>)}
          {Array.from({ length: lead }, (_, i) => <span key={`x${i}`} />)}
          {Array.from({ length: daysIn }, (_, i) => {
            const date = new Date(today.getFullYear(), today.getMonth(), i + 1);
            const n = personalDay(d, date);
            return (
              <div key={i} className={i + 1 === today.getDate() ? "nm-day nm-now nm-tap" : "nm-day nm-tap"} {...tap(open, { id: "personalDay", n, kind: "cycle", work: `Personal Month ${pm} + Date ${i + 1} = ${reduceSteps(pm + i + 1, false)}` })}>
                <small>{i + 1}</small><b>{n}</b>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card">
        <div className="dash-card-head"><div><h2>The 9-year cycle <Help id="nineYear" /></h2><p className="muted small">Your coming years — each year's number and its theme</p></div></div>
        <div className="nm-years">
          {Array.from({ length: 9 }, (_, i) => today.getFullYear() + i).map((y) => {
            const n = personalYear(d, y);
            return (
              <div key={y} className={y === today.getFullYear() ? "nm-yr nm-now nm-tap" : "nm-yr nm-tap"} {...tap(open, { id: "personalYear", n, kind: "cycle", work: pyWork(y) })}>
                <span>{y}</span><b>{n}</b><small>{CYCLE_HI[n].naam}</small>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}

function StagesTab({ d }: { d: Dob }) {
  const age = ageOn(d, new Date());
  const pins = pinnacles(d);
  const periods = periodCycles(d);
  const span = (from: number, to: number | null) => `${d.year + from}${to == null ? " onward" : `–${d.year + to}`} · age ${from}${to == null ? "+" : `–${to}`}`;
  const isNow = (from: number, to: number | null) => age >= from && (to == null || age <= to);
  const open = useGuide();
  return (
    <>
      <section className="card">
        <div className="dash-card-head"><div><h2>The 4 stages of life <Help id="pinnacles" /></h2><p className="muted small">Four life stages: the pinnacle is the opportunity of the stage, the challenge its lesson. You are {age}.</p></div></div>
        <div className="table-wrap">
          <table className="dash-signal-table nm-table">
            <thead><tr><th>Stage</th><th>Years</th><th className="num-cell">Chance no.</th><th>Opportunity (pinnacle)</th><th className="num-cell">Lesson no.</th><th>Challenge</th></tr></thead>
            <tbody>
              {pins.map((p, i) => (
                <tr key={i} className={isNow(p.fromAge, p.toAge) ? "nm-row-now" : ""}>
                  <td>{i + 1}{isNow(p.fromAge, p.toAge) && <span className="nm-tag">now</span>}</td>
                  <td>{span(p.fromAge, p.toAge)}</td>
                  <td className="num-cell"><button type="button" className="nm-numbtn" onClick={() => open({ id: "pinnacle", n: p.n, work: `${span(p.fromAge, p.toAge)}` })}>{p.n}</button></td>
                  <td>{numHi(p.n).naam}</td>
                  <td className="num-cell"><button type="button" className="nm-numbtn" onClick={() => open({ id: "challenge", n: p.challenge, kind: "plain", extra: `Challenge ${p.challenge}: ${CHALLENGE_HI[p.challenge]}.` })}>{p.challenge}</button></td>
                  <td>{CHALLENGE_HI[p.challenge]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card">
        <div className="dash-card-head"><div><h2>The 3 long periods of life <Help id="periods" /></h2><p className="muted small">Youth, middle years and later years — from your birth month, day and year</p></div></div>
        <div className="nm-tiles">
          {periods.map((p) => (
            <div key={p.label} className={isNow(p.fromAge, p.toAge) ? "nm-tile nm-now nm-tap" : "nm-tile nm-tap"} {...tap(open, { id: "periods", n: p.n, work: `${p.label}: ${span(p.fromAge, p.toAge)}` })}>
              <span className="nm-tile-label">{p.label}{isNow(p.fromAge, p.toAge) ? " · now" : ""}</span>
              <div className="nm-tile-row"><b className="nm-num">{p.n}</b><div><span className="nm-word">{numHi(p.n).naam}</span><small className="muted">{span(p.fromAge, p.toAge)}</small></div></div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function LoShuTab({ d }: { d: Dob }) {
  const g = loShu(d);
  const c = coreNumbers(d);
  const missing = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => g[n] === 0);
  const repeated = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => g[n] > 1);
  const open = useGuide();
  const cellNote = (n: number) => g[n] === 0
    ? `Number ${n} is not in your date of birth — this is a quality you can build with practice.`
    : g[n] === 1 ? `Number ${n} appears once — this quality is balanced in you.`
    : g[n] === 2 ? `Number ${n} appears twice — this quality is strong in you.`
    : `Number ${n} appears ${g[n]} times — this quality is very strong; too much of it can also cause problems, so keep a balance.`;
  return (
    <section className="card">
      <div className="dash-card-head">
        <div><h2>Lo Shu grid <Help id="loshu" /></h2><p className="muted small">The digits of your date of birth (plus Mulank {c.mulank} and Bhagyank {c.bhagyank}) in a 3×3 grid — tap any box</p></div>
      </div>
      <div className="nm-loshu-wrap">
        <div className="nm-loshu">
          {LOSHU_LAYOUT.flat().map((n) => (
            <div key={n} className={g[n] ? "nm-cell nm-tap" : "nm-cell nm-empty nm-tap"} {...tap(open, { id: "loshuCell", n, extra: cellNote(n) })}>
              <small>{n}</small>
              <b>{g[n] ? String(n).repeat(g[n]) : "—"}</b>
            </div>
          ))}
        </div>
        <div className="nm-loshu-info">
          <div className="nm-facts">
            <div><span className="muted small">Missing numbers (weaker qualities)</span><b>{missing.length ? missing.join(", ") : "none"}</b></div>
            <div><span className="muted small">Repeated numbers (strong qualities)</span><b>{repeated.length ? repeated.map((n) => `${n}×${g[n]}`).join(", ") : "none"}</b></div>
          </div>
          <p className="muted small nm-planes-head">Lines in the grid (planes) <Help id="planes" /></p>
          <ul className="nm-planes">
            {LOSHU_PLANES.map((p) => {
              const full = p.nums.every((n) => g[n] > 0);
              const none = p.nums.every((n) => g[n] === 0);
              return (
                <li key={p.name} className={full ? "nm-plane-full" : none ? "nm-plane-none" : ""}>
                  <b>{p.name}</b> <span className="muted">{p.nums.join("-")}</span>
                  <span className="nm-plane-state">{full ? "full" : none ? "empty" : "partial"}</span>
                  <small className="muted">{p.meaning}</small>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <LoShuExplain d={d} g={g} mulank={c.mulank} bhagyank={c.bhagyank} missing={missing} repeated={repeated} />
    </section>
  );
}

const LOSHU_HI: Record<number, string> = {
  1: "speaking up, expressing yourself",
  2: "understanding, feelings, sensing others",
  3: "memory, thinking, creativity",
  4: "planning, order, hard work",
  5: "balance, a steady mind, courage",
  6: "home, family, responsibility",
  7: "learning, luck, inner wisdom",
  8: "handling money, detail, patience",
  9: "energy, courage, helping others",
};

function LoShuExplain({ d, g, mulank, bhagyank, missing, repeated }: {
  d: Dob; g: number[]; mulank: number; bhagyank: number; missing: number[]; repeated: number[];
}) {
  const dd = String(d.day).padStart(2, "0"), mm = String(d.month).padStart(2, "0");
  const digits = `${dd}${mm}${d.year}`.split("").filter((x) => x !== "0");
  const addMulank = d.day > 9 && d.day % 10 !== 0;
  return (
    <div className="nm-explain">
      <h3>What is the Lo Shu grid and what is it for?</h3>
      <p className="nm-explain-lead">
        Lo Shu is an old 3×3 "magic square" that came from China and is widely used in India. Its special feature: add the
        three numbers in any line — across, down or diagonal — and you always get <b>15</b>. In numerology we place the digits
        of your date of birth in it, so you can see at a glance <b>which qualities are strong in you and which are weak</b>.
      </p>
      <div className="nm-explain-grid">
        <div>
          <h4>What it is used for</h4>
          <ul>
            <li>Finding your <b>strengths</b> — the filled boxes.</li>
            <li>Finding your <b>weak spots</b> — the empty boxes you can work on.</li>
            <li>Help in choosing work — for example, strong 4 and 8 suit planning and money work.</li>
            <li>Understanding your trading habits — for example, a missing 5 means less balance, so always fix your stop-loss and position size.</li>
          </ul>
        </div>
        <div>
          <h4>For beginners</h4>
          <ul>
            <li>The small number in the corner of each box is that box's <b>fixed number</b>. The big number shows <b>how many times</b> it appears in your date.</li>
            <li><b>—</b> means empty: that digit is not in your date of birth.</li>
            <li>There is no box for 0, so zeros are skipped.</li>
            <li>This is only for understanding your nature and habits — it does not predict the future or the market.</li>
          </ul>
        </div>
      </div>
      <h4 className="nm-explain-sub">How your grid was made — step by step</h4>
      <ol className="nm-steps">
        <li><b>The grid:</b> 9 boxes, each with a fixed number (top 4-9-2, middle 3-5-7, bottom 8-1-6). Each number stands for a quality.</li>
        <li><b>Your digits:</b> the digits of {dd}-{mm}-{d.year} (without zeros) are <b>{digits.join(", ")}</b>. We also add your Bhagyank <b>{bhagyank}</b>{addMulank ? <> and Mulank <b>{mulank}</b></> : null}.</li>
        <li><b>Placing:</b> each digit goes into its own box. A digit that appears twice is written twice in its box (like 99).</li>
        <li><b>Reading:</b> a number in a box = you have that quality. Many times = very strong (sometimes too strong). Empty (—) = a quality to build with practice.</li>
        <li><b>Lines:</b> if all three boxes of a line are filled, you are naturally good at that area (it shows "full" on the right).</li>
      </ol>
      <div className="nm-explain-grid">
        <div>
          <h4>Strong in you</h4>
          <ul>{[1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => g[n] > 0).map((n) => (
            <li key={n}><b>{String(n).repeat(g[n])}</b> — {LOSHU_HI[n]}{g[n] > 2 ? " (very strong — keep a balance)" : ""}</li>
          ))}</ul>
        </div>
        <div>
          <h4>Weaker in you (empty boxes)</h4>
          {missing.length ? <ul>{missing.map((n) => <li key={n}><b>{n}</b> — {LOSHU_HI[n]}</li>)}</ul> : <p className="muted">No empty boxes — every quality is present.</p>}
        </div>
      </div>
      <p className="muted small">In short: {repeated.length ? `you are strongest in ${repeated.map((n) => LOSHU_HI[n].split(",")[0]).join(" and ")}. ` : ""}{missing.length ? `Slowly build the habits of your missing numbers (${missing.join(", ")}) with practice.` : ""} Tap any box to read its full meaning.</p>
    </div>
  );
}

function MatchTab({ d, name, sys, name2, dob2, setName2, setDob2 }: {
  d: Dob; name: string; sys: LetterSystem; name2: string; dob2: string; setName2: (v: string) => void; setDob2: (v: string) => void;
}) {
  const d2 = parseDob(dob2);
  const a = coreNumbers(d), b = d2 ? coreNumbers(d2) : null;
  const n1 = nameNumbers(name, sys), n2 = nameNumbers(name2, sys);
  const rows = b ? [
    { label: "Life Path", x: a.lifePath, y: b.lifePath },
    { label: "Mulank", x: a.mulank, y: b.mulank },
    { label: "Bhagyank", x: a.bhagyank, y: b.bhagyank },
    ...(n1 && n2 ? [{ label: "Destiny", x: n1.destiny, y: n2.destiny }] : []),
  ] : [];
  return (
    <section className="card">
      <div className="dash-card-head"><div><h2>Match two people <Help id="match" /></h2><p className="muted small">Whether two people's numbers are friendly, neutral or clashing — the traditional way</p></div></div>
      <div className="nm-inputs">
        <label className="nm-field"><span>Other person's name (optional)</span><input value={name2} onChange={(e) => setName2(e.target.value)} placeholder="Full name" /></label>
        <label className="nm-field"><span>Their date of birth</span><input type="date" value={dob2} onChange={(e) => setDob2(e.target.value)} /></label>
      </div>
      {!b ? <p className="muted dash-empty">Enter the other person's date of birth.</p> : (
        <div className="table-wrap">
          <table className="dash-signal-table nm-table">
            <thead><tr><th>Number</th><th className="num-cell">You</th><th className="num-cell">Them</th><th>Match</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const m = pairMatch(r.x, r.y);
                return (
                  <tr key={r.label}>
                    <td>{r.label}</td><td className="num-cell"><b>{r.x}</b></td><td className="num-cell"><b>{r.y}</b></td>
                    <td><span className={`nm-match nm-match-${m}`}>{MATCH_HI[m]}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function NumerologyPage() {
  const [s, setS] = useState<Saved>(readSaved);
  useEffect(() => { try { localStorage.setItem(STORE, JSON.stringify(s)); } catch { /* storage blocked */ } }, [s]);
  const set = <K extends keyof Saved>(k: K, v: Saved[K]) => setS((cur) => ({ ...cur, [k]: v }));
  const d = parseDob(s.dob);
  const core = d ? coreNumbers(d) : null;
  const [printing, setPrinting] = useState(false);
  const donePrinting = useCallback(() => setPrinting(false), []);
  return (
    <GuideProvider>
    <div className="page numero-page">
      <PageHero
        tone="astro"
        eyebrow="Numbers · from your date of birth and name"
        title="Numerology"
        subtitle="Enter your name and date of birth to see your numbers, your year and the market, in simple words. Tap any number to see what it means."
        motif={<LoShuMotif />}
      >
        {core && <span className="hero-pill">Life Path {core.lifePath} · Personal Year {personalYear(d!, new Date().getFullYear())}</span>}
        <span className="hero-pill hero-pill-soft">Saved on this device only</span>
      </PageHero>

      <StartGuide />

      <section className="card nm-input-card">
        <div className="nm-inputs">
          <label className="nm-field"><span>Your full name</span><input value={s.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Ravi Kumar Sharma" autoComplete="off" /></label>
          <label className="nm-field"><span>Date of birth</span><input type="date" value={s.dob} onChange={(e) => set("dob", e.target.value)} /></label>
        </div>
        {d && (
          <div className="nm-export">
            <button type="button" className="primary-button" onClick={() => setPrinting(true)} disabled={printing}>Download PDF report</button>
            <span className="muted small">A full report of all your numbers on A4 pages. In the print window choose <b>Save as PDF</b>.</span>
          </div>
        )}
      </section>
      {printing && d && <NumerologyPrint d={d} name={s.name} onDone={donePrinting} />}

      {!d ? (
        <section className="card"><p className="muted dash-empty">Enter your date of birth and your numbers will appear.</p></section>
      ) : (
        <>
          <div className="aw-seg nm-tabs" role="tablist" aria-label="Section">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={s.tab === t.id} className={s.tab === t.id ? "active" : ""} onClick={() => set("tab", t.id)}>{t.label}</button>
            ))}
          </div>
          <p className="nm-tab-intro">{TAB_INTRO[s.tab]}</p>
          {s.tab === "core" && <CoreTab d={d} name={s.name} sys="pythagorean" />}
          {s.tab === "cycles" && <CyclesTab d={d} />}
          {s.tab === "stages" && <StagesTab d={d} />}
          {s.tab === "loshu" && <LoShuTab d={d} />}
          {s.tab === "match" && <MatchTab d={d} name={s.name} sys="pythagorean" name2={s.name2} dob2={s.dob2} setName2={(v) => set("name2", v)} setDob2={(v) => set("dob2", v)} />}
          {s.tab === "market" && <MarketTab d={d} />}
        </>
      )}

      <p className="muted small aw-foot">
        Numerology is a tradition, not a science: read it for reflection and fun. Master numbers 11, 22 and 33 are kept
        where the tradition keeps them; personal cycles always run 1–9. Not investment advice.
      </p>
    </div>
    </GuideProvider>
  );
}
