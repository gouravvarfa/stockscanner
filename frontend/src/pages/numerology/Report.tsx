import { useEffect } from "react";
import { createPortal } from "react-dom";
import { CYCLE_HI, GUIDE, KARMIC_HI, MATCH_HI, NUMBER_HI, planFor } from "./guide";
import {
  LOSHU_LAYOUT, LOSHU_PLANES, LUCKY, PLANET,
  ageOn, coreNumbers, loShu, nameNumbers, pairMatch, periodCycles, personalDay, personalMonth, personalYear,
  pinnacles, reduce, reduceSteps, single, universalDay, universalMonth, universalYear,
  type Dob,
} from "./numerology";

/**
 * Numerology PDF report (2026-12-16, owner: "numerlogy wale system me ek ache se proper pdf banao export kar sake").
 * A print-only A4 document mounted into <body>; the browser's print dialog saves it as a PDF ("Save as PDF"), so the
 * text stays sharp and selectable and no PDF library is needed. Everything is computed here from the date of birth and
 * name, in the same simple English as the page.
 */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "2-digit", month: "long", year: "numeric" });
const numHi = (n: number) => NUMBER_HI[n] ?? NUMBER_HI[single(n)];

export const CHALLENGE_TEXT: Record<number, string> = {
  0: "no single big lesson — a little of everything to learn",
  1: "standing up for yourself, depending less on others",
  2: "not being too sensitive, not taking small things to heart",
  3: "speaking your mind, keeping your energy in one place",
  4: "working with patience and rules, avoiding shortcuts",
  5: "balancing freedom and responsibility, not rushing",
  6: "not taking on everyone's duties, learning to say no",
  7: "learning to trust, avoiding loneliness and suspicion",
  8: "using money and power well, avoiding greed",
};

const LOSHU_TEXT: Record<number, string> = {
  1: "speaking up, expressing yourself", 2: "understanding, feelings, sensing others", 3: "memory, thinking, creativity",
  4: "planning, order, hard work", 5: "balance, a steady mind, courage", 6: "home, family, responsibility",
  7: "learning, luck, inner wisdom", 8: "handling money, detail, patience", 9: "energy, courage, helping others",
};

