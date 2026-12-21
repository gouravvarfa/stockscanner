import { useMemo, useState } from "react";
import {
  NAKSHATRAS, PLANETS, RASHIS, RASHI_SHORT, dayScore, hhmm, istDate, keyTimes, nakshatraOf, rashiOf, sessionSlots, sidereal,
  todayIst, type Birth, type Planet,
} from "./panchang/astro";

/** Trading Panchang (owner, 2026-12-21: "hnn banao"): the sky of the day, a 0-100 market-day score (personal with the
 *  birth Moon, general without), Rahu Kaal / Yamaganda / Gulika / Abhijit and the session cut into scored pieces. */

const P_STYLE: Record<Planet, { color: string; glyph: string }> = {
  Sun: { color: "#f59e0b", glyph: "☉" }, Moon: { color: "#3b82f6", glyph: "☽" }, Mars: { color: "#dc2626", glyph: "♂" },
  Mercury: { color: "#0d9488", glyph: "☿" }, Jupiter: { color: "#b45309", glyph: "♃" }, Venus: { color: "#9333ea", glyph: "♀" },
  Saturn: { color: "#1e293b", glyph: "♄" }, Rahu: { color: "#64748b", glyph: "☊" }, Ketu: { color: "#94a3b8", glyph: "☋" },
};
const BIRTH_KEY = "panchang.birth";
const readBirth = (): Birth => { try { return JSON.parse(localStorage.getItem(BIRTH_KEY) ?? "null"); } catch { return null; } };
const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const longDate = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function SkyWheel({ day, birth }: { day: string; birth: Birth }) {
  const t = istDate(day, 12 * 60);
  const moonSign = rashiOf(sidereal("Moon", t));
  const bySign: Record<number, Planet[]> = {};
  for (const p of PLANETS) (bySign[rashiOf(sidereal(p, t))] ??= []).push(p);
  const C = 130, R1 = 124, R2 = 92, R3 = 46;
  // Mesha at the top-left, signs going anticlockwise like a chart wheel
  const ang = (i: number) => (-90 - i * 30 - 15) * (Math.PI / 180);
  const pt = (r: number, a: number) => [C + r * Math.cos(a), C + r * Math.sin(a)];
  const arc = (i: number, ro: number, ri: number) => {
    const a0 = (-90 - i * 30) * (Math.PI / 180), a1 = (-90 - (i + 1) * 30) * (Math.PI / 180);
    const [x0, y0] = pt(ro, a0), [x1, y1] = pt(ro, a1), [x2, y2] = pt(ri, a1), [x3, y3] = pt(ri, a0);
    return `M${x0},${y0} A${ro},${ro} 0 0 0 ${x1},${y1} L${x2},${y2} A${ri},${ri} 0 0 1 ${x3},${y3} Z`;
  };
  return (
    <svg viewBox="0 0 260 260" className="tp-wheel" role="img" aria-label={`Moon in ${RASHIS[moonSign]}`}>
      {RASHIS.map((_, i) => (
        <path key={i} d={arc(i, R1, R3)} className={`tp-sector${i === moonSign ? " tp-moon" : ""}${birth && i === birth.rashi ? " tp-birth" : ""}`} />
      ))}
      {RASHIS.map((_, i) => { const [x, y] = pt((R1 + R2) / 2 + 2, ang(i)); return <text key={i} x={x} y={y} className="tp-sign">{RASHI_SHORT[i]}</text>; })}
      <circle cx={C} cy={C} r={R2} className="tp-ring" />
      {Object.entries(bySign).flatMap(([sign, ps]) => ps.map((p, k) => {
        const a = ang(Number(sign)) + (k - (ps.length - 1) / 2) * 0.2;
        const r = (R2 + R3) / 2 + (ps.length > 2 ? (k % 2 ? -9 : 9) : 0);
        const [x, y] = pt(r, a);
        return (
          <g key={p}>
            <circle cx={x} cy={y} r={10.5} fill={P_STYLE[p].color} />
            <text x={x} y={y + 0.5} className="tp-glyph">{P_STYLE[p].glyph}</text>
            <title>{p} in {RASHIS[Number(sign)]}</title>
          </g>
        );
      }))}
      <circle cx={C} cy={C} r={R3} className="tp-core" />
      <text x={C} y={C - 6} className="tp-core-a">MOON IN</text>
      <text x={C} y={C + 10} className="tp-core-b">{RASHIS[moonSign]}</text>
    </svg>
  );
}

