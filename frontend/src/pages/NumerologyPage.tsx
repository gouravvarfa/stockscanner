import { useEffect, useState } from "react";
import { PageHero } from "../components/PageHero";
import { MarketTab } from "./numerology/MarketTab";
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
  { id: "core", label: "Mere numbers" },
  { id: "cycles", label: "Saal · mahina · din" },
  { id: "stages", label: "Zindagi ke daur" },
  { id: "loshu", label: "Lo Shu grid" },
  { id: "match", label: "Jodi match" },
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
    role: "button" as const, tabIndex: 0, title: "Touch karein — guide khulegi",
    onClick: () => open(g),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(g); } },
  };
}

const numHi = (n: number) => NUMBER_HI[n] ?? NUMBER_HI[single(n)];
const CHALLENGE_HI: Record<number, string> = {
  0: "koi ek bada sabak nahi — sab gun thode-thode seekhne hain",
  1: "apne liye khade hona, doosron par kam nirbhar rehna",
  2: "zyada bhavuk na hona, chhoti baaton ko dil par na lena",
  3: "apni baat khul kar kehna, energy ek jagah lagana",
  4: "dhairya aur niyam se kaam karna, shortcut se bachna",
  5: "aazadi aur zimmedari me balance, jaldbaazi se bachna",
  6: "har kisi ki zimmedari khud na uthana, 'na' kehna seekhna",
  7: "bharosa karna, akelepan aur shak se bachna",
  8: "paise aur power ka sahi istemal, laalach se bachna",
};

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
          <span className="nm-word">{m?.naam ?? "Upar naam likhein"}</span>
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
        <div className="dash-card-head"><div><h2>Janam tithi se nikle numbers <Help id="dob" /></h2><p className="muted small">{c.lifePathWork}</p></div></div>
        <div className="nm-tiles">
          <NumTile help="lifePath" work={c.lifePathWork} label="Life Path" n={c.lifePath} sub="sabse zaroori number — zindagi ki disha" />
          <NumTile help="birthday" work={`Tareekh ${reduceSteps(d.day)}`} label="Birthday" n={c.birthday} sub="janam se mila hunar" />
          <NumTile help="attitude" work={`Tareekh ${d.day} + Mahina ${d.month} = ${reduceSteps(d.day + d.month)}`} label="Attitude" n={c.attitude} sub="log pehli baar me aapko kaisa dekhte hain" />
        </div>
      </section>

      <section className="card">
        <div className="dash-card-head">
          <div>
            <h2>Naam se nikle numbers <Help id="name" /></h2>
            <p className="muted small">Har letter ka number: A=1 … I=9, phir J=1 se dobara · wahi naam likhein jisse log aapko jaante hain</p>
          </div>
        </div>
        <div className="nm-tiles">
          <NumTile help="destiny" work={nn ? letterWork(nn.letters) : undefined} label="Destiny / Expression" n={nn?.destiny ?? null} sub={nn ? `saare letters ka total: ${nn.total}` : undefined} />
          <NumTile help="soulUrge" work={nn ? `Vowels: ${letterWork(nn.letters.filter((l) => l.vowel))}` : undefined} label="Soul Urge" n={nn?.soulUrge ?? null} sub="dil se kya chahte ho (vowels se)" />
          <NumTile help="personality" work={nn ? `Consonants: ${letterWork(nn.letters.filter((l) => !l.vowel))}` : undefined} label="Personality" n={nn?.personality ?? null} sub="bahar se log kaisa dekhte hain" />
          <NumTile help="maturity" work={nn ? `Life Path ${c.lifePath} + Destiny ${nn.destiny} = ${reduceSteps(c.lifePath + nn.destiny)}` : undefined} label="Maturity" n={maturity} sub="40 ke baad ka roop" />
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
            <div><span className="muted small">Sabse zyada aaya number <Help id="hiddenPassion" /></span><b>{nn.hiddenPassion.join(", ")}</b></div>
            <div><span className="muted small">Naam me jo number nahi (sabak) <Help id="karmicLessons" /></span><b>{nn.karmicLessons.length ? nn.karmicLessons.join(", ") : "koi nahi"}</b></div>
          </div>
        )}
      </section>

      <section className="card">
        <div className="dash-card-head"><div><h2>Mulank &amp; Bhagyank <Help id="mulank" /></h2><p className="muted small">Bharat me sabse zyada dekhe jaane wale do number — janam tithi se</p></div></div>
        <div className="nm-facts nm-facts-wide">
          <div className="nm-tap" {...tap(open, { id: "mulank", n: c.mulank, work: `Mulank = tareekh ${reduceSteps(d.day, false)}` })}><span className="muted small">Mulank (janam ki tareekh) <span className="nm-tap-hint">Guide ›</span></span><b>{c.mulank} · {PLANET[c.mulank]}</b></div>
          <div className="nm-tap" {...tap(open, { id: "mulank", n: c.bhagyank, work: `Bhagyank = ${digits.join("+")} = ${reduceSteps(bhagSum, false)}` })}><span className="muted small">Bhagyank (poori date) <span className="nm-tap-hint">Guide ›</span></span><b>{c.bhagyank} · {PLANET[c.bhagyank]}</b></div>
          <div><span className="muted small">Shubh din</span><b>{lucky.days}</b></div>
          <div><span className="muted small">Shubh rang</span><b>{lucky.colours}</b></div>
          <div><span className="muted small">Dost numbers</span><b>{lucky.friends.join(", ")}</b></div>
          <div><span className="muted small">Kam mel wale numbers</span><b>{lucky.avoid.length ? lucky.avoid.join(", ") : "koi nahi"}</b></div>
        </div>
        <p className="muted small nm-pair">
          Mulank {c.mulank} aur Bhagyank {c.bhagyank} ki jodi: <b>{MATCH_HI[pairMatch(c.mulank, c.bhagyank)]}</b>
        </p>
        {debts.length > 0 && (
          <div className="nm-debt">
            <b>Karmic debt (purana karz) <Help id="karmicDebt" /></b>
            {[...new Set(debts)].map((k) => (
              <span key={k} className="nm-tap" {...tap(open, { id: "karmicDebt", n: k, kind: "plain", extra: `${k}/${single(k)}: ${KARMIC_HI[k].short} — ${KARMIC_HI[k].kya}` })}>
                <b>{k}/{single(k)}</b> — {KARMIC_HI[k].short} <span className="nm-tap-hint">Guide ›</span>
              </span>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <div className="dash-card-head"><div><h2>Aapka affirmation aur action plan</h2><p className="muted small">Aapke Life Path {c.lifePath}{c.mulank !== single(c.lifePath) ? `, Mulank ${c.mulank}` : ""} ke hisaab se — kis baat par kaam karna hai aur roz kya karna hai</p></div></div>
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
  const pyWork = (y: number) => `Tareekh ${d.day} → ${single(d.day)} + Mahina ${d.month} → ${single(d.month)} + Saal ${y} → ${single(y)} = ${reduceSteps(single(d.day) + single(d.month) + single(y), false)}`;
  const pmWork = (y: number, m: number) => `Personal Year ${personalYear(d, y)} + Mahina ${m} = ${reduceSteps(personalYear(d, y) + m, false)}`;
  const uy = universalYear(Y), um = universalMonth(Y, M), ud = universalDay(today);
  return (
    <>
      <section className="card">
        <div className="dash-card-head"><div><h2>Aaj · {fmtDate(today)} <Help id="today" /></h2><p className="muted small">"Personal" wale sirf aapke hain (aapki janam tithi se). "Universal" wale sabke liye ek jaise hain. Kisi bhi box ko touch karke poora matlab padhein.</p></div></div>
        <div className="nm-cycle-grid">
          <div className="nm-cycle nm-cycle-main nm-tap" {...tap(open, { id: "personalYear", n: py, kind: "cycle", work: pyWork(Y) })}><span>Personal Year</span><b>{py}</b><small>{CYCLE_HI[py].naam}</small></div>
          <div className="nm-cycle nm-cycle-main nm-tap" {...tap(open, { id: "personalMonth", n: pm, kind: "cycle", work: pmWork(Y, M) })}><span>Personal Month</span><b>{pm}</b><small>{CYCLE_HI[pm].naam}</small></div>
          <div className="nm-cycle nm-cycle-main nm-tap" {...tap(open, { id: "personalDay", n: pd, kind: "cycle", work: `Personal Month ${pm} + Tareekh ${D} = ${reduceSteps(pm + D, false)}` })}><span>Personal Day</span><b>{pd}</b><small>{CYCLE_HI[pd].naam}</small></div>
          <div className="nm-cycle nm-tap" {...tap(open, { id: "universalYear", n: uy, kind: "cycle", work: `Saal ${reduceSteps(Y, false)}` })}><span>Universal Year</span><b>{uy}</b><small>{CYCLE_HI[uy].naam}</small></div>
          <div className="nm-cycle nm-tap" {...tap(open, { id: "universalMonth", n: um, kind: "cycle", work: `Universal Year ${uy} + Mahina ${M} = ${reduceSteps(uy + M, false)}` })}><span>Universal Month</span><b>{um}</b><small>{CYCLE_HI[um].naam}</small></div>
          <div className="nm-cycle nm-tap" {...tap(open, { id: "universalDay", n: ud, kind: "cycle", work: `Universal Month ${um} + Tareekh ${D} = ${reduceSteps(um + D, false)}` })}><span>Universal Day</span><b>{ud}</b><small>{CYCLE_HI[ud].naam}</small></div>
        </div>
        <p className="nm-year-text"><b>Personal Year {py} · {CYCLE_HI[py].naam}.</b> {CYCLE_HI[py].text}</p>
      </section>

      <section className="card">
        <div className="dash-card-head">
          <div><h2>Personal Year {yearPy} · {year} <Help id="monthsCal" /></h2><p className="muted small">{CYCLE_HI[yearPy].text}</p></div>
          <div className="nm-stepper">
            <button type="button" className="secondary-button" onClick={() => setYear((y) => y - 1)} aria-label="Pichhla saal">‹</button>
            <span>{year}</span>
            <button type="button" className="secondary-button" onClick={() => setYear((y) => y + 1)} aria-label="Agla saal">›</button>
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
              <div key={i} className={i + 1 === today.getDate() ? "nm-day nm-now nm-tap" : "nm-day nm-tap"} {...tap(open, { id: "personalDay", n, kind: "cycle", work: `Personal Month ${pm} + Tareekh ${i + 1} = ${reduceSteps(pm + i + 1, false)}` })}>
                <small>{i + 1}</small><b>{n}</b>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card">
        <div className="dash-card-head"><div><h2>9 saal ka chakra <Help id="nineYear" /></h2><p className="muted small">Aapke aane wale saal — har saal ka number aur uski theme</p></div></div>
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
        <div className="dash-card-head"><div><h2>Zindagi ke 4 daur <Help id="pinnacles" /></h2><p className="muted small">Four life stages: the pinnacle is the opportunity of the stage, the challenge its lesson. You are {age}.</p></div></div>
        <div className="table-wrap">
          <table className="dash-signal-table nm-table">
            <thead><tr><th>Daur</th><th>Umar</th><th className="num-cell">Mauka no.</th><th>Mauka (pinnacle)</th><th className="num-cell">Sabak no.</th><th>Sabak (challenge)</th></tr></thead>
            <tbody>
              {pins.map((p, i) => (
                <tr key={i} className={isNow(p.fromAge, p.toAge) ? "nm-row-now" : ""}>
                  <td>{i + 1}{isNow(p.fromAge, p.toAge) && <span className="nm-tag">abhi</span>}</td>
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
        <div className="dash-card-head"><div><h2>Zindagi ke 3 lambe hisse <Help id="periods" /></h2><p className="muted small">Jawani, beech ke saal aur baad ke saal — janam ke mahine, tareekh aur saal se</p></div></div>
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
    ? `Number ${n} aapki janam tithi me nahi hai — ye gun aapko mehnat se badhana hai.`
    : g[n] === 1 ? `Number ${n} ek baar hai — ye gun aapme santulit (balanced) hai.`
    : g[n] === 2 ? `Number ${n} do baar hai — ye gun aapme strong hai.`
    : `Number ${n} ${g[n]} baar hai — ye gun bahut zyada hai; kabhi-kabhi zyada hona bhi dikkat deta hai, santulan rakhiye.`;
  return (
    <section className="card">
      <div className="dash-card-head">
        <div><h2>Lo Shu grid <Help id="loshu" /></h2><p className="muted small">Aapki janam tithi ke digits (saath me Mulank {c.mulank} aur Bhagyank {c.bhagyank}) 3×3 khanon me — kisi bhi khane ko touch karein</p></div>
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
            <div><span className="muted small">Khaali numbers (kam gun)</span><b>{missing.length ? missing.join(", ") : "koi nahi"}</b></div>
            <div><span className="muted small">Baar-baar aaye (strong gun)</span><b>{repeated.length ? repeated.map((n) => `${n}×${g[n]}`).join(", ") : "koi nahi"}</b></div>
          </div>
          <p className="muted small nm-planes-head">Grid ki lines (planes) <Help id="planes" /></p>
          <ul className="nm-planes">
            {LOSHU_PLANES.map((p) => {
              const full = p.nums.every((n) => g[n] > 0);
              const none = p.nums.every((n) => g[n] === 0);
              return (
                <li key={p.name} className={full ? "nm-plane-full" : none ? "nm-plane-none" : ""}>
                  <b>{p.name}</b> <span className="muted">{p.nums.join("-")}</span>
                  <span className="nm-plane-state">{full ? "poori" : none ? "khaali" : "aadhi"}</span>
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
  1: "baat-cheet, apni baat rakhna",
  2: "samajh, feeling, doosron ko samajhna",
  3: "yaaddasht, soch, creativity",
  4: "planning, order, mehnat",
  5: "balance, mann ka centre, himmat",
  6: "ghar, parivaar, zimmedari",
  7: "seekhna, kismat, andar ki samajh",
  8: "paisa sambhalna, detail, dhairya",
  9: "energy, hosla, doosron ki madad",
};

function LoShuExplain({ d, g, mulank, bhagyank, missing, repeated }: {
  d: Dob; g: number[]; mulank: number; bhagyank: number; missing: number[]; repeated: number[];
}) {
  const dd = String(d.day).padStart(2, "0"), mm = String(d.month).padStart(2, "0");
  const digits = `${dd}${mm}${d.year}`.split("").filter((x) => x !== "0");
  const addMulank = d.day > 9 && d.day % 10 !== 0;
  return (
    <div className="nm-explain">
      <h3>Lo Shu grid kya hai aur kis kaam aata hai?</h3>
      <p className="nm-explain-lead">
        Lo Shu ek purana 3×3 ka "jaadui square" hai (China se aaya, India me bahut use hota hai). Iski khaasiyat: kisi bhi line ke
        teen number jodo — upar-neeche, aade ya tirchhe — hamesha <b>15</b> aata hai. Numerology me isme aapki janam tithi ke digits
        rakhte hain, aur ek nazar me dikh jaata hai ki <b>aapme kaunse gun zyada hain aur kaunse kam</b>.
      </p>
      <div className="nm-explain-grid">
        <div>
          <h4>Ye kis kaam aata hai</h4>
          <ul>
            <li>Apni <b>taaqat</b> pehchanna — jo khane bhare hain.</li>
            <li>Apni <b>kamzori</b> pehchanna — jo khane khaali hain, unpar kaam karna.</li>
            <li>Kaam/career chunne me madad — jaise 4 aur 8 strong ho to planning aur paise ka kaam.</li>
            <li>Trading me apni aadat samajhna — jaise 5 khaali ho to balance kam, isliye stop-loss aur position size pakka rakhein.</li>
          </ul>
        </div>
        <div>
          <h4>Shuru karne wale dhyan dein</h4>
          <ul>
            <li>Har khane me chhota number (kone me) = us khane ka <b>fix number</b>. Bada number = aapki date me wo <b>kitni baar</b> aaya.</li>
            <li><b>—</b> ka matlab khaali, yaani wo digit aapki date me nahi hai.</li>
            <li>0 ka koi khana nahi hota, isliye 0 ko chhod dete hain.</li>
            <li>Ye sirf soch aur aadat samajhne ke liye hai — bhavishya ya market ka signal nahi.</li>
          </ul>
        </div>
      </div>
      <h4 className="nm-explain-sub">Aapka grid kaise bana — step by step</h4>
      <ol className="nm-steps">
        <li><b>Grid kya hai:</b> 9 khane, har khane ka apna number fix hai (upar 4-9-2, beech 3-5-7, neeche 8-1-6). Har number ek gun (quality) dikhata hai.</li>
        <li><b>Aapke digits:</b> {dd}-{mm}-{d.year} ke digits (0 chhodkar) hain <b>{digits.join(", ")}</b>. Saath me Bhagyank <b>{bhagyank}</b>{addMulank ? <> aur Mulank <b>{mulank}</b></> : null} bhi jodte hain.</li>
        <li><b>Rakhna:</b> har digit apne khane me jaata hai. Jo digit 2 baar aaya, uske khane me 2 baar likha jaata hai (jaise 99).</li>
        <li><b>Padhna:</b> khane me number hai = wo gun aapme hai. Kai baar hai = bahut strong (kabhi zyada bhi). Khaali (—) = wo gun aapko mehnat se badhana hai.</li>
        <li><b>Lines:</b> ek line ke teeno khane bhare = us cheez me aap naturally achhe ho (dahine taraf "poori" likha aata hai).</li>
      </ol>
      <div className="nm-explain-grid">
        <div>
          <h4>Aapme strong</h4>
          <ul>{[1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => g[n] > 0).map((n) => (
            <li key={n}><b>{String(n).repeat(g[n])}</b> — {LOSHU_HI[n]}{g[n] > 2 ? " (bahut zyada, santulan rakhein)" : ""}</li>
          ))}</ul>
        </div>
        <div>
          <h4>Aapme kam (khaali khane)</h4>
          {missing.length ? <ul>{missing.map((n) => <li key={n}><b>{n}</b> — {LOSHU_HI[n]}</li>)}</ul> : <p className="muted">Koi khana khaali nahi — sab gun maujood.</p>}
        </div>
      </div>
      <p className="muted small">Saar: {repeated.length ? `sabse zyada ${repeated.map((n) => LOSHU_HI[n].split(",")[0]).join(" aur ")} par aapki pakad hai. ` : ""}{missing.length ? `Khaali numbers (${missing.join(", ")}) wali aadatein dhire-dhire practice se badhayein.` : ""} Kisi bhi khane ko touch karke uska poora matlab padhein.</p>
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
      <div className="dash-card-head"><div><h2>Do logon ka match <Help id="match" /></h2><p className="muted small">Dono ke numbers dost hain, theek hain ya takraate hain — paramparik tareeke se</p></div></div>
      <div className="nm-inputs">
        <label className="nm-field"><span>Doosre vyakti ka naam (zaroori nahi)</span><input value={name2} onChange={(e) => setName2(e.target.value)} placeholder="Poora naam" /></label>
        <label className="nm-field"><span>Unki janam tithi</span><input type="date" value={dob2} onChange={(e) => setDob2(e.target.value)} /></label>
      </div>
      {!b ? <p className="muted dash-empty">Doosre vyakti ki janam tithi daalein.</p> : (
        <div className="table-wrap">
          <table className="dash-signal-table nm-table">
            <thead><tr><th>Number</th><th className="num-cell">Aap</th><th className="num-cell">Wo</th><th>Mel</th></tr></thead>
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
  return (
    <GuideProvider>
    <div className="page numero-page">
      <PageHero
        tone="astro"
        eyebrow="Numbers · janam tithi aur naam se"
        title="Numerology"
        subtitle="Naam aur janam tithi daalein — aapke numbers, aapka saal aur market sab aasaan bhasha me. Kisi bhi number ko touch karein, uska poora matlab khul jayega."
        motif={<LoShuMotif />}
      >
        {core && <span className="hero-pill">Life Path {core.lifePath} · Personal Year {personalYear(d!, new Date().getFullYear())}</span>}
        <span className="hero-pill hero-pill-soft">Sirf is device par save hota hai</span>
      </PageHero>

      <StartGuide />

      <section className="card nm-input-card">
        <div className="nm-inputs">
          <label className="nm-field"><span>Aapka poora naam</span><input value={s.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Ravi Kumar Sharma" autoComplete="off" /></label>
          <label className="nm-field"><span>Janam tithi</span><input type="date" value={s.dob} onChange={(e) => set("dob", e.target.value)} /></label>
        </div>
      </section>

      {!d ? (
        <section className="card"><p className="muted dash-empty">Apni janam tithi daalein — numbers apne aap aa jayenge.</p></section>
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