function Profile({ n, roles }: { n: number; roles: string[] }) {
  const m = numHi(n);
  const lucky = LUCKY[single(n)];
  return (
    <div className="nr-profile">
      <div className="nr-profile-head">
        <b className="nr-big">{n}</b>
        <div>
          <h3>{m.naam}</h3>
          <p className="nr-muted">Your {roles.join(", ")} · planet {PLANET[single(n)]} · lucky days {lucky.days}</p>
        </div>
      </div>
      {m.about && <p className="nr-about">{m.about}</p>}
      <table className="nr-kv">
        <tbody>
          <tr><th>Strengths</th><td>{m.gun}</td></tr>
          <tr><th>Watch out for</th><td>{m.dhyan}</td></tr>
          <tr><th>Work that suits you</th><td>{m.kaam}</td></tr>
          <tr><th>Tip</th><td>{m.tip}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

function Plan({ n, label }: { n: number; label: string }) {
  const p = planFor(n);
  return (
    <div className="nr-plan">
      <h3>{label}</h3>
      <p><b>What to watch:</b> {p.dikkat}</p>
      <div className="nr-two">
        <div>
          <h4>Affirmations (say them every morning and evening)</h4>
          <ul>{p.affirm.map((a) => <li key={a}>“{a}”</li>)}</ul>
        </div>
        <div>
          <h4>Daily plan</h4>
          <ul>{p.plan.map((a) => <li key={a}>{a}</li>)}</ul>
        </div>
      </div>
      <p><b>In trading:</b> {p.trade}</p>
    </div>
  );
}

function Report({ d, name }: { d: Dob; name: string }) {
  const today = new Date();
  const Y = today.getFullYear(), M = today.getMonth() + 1, D = today.getDate();
  const c = coreNumbers(d);
  const nn = nameNumbers(name, "pythagorean");
  const maturity = nn ? reduce(c.lifePath + nn.destiny) : null;
  const lucky = LUCKY[c.mulank];
  const debts = [...new Set([c.lifePathDebt, c.birthdayDebt, nn?.destinyDebt ?? null].filter((x): x is number => x != null))];
  const py = personalYear(d, Y), pm = personalMonth(d, Y, M), pd = personalDay(d, today);
  const uy = universalYear(Y), um = universalMonth(Y, M), ud = universalDay(today);
  const age = ageOn(d, today);
  const pins = pinnacles(d);
  const periods = periodCycles(d);
  const g = loShu(d);
  const missing = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => g[n] === 0);
  const dd = String(d.day).padStart(2, "0"), mm = String(d.month).padStart(2, "0");
  const dobText = fmt(new Date(d.year, d.month - 1, d.day));
  const digits = `${dd}${mm}${d.year}`.split("");
  const sumOf = (ls: { value: number }[]) => ls.reduce((t, l) => t + l.value, 0);
  const span = (from: number, to: number | null) => `${d.year + from}${to == null ? " onward" : `–${d.year + to}`} (age ${from}${to == null ? "+" : `–${to}`})`;
  const isNow = (from: number, to: number | null) => age >= from && (to == null || age <= to);

  const rows: { label: string; n: number | null; id: keyof typeof GUIDE; work: string }[] = [
    { label: "Life Path", n: c.lifePath, id: "lifePath", work: c.lifePathWork },
    { label: "Birthday", n: c.birthday, id: "birthday", work: `Day ${reduceSteps(d.day)}` },
    { label: "Attitude", n: c.attitude, id: "attitude", work: `${d.day} + ${d.month} = ${reduceSteps(d.day + d.month)}` },
    { label: "Mulank", n: c.mulank, id: "mulank", work: `Birth day ${reduceSteps(d.day, false)}` },
    { label: "Bhagyank", n: c.bhagyank, id: "mulank", work: `${digits.join("+")} = ${reduceSteps(digits.reduce((t, x) => t + Number(x), 0), false)}` },
    ...(nn && maturity != null ? [
      { label: "Destiny", n: nn.destiny, id: "destiny" as const, work: `All letters = ${reduceSteps(nn.total)}` },
      { label: "Soul Urge", n: nn.soulUrge, id: "soulUrge" as const, work: `Vowels = ${reduceSteps(sumOf(nn.letters.filter((l) => l.vowel)))}` },
      { label: "Personality", n: nn.personality, id: "personality" as const, work: `Consonants = ${reduceSteps(sumOf(nn.letters.filter((l) => !l.vowel)))}` },
      { label: "Maturity", n: maturity, id: "maturity" as const, work: `${c.lifePath} + ${nn.destiny} = ${reduceSteps(c.lifePath + nn.destiny)}` },
    ] : []),
  ];
  // One detailed profile per distinct number, naming every place it appears (no repeated paragraphs).
  const profiles = new Map<number, string[]>();
  for (const r of rows) if (r.n != null && r.label !== "Attitude" && r.label !== "Maturity") profiles.set(r.n, [...(profiles.get(r.n) ?? []), r.label]);

  return (
    <div className="nr-doc">
      {/* ---- cover ---- */}
      <section className="nr-cover">
        <p className="nr-eyebrow">Numerology report</p>
        <h1>{name.trim() || "Your numbers"}</h1>
        <p className="nr-sub">Born {dobText} · Age {age} · Made on {fmt(today)}</p>
        <div className="nr-keys">
          {[["Life Path", c.lifePath], ["Mulank", c.mulank], ["Bhagyank", c.bhagyank], ["Destiny", nn?.destiny ?? null], ["Personal Year " + Y, py]].map(([l, n]) => (
            <div key={l as string}><span>{l}</span><b>{n ?? "—"}</b><small>{n != null ? (l === "Personal Year " + Y ? CYCLE_HI[n as number].naam : numHi(n as number).naam) : "Add your name"}</small></div>
          ))}
        </div>
        <div className="nr-box">
          <h4>How to read this report</h4>
          <ul>
            <li>Every number here is worked out from your date of birth and your name, by adding digits until one digit is left (11, 22 and 33 are kept as "master" numbers).</li>
            <li><b>Life Path</b> is the most important number. <b>Mulank</b> and <b>Bhagyank</b> are the traditional Indian numbers.</li>
            <li>Personal Year, Month and Day change with time — they tell you what kind of time you are in.</li>
            <li>Read it for self-reflection. Numerology is a tradition, not a science, and nothing here is investment advice.</li>
          </ul>
        </div>
        <ol className="nr-toc">
          <li>Your numbers at a glance</li><li>Your number profiles</li><li>Mulank, Bhagyank and lucky things</li>
          <li>Your time now — year, month, day</li><li>Life stages</li><li>Lo Shu grid</li><li>Affirmations and action plan</li>
        </ol>
      </section>

      {/* ---- 1. summary ---- */}
      <section className="nr-sec nr-break">
        <h2><span>1</span> Your numbers at a glance</h2>
        <table className="nr-table">
          <thead><tr><th>Number</th><th className="nr-c">Value</th><th>Meaning</th><th>What it shows</th><th>How it was worked out</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <td><b>{r.label}</b></td><td className="nr-c nr-n">{r.n}</td><td>{r.n != null ? numHi(r.n).naam : ""}</td>
                <td>{r.label === "Bhagyank" ? "Your luck and path (traditional Indian)." : r.label === "Mulank" ? "Your nature (traditional Indian)." : GUIDE[r.id].what.split(". ")[0].replace(/\.$/, "") + "."}</td>
                <td className="nr-work">{r.work}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!nn && <p className="nr-muted">Add your full name on the page to see Destiny, Soul Urge, Personality and Maturity.</p>}
        {nn && (
          <>
            <h4>Letters of your name</h4>
            <div className="nr-letters">{nn.letters.map((l, i) => <span key={i} className={l.vowel ? "nr-vowel" : ""}><b>{l.ch}</b>{l.value}</span>)}</div>
            <p className="nr-muted">Shaded letters are vowels (used for Soul Urge). A = 1 … I = 9, then J = 1 again.</p>
            <table className="nr-kv">
              <tbody>
                <tr><th>Hidden passion</th><td><b>{nn.hiddenPassion.join(", ")}</b> — the number that appears most often in your name; your strongest natural pull.</td></tr>
                <tr><th>Karmic lessons</th><td><b>{nn.karmicLessons.length ? nn.karmicLessons.join(", ") : "none"}</b> — {nn.karmicLessons.length ? "numbers missing from your name; qualities you are meant to learn in this life." : "no number is missing from your name."}</td></tr>
              </tbody>
            </table>
          </>
        )}
        {debts.length > 0 && (
          <div className="nr-box">
            <h4>Karmic debt</h4>
            <p>{GUIDE.karmicDebt.what}</p>
            <ul>{debts.map((k) => <li key={k}><b>{k}/{single(k)} — {KARMIC_HI[k].short}.</b> {KARMIC_HI[k].kya}</li>)}</ul>
          </div>
        )}
      </section>

      {/* ---- 2. profiles ---- */}
      <section className="nr-sec nr-break">
        <h2><span>2</span> Your number profiles</h2>
        <p className="nr-muted">One profile for each of your main numbers — what it says about your personality, the good things in it and what to work on.</p>
        {[...profiles].map(([n, roles]) => <Profile key={n} n={n} roles={roles} />)}
      </section>

      {/* ---- 3. mulank ---- */}
      <section className="nr-sec">
        <h2><span>3</span> Mulank, Bhagyank and lucky things</h2>
        <table className="nr-kv">
          <tbody>
            <tr><th>Mulank (root number)</th><td><b>{c.mulank}</b> · {PLANET[c.mulank]} — shows your nature</td></tr>
            <tr><th>Bhagyank (destiny number)</th><td><b>{c.bhagyank}</b> · {PLANET[c.bhagyank]} — shows your luck and path</td></tr>
            <tr><th>Mulank with Bhagyank</th><td>{MATCH_HI[pairMatch(c.mulank, c.bhagyank)]}</td></tr>
            <tr><th>Lucky days</th><td>{lucky.days}</td></tr>
            <tr><th>Lucky colours</th><td>{lucky.colours}</td></tr>
            <tr><th>Friendly numbers</th><td>{lucky.friends.join(", ")}</td></tr>
            <tr><th>Less friendly numbers</th><td>{lucky.avoid.length ? lucky.avoid.join(", ") : "none"}</td></tr>
          </tbody>
        </table>
      </section>

      {/* ---- 4. cycles ---- */}
      <section className="nr-sec nr-break">
        <h2><span>4</span> Your time now — {fmt(today)}</h2>
        <div className="nr-keys nr-keys-6">
          {[["Personal Year", py, `${single(d.day)} + ${single(d.month)} + ${single(Y)} = ${reduceSteps(single(d.day) + single(d.month) + single(Y), false)}`],
            ["Personal Month", pm, `${py} + ${M} = ${reduceSteps(py + M, false)}`],
            ["Personal Day", pd, `${pm} + ${D} = ${reduceSteps(pm + D, false)}`],
            ["Universal Year", uy, "same for everyone"], ["Universal Month", um, "same for everyone"], ["Universal Day", ud, "same for everyone"]].map(([l, n, w]) => (
            <div key={l as string}><span>{l}</span><b>{n}</b><small>{CYCLE_HI[n as number].naam}</small><small className="nr-work">{w}</small></div>
          ))}
        </div>
        <p className="nr-muted">"Personal" numbers are only yours (from your date of birth). "Universal" numbers are the same for everyone.</p>
        {([["Personal Year", py], ["Personal Month", pm], ["Personal Day", pd]] as const).map(([l, n]) => (
          <div key={l} className="nr-cycle">
            <h3>{l} {n} — {CYCLE_HI[n].naam}</h3>
            {CYCLE_HI[n].about && <p className="nr-about">{CYCLE_HI[n].about}</p>}
            <table className="nr-kv"><tbody>
              <tr><th>Do</th><td>{CYCLE_HI[n].karein}</td></tr>
              <tr><th>Avoid</th><td>{CYCLE_HI[n].bachein}</td></tr>
            </tbody></table>
          </div>
        ))}
        <h4>Your 12 months of {Y}</h4>
        <table className="nr-table nr-compact">
          <thead><tr><th>Month</th><th className="nr-c">No.</th><th>Theme</th><th>Month</th><th className="nr-c">No.</th><th>Theme</th></tr></thead>
          <tbody>
            {Array.from({ length: 6 }, (_, i) => [i, i + 6]).map(([a, b]) => (
              <tr key={a}>
                {[a, b].map((i) => { const n = personalMonth(d, Y, i + 1); return [
                  <td key={`m${i}`} className={i + 1 === M ? "nr-now" : ""}>{MONTHS[i]}{i + 1 === M ? " · now" : ""}</td>,
                  <td key={`n${i}`} className="nr-c nr-n">{n}</td>, <td key={`t${i}`}>{CYCLE_HI[n].naam}</td>,
                ]; })}
              </tr>
            ))}
          </tbody>
        </table>
        <h4>Your 9-year cycle</h4>
        <table className="nr-table nr-compact">
          <thead><tr><th>Year</th><th className="nr-c">No.</th><th>Theme</th><th>What it is for</th></tr></thead>
          <tbody>
            {Array.from({ length: 9 }, (_, i) => Y + i).map((y) => { const n = personalYear(d, y); return (
              <tr key={y}><td className={y === Y ? "nr-now" : ""}>{y}{y === Y ? " · now" : ""}</td><td className="nr-c nr-n">{n}</td><td>{CYCLE_HI[n].naam}</td><td>{CYCLE_HI[n].text}</td></tr>
            ); })}
          </tbody>
        </table>
      </section>

      {/* ---- 5. stages ---- */}
      <section className="nr-sec nr-break">
        <h2><span>5</span> Life stages</h2>
        <p className="nr-muted">{GUIDE.pinnacles.what}</p>
        <table className="nr-table">
          <thead><tr><th>Stage</th><th>Years</th><th className="nr-c">Chance</th><th>Opportunity (pinnacle)</th><th className="nr-c">Lesson</th><th>Challenge</th></tr></thead>
          <tbody>
            {pins.map((p, i) => (
              <tr key={i}>
                <td className={isNow(p.fromAge, p.toAge) ? "nr-now" : ""}>{i + 1}{isNow(p.fromAge, p.toAge) ? " · now" : ""}</td>
                <td>{span(p.fromAge, p.toAge)}</td><td className="nr-c nr-n">{p.n}</td><td>{numHi(p.n).naam}</td>
                <td className="nr-c nr-n">{p.challenge}</td><td>{CHALLENGE_TEXT[p.challenge]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h4>The 3 long periods of life</h4>
        <table className="nr-table">
          <thead><tr><th>Period</th><th>Years</th><th className="nr-c">No.</th><th>Theme</th></tr></thead>
          <tbody>
            {periods.map((p) => (
              <tr key={p.label}><td className={isNow(p.fromAge, p.toAge) ? "nr-now" : ""}>{p.label}{isNow(p.fromAge, p.toAge) ? " · now" : ""}</td><td>{span(p.fromAge, p.toAge)}</td><td className="nr-c nr-n">{p.n}</td><td>{numHi(p.n).naam} — {numHi(p.n).gun}</td></tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* ---- 6. lo shu ---- */}
      <section className="nr-sec">
        <h2><span>6</span> Lo Shu grid</h2>
        <p className="nr-muted">A 3×3 square where every line adds up to 15. The digits of your date of birth (plus Mulank and Bhagyank) are placed in their boxes: filled boxes are your strengths, empty boxes are qualities to build.</p>
        <div className="nr-loshu-wrap">
          <div className="nr-loshu">
            {LOSHU_LAYOUT.flat().map((n) => (
              <div key={n} className={g[n] ? "" : "nr-empty"}><small>{n}</small><b>{g[n] ? String(n).repeat(g[n]) : "—"}</b></div>
            ))}
          </div>
          <div>
            <table className="nr-kv"><tbody>
              <tr><th>Strong in you</th><td>{[1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => g[n] > 0).map((n) => `${String(n).repeat(g[n])} (${LOSHU_TEXT[n].split(",")[0]})`).join(" · ")}</td></tr>
              <tr><th>Weaker in you</th><td>{missing.length ? missing.map((n) => `${n} (${LOSHU_TEXT[n].split(",")[0]})`).join(" · ") : "none — every quality is present"}</td></tr>
            </tbody></table>
          </div>
        </div>
        <table className="nr-table nr-compact">
          <thead><tr><th>Line</th><th>Boxes</th><th>State</th><th>What it shows</th></tr></thead>
          <tbody>
            {LOSHU_PLANES.map((p) => {
              const full = p.nums.every((n) => g[n] > 0), none = p.nums.every((n) => g[n] === 0);
              return <tr key={p.name}><td>{p.name}</td><td>{p.nums.join("-")}</td><td className={full ? "nr-now" : ""}>{full ? "full" : none ? "empty" : "partial"}</td><td>{p.meaning}</td></tr>;
            })}
          </tbody>
        </table>
      </section>

      {/* ---- 7. plan ---- */}
      <section className="nr-sec nr-break">
        <h2><span>7</span> Affirmations and action plan</h2>
        <Plan n={c.lifePath} label={`Life Path ${c.lifePath} — ${numHi(c.lifePath).naam}`} />
        {c.mulank !== single(c.lifePath) && <Plan n={c.mulank} label={`Mulank ${c.mulank} — ${numHi(c.mulank).naam}`} />}
        <p className="nr-foot">Numerology is a tradition, not a science: read it for reflection. Master numbers 11, 22 and 33 are kept where the
          tradition keeps them; personal cycles always run 1–9. Not investment advice.</p>
      </section>
    </div>
  );
}

/** Mounts the report, opens the print dialog (Save as PDF), then calls onDone. */
export function NumerologyPrint({ d, name, onDone }: { d: Dob; name: string; onDone: () => void }) {
  useEffect(() => {
    const prevTitle = document.title;
    document.title = `Numerology report - ${name.trim() || "my numbers"}`; // the browser uses it as the PDF file name
    document.body.classList.add("nr-printing");
    const done = () => { document.title = prevTitle; document.body.classList.remove("nr-printing"); onDone(); };
    window.addEventListener("afterprint", done, { once: true });
    const t = window.setTimeout(() => window.print(), 80); // let the report paint first
    return () => { window.clearTimeout(t); window.removeEventListener("afterprint", done); document.title = prevTitle; document.body.classList.remove("nr-printing"); };
  }, [name, onDone]);
  return createPortal(<div className="nr-root"><Report d={d} name={name} /></div>, document.body);
}

export { Report as NumerologyReport };