export function TradingPanchangPage() {
  const [day, setDay] = useState(todayIst);
  const [birth, setBirthState] = useState<Birth>(readBirth);
  const [editing, setEditing] = useState(false);
  const [dob, setDob] = useState(() => birth?.dob ?? "");
  const [tob, setTob] = useState(() => birth?.tob ?? "");
  const setBirth = (b: Birth) => { setBirthState(b); localStorage.setItem(BIRTH_KEY, JSON.stringify(b)); };

  const data = useMemo(() => {
    const noon = istDate(day, 12 * 60);
    const kt = keyTimes(day);
    const sess = sessionSlots(day, birth);
    const sc = dayScore(istDate(day, 11 * 60), birth);
    const moon = sidereal("Moon", noon);
    return { kt, sess, sc, moonNak: nakshatraOf(moon) };
  }, [day, birth]);
  const { kt, sess, sc } = data;
  const best = sess.best;

  return (
    <div className="tp-page">
      <div className="tp-head">
        <div>
          <h1>Trading Panchang</h1>
          <p className="muted small">The day's sky, a market-day score and the hours to trade or avoid · Mumbai timings · Lahiri</p>
        </div>
        <div className="tp-nav">
          <button type="button" className="tp-btn" aria-label="Previous day" onClick={() => setDay(addDays(day, -1))}>‹</button>
          <input type="date" className="tp-date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          <button type="button" className="tp-btn" aria-label="Next day" onClick={() => setDay(addDays(day, 1))}>›</button>
          <button type="button" className="tp-btn" onClick={() => setDay(todayIst())}>Today</button>
          <button type="button" className="tp-btn tp-btn-main" onClick={() => setEditing(!editing)}>{birth ? "Your Moon" : "Birth details"}</button>
        </div>
      </div>

      {editing && (
        <div className="card tp-birth-card">
          <b>Your birth Moon</b>
          <span className="muted small">Enter your birth date and time - the page works out your Moon sign (rashi) and nakshatra, and the score becomes personal. Saved on this device only.</span>
          <div className="tp-birth-row">
            <label className="tp-field"><span>Birth date</span>
              <input type="date" value={dob} onChange={(e) => setDob(e.target.value)} /></label>
            <label className="tp-field"><span>Birth time (IST)</span>
              <input type="time" value={tob} onChange={(e) => setTob(e.target.value)} /></label>
            <button type="button" className="tp-btn tp-btn-main" disabled={!dob || !tob} onClick={() => {
              const [h, m] = tob.split(":").map(Number);
              const lon = sidereal("Moon", istDate(dob, h * 60 + m));
              setBirth({ rashi: rashiOf(lon), nakshatra: nakshatraOf(lon), dob, tob });
            }}>Work out my Moon</button>
            {birth && <button type="button" className="tp-btn" onClick={() => { setBirthState(null); localStorage.removeItem(BIRTH_KEY); }}>Clear</button>}
          </div>
          {birth && <span className="tp-moon-out">Your Moon: <b>{RASHIS[birth.rashi]}</b> · Nakshatra <b>{NAKSHATRAS[birth.nakshatra]}</b>
            {birth.dob ? ` · from ${birth.dob} ${birth.tob ?? ""}` : ""}</span>}
        </div>
      )}

      <div className="tp-top">
        <section className="card tp-sky">
          <div className="tp-label">Sky on {longDate(day)}</div>
          <SkyWheel day={day} birth={birth} />
          <div className="tp-legend">
            {PLANETS.map((p) => <span key={p}><i style={{ background: P_STYLE[p].color }}>{P_STYLE[p].glyph}</i>{p}</span>)}
          </div>
          <p className="muted small tp-center">Sidereal zodiac · today's Moon sign blue{birth ? " · your Moon sign orange" : ""}</p>
        </section>

        <section className="card tp-score">
          <div className="tp-label">{birth ? "Your score" : "Market score"} · {longDate(day)}</div>
          <div className="tp-big"><b>{sc.score}</b><span>/ 100</span></div>
          <div className="tp-bar"><i style={{ width: `${sc.score}%` }} className={sc.score >= 70 ? "good" : sc.score >= 50 ? "mid" : "bad"} /></div>
          <div className="tp-day"><span className={`tp-pill ${sc.score >= 70 ? "good" : sc.score >= 50 ? "mid" : "bad"}`}>{sc.label}</span>
            <span className="muted small">Moon in {NAKSHATRAS[data.moonNak]}</span></div>
          <div className="tp-parts">
            {sc.parts.map((p) => (
              <div key={p.name} className="tp-part">
                <div><b>{p.name}</b><small>{p.note}</small></div>
                <span className={p.pts > 0 ? "up" : p.pts < 0 ? "down" : "flat"}>{p.pts > 0 ? `+${p.pts}` : p.pts === 0 ? "0" : `−${-p.pts}`}</span>
              </div>
            ))}
          </div>
          {!birth && <button type="button" className="tp-link" onClick={() => setEditing(true)}>Add your birth Moon for a personal score →</button>}
        </section>

        <section className="card tp-times">
          <div className="tp-label">Key times</div>
          {best && (
            <div className="tp-best"><small>Best window in the session</small><b>{hhmm(best.start)} – {hhmm(best.end)}</b></div>
          )}
          <ul>
            {kt.windows.map((w) => (
              <li key={w.name}><span><i className={`tp-dot ${w.tone}`} />{w.name}</span><b>{hhmm(w.start)} – {hhmm(w.end)}</b></li>
            ))}
            <li><span><i className="tp-dot info" />Sunrise · Sunset</span><b>{hhmm(kt.rise)} · {hhmm(kt.set)}</b></li>
            {sess.changes.map((c) => (
              <li key={`${c.kind}${c.at}`}><span><i className="tp-dot moon" />Moon → {c.kind === "nakshatra" ? NAKSHATRAS[c.to] : RASHIS[c.to]}</span><b>{hhmm(c.at)}</b></li>
            ))}
          </ul>
        </section>
      </div>

      <section className="card tp-hours">
        <div className="tp-hours-head"><h2>Market hours</h2><span className="muted small">Bar height is the score of each stretch of the session. Tap a bar for detail.</span></div>
        <div className="tp-chart">
          <div className="tp-line good" style={{ bottom: "62%" }}><span>62 favourable</span></div>
          <div className="tp-line bad" style={{ bottom: "45%" }}><span>45 avoid below</span></div>
          {sess.slots.map((s) => (
            <div key={s.start} className="tp-col" style={{ flex: s.end - s.start }}
              title={`${hhmm(s.start)} – ${hhmm(s.end)} · ${s.score}${s.notes.length ? ` · ${s.notes.join(", ")}` : ""}`}>
              <div className={`tp-barv ${s.score >= 62 ? "good" : s.score >= 45 ? "mid" : "bad"}${best && s.start === best.start ? " best" : ""}`} style={{ height: `${Math.max(s.score, 8)}%` }}>
                <span>{s.score}</span>
              </div>
            </div>
          ))}
          {sess.changes.map((c) => (
            <div key={c.at} className="tp-marker" style={{ left: `${((c.at - 555) / 375) * 100}%` }}>
              <span>Moon → {c.kind === "nakshatra" ? NAKSHATRAS[c.to] : RASHIS[c.to]} {hhmm(c.at)}</span>
            </div>
          ))}
        </div>
        <div className="tp-axis"><span>09:15</span><span>10:30</span><span>11:45</span><span>13:00</span><span>14:15</span><span>15:30</span></div>
      </section>
      {/* owner, 2026-12-21: "niche iska likha hua bhi aana chahiye ki yah kaise kam aayega apki trading me" */}
      <section className="card tp-guide">
        <h2>How this helps your trading</h2>
        <div className="tp-guide-grid">
          <div><b>1 · Plan the day</b><p>Check the score before 9:15. A good day (70+) suits your normal plan; a mixed or careful day is a cue
            to trade smaller, take fewer trades and stick strictly to stop losses.</p></div>
          <div><b>2 · Pick your timing</b><p>Take fresh entries in the best window or the green stretches of Market hours. Avoid new
            positions in Rahu Kaal and red stretches - manage open trades there, don't add.</p></div>
          <div><b>3 · Watch the Moon change</b><p>When the Moon moves to a new nakshatra (the blue line) the mood often shifts. Be ready
            for a change in direction or volatility around that time.</p></div>
          <div><b>4 · Make it yours</b><p>Add your birth date and time. Chandrabalam and Tarabalam then show whether today supports you
            personally - many traders keep their size lower on their weak days.</p></div>
          <div><b>5 · Use it with your setups</b><p>This is timing only. Take trades from your scanner setups (Live Strategies, One Red,
            Cup, Value Buy) and use the panchang to decide when and how much - never as a buy or sell signal on its own.</p></div>
          <div><b>6 · Keep a record</b><p>Note the score next to your trades for a few weeks. If your results are better on high-score
            days and windows, lean on it more; if not, give it less weight.</p></div>
        </div>
      </section>
      <p className="muted small">For interest and timing awareness only, not investment advice. Positions are computed in the browser and can differ from a printed panchang by a few minutes.</p>
    </div>
  );
}
