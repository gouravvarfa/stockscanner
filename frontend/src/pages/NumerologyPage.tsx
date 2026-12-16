import { useEffect, useState } from "react";
import { PageHero } from "../components/PageHero";
import { MarketTab } from "./numerology/MarketTab";
import {
  CHALLENGE_MEANING, KARMIC_DEBT_MEANING, LOSHU_LAYOUT, LOSHU_PLANES, LUCKY, NUMBER_MEANING, PLANET, YEAR_MEANING,
  ageOn, coreNumbers, loShu, nameNumbers, pairMatch, parseDob, periodCycles, personalDay, personalMonth, personalYear,
  pinnacles, reduce, universalDay, universalMonth, universalYear,
  type Dob, type LetterSystem,
} from "./numerology/numerology";

/**
 * Numerology (2026-12-16, owner: "personal year, personal month, or kya kya rehta hai ... ek bar banao poora").
 * One page: core numbers (date of birth and name), personal / universal cycles, life stages, the Lo Shu grid, a
 * two-person match and stock numbers from the NSE listing date. Inputs stay on this device only.
 */

type Tab = "core" | "cycles" | "stages" | "loshu" | "match" | "market";
const TABS: { id: Tab; label: string }[] = [
  { id: "core", label: "Core numbers" },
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

function NumTile({ label, n, sub, note }: { label: string; n: number | null; sub?: string; note?: string }) {
  const m = n != null ? NUMBER_MEANING[n] : null;
  return (
    <div className="nm-tile">
      <span className="nm-tile-label">{label}</span>
      <div className="nm-tile-row">
        <b className="nm-num">{n ?? "—"}</b>
        <div>
          <span className="nm-word">{m?.word ?? "Add the name"}</span>
          {sub && <small className="muted">{sub}</small>}
        </div>
      </div>
      {m && <p className="nm-text">{m.text}</p>}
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
  return (
    <>
      <section className="card">
        <div className="dash-card-head"><div><h2>From the date of birth</h2><p className="muted small">{c.lifePathWork}</p></div></div>
        <div className="nm-tiles">
          <NumTile label="Life Path" n={c.lifePath} sub="the main number: your life's direction" />
          <NumTile label="Birthday" n={c.birthday} sub="a natural talent" />
          <NumTile label="Attitude" n={c.attitude} sub="first impression (day + month)" />
        </div>
      </section>

      <section className="card">
        <div className="dash-card-head">
          <div>
            <h2>From the name</h2>
            <p className="muted small">{sys === "chaldean" ? "Chaldean letters (1-8, used widely in India)" : "Pythagorean letters (A=1 … I=9, J=1 …)"} · use the name you are known by</p>
          </div>
        </div>
        <div className="nm-tiles">
          <NumTile label="Destiny / Expression" n={nn?.destiny ?? null} sub={nn ? `all letters: ${nn.total}` : undefined} />
          <NumTile label="Soul Urge" n={nn?.soulUrge ?? null} sub="vowels: what you want inside" />
          <NumTile label="Personality" n={nn?.personality ?? null} sub="consonants: how others see you" />
          <NumTile label="Maturity" n={maturity} sub="Life Path + Destiny: the later years" />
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
            <div><span className="muted small">Hidden passion (most frequent)</span><b>{nn.hiddenPassion.join(", ")}</b></div>
            <div><span className="muted small">Karmic lessons (missing in the name)</span><b>{nn.karmicLessons.length ? nn.karmicLessons.join(", ") : "none"}</b></div>
          </div>
        )}
      </section>

      <section className="card">
        <div className="dash-card-head"><div><h2>Mulank &amp; Bhagyank</h2><p className="muted small">The traditional Indian reading, from the date of birth</p></div></div>
        <div className="nm-facts nm-facts-wide">
          <div><span className="muted small">Mulank (birth day)</span><b>{c.mulank} · {PLANET[c.mulank]}</b></div>
          <div><span className="muted small">Bhagyank (full date)</span><b>{c.bhagyank} · {PLANET[c.bhagyank]}</b></div>
          <div><span className="muted small">Lucky days</span><b>{lucky.days}</b></div>
          <div><span className="muted small">Lucky colours</span><b>{lucky.colours}</b></div>
          <div><span className="muted small">Friendly numbers</span><b>{lucky.friends.join(", ")}</b></div>
          <div><span className="muted small">Less friendly</span><b>{lucky.avoid.length ? lucky.avoid.join(", ") : "none"}</b></div>
        </div>
        <p className="muted small nm-pair">
          Mulank {c.mulank} with Bhagyank {c.bhagyank}: <b>{pairMatch(c.mulank, c.bhagyank)}</b> pair
        </p>
        {debts.length > 0 && (
          <div className="nm-debt">
            <b>Karmic debt</b>
            {[...new Set(debts)].map((k) => <span key={k}>{KARMIC_DEBT_MEANING[k]}</span>)}
          </div>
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
  return (
    <>
      <section className="card">
        <div className="dash-card-head"><div><h2>Today · {fmtDate(today)}</h2><p className="muted small">Personal numbers use your birth day and month; universal numbers are the same for everyone</p></div></div>
        <div className="nm-cycle-grid">
          <div className="nm-cycle nm-cycle-main"><span>Personal Year</span><b>{py}</b><small>{YEAR_MEANING[py].theme}</small></div>
          <div className="nm-cycle nm-cycle-main"><span>Personal Month</span><b>{pm}</b><small>{YEAR_MEANING[pm].theme}</small></div>
          <div className="nm-cycle nm-cycle-main"><span>Personal Day</span><b>{pd}</b><small>{YEAR_MEANING[pd].theme}</small></div>
          <div className="nm-cycle"><span>Universal Year</span><b>{universalYear(today.getFullYear())}</b></div>
          <div className="nm-cycle"><span>Universal Month</span><b>{universalMonth(today.getFullYear(), today.getMonth() + 1)}</b></div>
          <div className="nm-cycle"><span>Universal Day</span><b>{universalDay(today)}</b></div>
        </div>
        <p className="nm-year-text"><b>Personal Year {py} · {YEAR_MEANING[py].theme}.</b> {YEAR_MEANING[py].text}</p>
      </section>

      <section className="card">
        <div className="dash-card-head">
          <div><h2>Personal Year {yearPy} · {year}</h2><p className="muted small">{YEAR_MEANING[yearPy].text}</p></div>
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
              <div key={m} className={now ? "nm-month nm-now" : "nm-month"}>
                <span>{m}</span><b>{n}</b><small>{YEAR_MEANING[n].theme}</small>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card">
        <div className="dash-card-head"><div><h2>Personal days · {first.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</h2><p className="muted small">Each date with its personal day number</p></div></div>
        <div className="nm-cal">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((w) => <span key={w} className="nm-cal-head">{w}</span>)}
          {Array.from({ length: lead }, (_, i) => <span key={`x${i}`} />)}
          {Array.from({ length: daysIn }, (_, i) => {
            const date = new Date(today.getFullYear(), today.getMonth(), i + 1);
            const n = personalDay(d, date);
            return (
              <div key={i} className={i + 1 === today.getDate() ? "nm-day nm-now" : "nm-day"} title={YEAR_MEANING[n].theme}>
                <small>{i + 1}</small><b>{n}</b>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card">
        <div className="dash-card-head"><div><h2>The 9-year cycle</h2><p className="muted small">Your coming personal years</p></div></div>
        <div className="nm-years">
          {Array.from({ length: 9 }, (_, i) => today.getFullYear() + i).map((y) => {
            const n = personalYear(d, y);
            return (
              <div key={y} className={y === today.getFullYear() ? "nm-yr nm-now" : "nm-yr"}>
                <span>{y}</span><b>{n}</b><small>{YEAR_MEANING[n].theme}</small>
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
  return (
    <>
      <section className="card">
        <div className="dash-card-head"><div><h2>Pinnacles &amp; challenges</h2><p className="muted small">Four life stages: the pinnacle is the opportunity of the stage, the challenge its lesson. You are {age}.</p></div></div>
        <div className="table-wrap">
          <table className="dash-signal-table nm-table">
            <thead><tr><th>Stage</th><th>Years</th><th className="num-cell">Pinnacle</th><th>Opportunity</th><th className="num-cell">Challenge</th><th>Lesson</th></tr></thead>
            <tbody>
              {pins.map((p, i) => (
                <tr key={i} className={isNow(p.fromAge, p.toAge) ? "nm-row-now" : ""}>
                  <td>{i + 1}{isNow(p.fromAge, p.toAge) && <span className="nm-tag">now</span>}</td>
                  <td>{span(p.fromAge, p.toAge)}</td>
                  <td className="num-cell"><b>{p.n}</b></td>
                  <td>{NUMBER_MEANING[p.n].word}</td>
                  <td className="num-cell"><b>{p.challenge}</b></td>
                  <td>{CHALLENGE_MEANING[p.challenge]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card">
        <div className="dash-card-head"><div><h2>Period cycles</h2><p className="muted small">Three long periods: from the birth month, day and year</p></div></div>
        <div className="nm-tiles">
          {periods.map((p) => (
            <div key={p.label} className={isNow(p.fromAge, p.toAge) ? "nm-tile nm-now" : "nm-tile"}>
              <span className="nm-tile-label">{p.label}{isNow(p.fromAge, p.toAge) ? " · now" : ""}</span>
              <div className="nm-tile-row"><b className="nm-num">{p.n}</b><div><span className="nm-word">{NUMBER_MEANING[p.n].word}</span><small className="muted">{span(p.fromAge, p.toAge)}</small></div></div>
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
  return (
    <section className="card">
      <div className="dash-card-head">
        <div><h2>Lo Shu grid</h2><p className="muted small">The date-of-birth digits, plus Mulank {c.mulank} and Bhagyank {c.bhagyank}, placed on the 4-9-2 / 3-5-7 / 8-1-6 square</p></div>
      </div>
      <div className="nm-loshu-wrap">
        <div className="nm-loshu">
          {LOSHU_LAYOUT.flat().map((n) => (
            <div key={n} className={g[n] ? "nm-cell" : "nm-cell nm-empty"}>
              <small>{n}</small>
              <b>{g[n] ? String(n).repeat(g[n]) : "—"}</b>
            </div>
          ))}
        </div>
        <div className="nm-loshu-info">
          <div className="nm-facts">
            <div><span className="muted small">Missing numbers</span><b>{missing.length ? missing.join(", ") : "none"}</b></div>
            <div><span className="muted small">Repeated numbers</span><b>{repeated.length ? repeated.map((n) => `${n}×${g[n]}`).join(", ") : "none"}</b></div>
          </div>
          <ul className="nm-planes">
            {LOSHU_PLANES.map((p) => {
              const full = p.nums.every((n) => g[n] > 0);
              const none = p.nums.every((n) => g[n] === 0);
              return (
                <li key={p.name} className={full ? "nm-plane-full" : none ? "nm-plane-none" : ""}>
                  <b>{p.name}</b> <span className="muted">{p.nums.join("-")}</span>
                  <span className="nm-plane-state">{full ? "complete" : none ? "empty" : "partial"}</span>
                  <small className="muted">{p.meaning}</small>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </section>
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
      <div className="dash-card-head"><div><h2>Match two people</h2><p className="muted small">The traditional friendly / neutral / challenging reading of each pair of numbers</p></div></div>
      <div className="nm-inputs">
        <label className="nm-field"><span>Other person's name (optional)</span><input value={name2} onChange={(e) => setName2(e.target.value)} placeholder="Full name" /></label>
        <label className="nm-field"><span>Date of birth</span><input type="date" value={dob2} onChange={(e) => setDob2(e.target.value)} /></label>
      </div>
      {!b ? <p className="muted dash-empty">Enter the other person's date of birth.</p> : (
        <div className="table-wrap">
          <table className="dash-signal-table nm-table">
            <thead><tr><th>Number</th><th className="num-cell">You</th><th className="num-cell">Them</th><th>Reading</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const m = pairMatch(r.x, r.y);
                return (
                  <tr key={r.label}>
                    <td>{r.label}</td><td className="num-cell"><b>{r.x}</b></td><td className="num-cell"><b>{r.y}</b></td>
                    <td><span className={`nm-match nm-match-${m}`}>{m}</span></td>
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
  return (
    <div className="page numero-page">
      <PageHero
        tone="astro"
        eyebrow="Numbers · from the date of birth and the name"
        title="Numerology"
        subtitle="Life Path, Destiny, Soul Urge, Personal Year, Month and Day, life stages, the Lo Shu grid, matching, and the market: Nifty numbers, every number tested on 20 years of NSE data, and the numbers of today's scanner stocks."
        motif={<LoShuMotif />}
      >
        {core && <span className="hero-pill">Life Path {core.lifePath} · Personal Year {personalYear(d!, new Date().getFullYear())}</span>}
        <span className="hero-pill hero-pill-soft">Saved on this device only</span>
      </PageHero>

      <section className="card nm-input-card">
        <div className="nm-inputs">
          <label className="nm-field"><span>Full name</span><input value={s.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Ravi Kumar Sharma" autoComplete="off" /></label>
          <label className="nm-field"><span>Date of birth</span><input type="date" value={s.dob} onChange={(e) => set("dob", e.target.value)} /></label>
          <div className="nm-field">
            <span>Letter system</span>
            <div className="aw-seg nm-sys" role="tablist" aria-label="Letter system">
              <button type="button" role="tab" aria-selected={s.sys === "pythagorean"} className={s.sys === "pythagorean" ? "active" : ""} onClick={() => set("sys", "pythagorean")}>Pythagorean</button>
              <button type="button" role="tab" aria-selected={s.sys === "chaldean"} className={s.sys === "chaldean" ? "active" : ""} onClick={() => set("sys", "chaldean")}>Chaldean</button>
            </div>
          </div>
        </div>
      </section>

      {!d ? (
        <section className="card"><p className="muted dash-empty">Enter a date of birth to see the numbers.</p></section>
      ) : (
        <>
          <div className="aw-seg nm-tabs" role="tablist" aria-label="Section">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={s.tab === t.id} className={s.tab === t.id ? "active" : ""} onClick={() => set("tab", t.id)}>{t.label}</button>
            ))}
          </div>
          {s.tab === "core" && <CoreTab d={d} name={s.name} sys={s.sys} />}
          {s.tab === "cycles" && <CyclesTab d={d} />}
          {s.tab === "stages" && <StagesTab d={d} />}
          {s.tab === "loshu" && <LoShuTab d={d} />}
          {s.tab === "match" && <MatchTab d={d} name={s.name} sys={s.sys} name2={s.name2} dob2={s.dob2} setName2={(v) => set("name2", v)} setDob2={(v) => set("dob2", v)} />}
          {s.tab === "market" && <MarketTab d={d} />}
        </>
      )}

      <p className="muted small aw-foot">
        Numerology is a tradition, not a science: read it for reflection and fun. Master numbers 11, 22 and 33 are kept
        where the tradition keeps them; personal cycles always run 1–9. Not investment advice.
      </p>
    </div>
  );
}
