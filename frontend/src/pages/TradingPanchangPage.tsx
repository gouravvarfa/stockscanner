import { useEffect, useMemo, useState } from "react";
import {
  NAKSHATRAS, PLANETS, RASHIS, RASHI_SHORT, dayScore, hhmm, istDate, keyTimes, nakshatraOf, rashiOf, sessionSlots, sidereal,
  todayIst, type Birth, type Planet, tithiOf, yogaOf, horas, HORA_NOTE, backtest,
} from "./panchang/astro";
import niftyDaily from "../data/niftyDaily.json";
import { BigDays, CityPicker, Kundali, NiftyBy, PanchangTabs, PlanetSectors, StockBy, TradeToday, cityOf, niftyStats, type PTab } from "./panchang/Advanced";

const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";
type Span = { name: string; until: number | null };
type Swiss = { sunrise: number; sunset: number; ayanamsa: number; tithi: Span[]; nakshatra: Span[]; yoga: Span[]; karana: Span[];
  planets: { name: Planet; rashi: string; deg: number; nakshatra: string; pada: number; retro: boolean }[];
  muhurats?: { name: string; start: number; end: number; tone: string }[] };
const tm = (m: number | null) => {
  if (m == null) return "-";
  const d = Math.floor(m / 1440), r = Math.round(m) % 1440;
  return `${String(Math.floor(r / 60)).padStart(2, "0")}:${String(r % 60).padStart(2, "0")}${d > 0 ? " +1" : ""}`;
};
const degFmt = (x: number) => `${Math.floor(x)}°${String(Math.floor((x % 1) * 60)).padStart(2, "0")}'`;
// Choghadiya: 8 parts of the day and of the night, in a fixed cycle; the first one depends on the weekday
const CHOG = ["Udveg", "Char", "Labh", "Amrit", "Kaal", "Shubh", "Rog"];
const CHOG_DAY0 = [0, 3, 6, 2, 5, 1, 4];   // Sun..Sat
const CHOG_NIGHT0 = [5, 1, 4, 0, 3, 6, 2];
const CHOG_TONE: Record<string, string> = { Amrit: "good", Shubh: "good", Labh: "good", Char: "mid", Udveg: "bad", Rog: "bad", Kaal: "bad" };
function choghadiya(day: string, rise: number, set: number) {
  const wd = new Date(`${day}T12:00:00Z`).getUTCDay();
  const part = (start: number, end: number, first: number) => Array.from({ length: 8 }, (_, i) => ({
    name: CHOG[(first + i) % 7], start: start + ((end - start) * i) / 8, end: start + ((end - start) * (i + 1)) / 8 }));
  return { day: part(rise, set, CHOG_DAY0[wd]), night: part(set, rise + 1440, CHOG_NIGHT0[wd]) };
}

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


const GUIDE_EN = {
  score: [
    "The score (0-100) is a quick reading of how supportive the day's sky is. It starts at 60 and each factor adds or takes away points: 70+ is a good day, 50-69 mixed, below 50 careful.",
    "Without birth details it is a general market score: the Moon's nakshatra, waxing or waning Moon, the Moon with Saturn, and Jupiter's place from the Moon. With your birth date and time it becomes personal: Chandrabalam (today's Moon from your Moon sign), Tarabalam (today's nakshatra from your birth nakshatra), Saturn (Sade Sati) and Jupiter.",
    "In Market hours each stretch starts from the score at that time, then Abhijit adds 15, Rahu Kaal takes 25, Yamaganda 15, Gulika 10 and the first 15 minutes 10. Above 62 is favourable, below 45 is a stretch to avoid.",
  ],
  tips: [
    ["1 · Plan the day", "Check the score before 9:15. A good day (70+) suits your normal plan; a mixed or careful day is a cue to trade smaller, take fewer trades and stick strictly to stop losses."],
    ["2 · Pick your timing", "Take fresh entries in the best window or the green stretches. Avoid new positions in Rahu Kaal and red stretches - manage open trades there, don't add."],
    ["3 · Watch the Moon change", "When the Moon moves to a new nakshatra (the blue line) the mood often shifts. Be ready for a change in direction or volatility around that time."],
    ["4 · Make it yours", "Add your birth date and time. Chandrabalam and Tarabalam then show whether today supports you personally - keep your size lower on your weak days."],
    ["5 · Use it with your setups", "This is timing only. Take trades from your scanner setups (Live Strategies, One Red, Cup, Value Buy) and use the panchang to decide when and how much - never as a buy or sell signal on its own."],
    ["6 · Keep a record", "Note the score next to your trades for a few weeks. If your results are better on high-score days and windows, lean on it more; if not, give it less weight."],
  ] as [string, string][],
};
const GUIDE_HI = {
  score: [
    "स्कोर (0-100) बताता है कि आज का आकाश (ग्रहों की स्थिति) कितना साथ दे रहा है। यह 60 से शुरू होता है और हर कारण अंक जोड़ता या घटाता है: 70+ अच्छा दिन, 50-69 मिला-जुला, 50 से कम सावधानी का दिन।",
    "जन्म विवरण के बिना यह सबके लिए एक सामान्य मार्केट स्कोर है: चंद्रमा का नक्षत्र, शुक्ल या कृष्ण पक्ष, चंद्रमा के साथ शनि, और चंद्रमा से गुरु का स्थान। अपनी जन्म तारीख और समय डालने पर यह आपका निजी स्कोर बन जाता है: चंद्रबल (आपकी चंद्र राशि से आज का चंद्रमा), ताराबल (आपके जन्म नक्षत्र से आज का नक्षत्र), शनि (साढ़े साती) और गुरु।",
    "मार्केट आवर्स में हर हिस्सा उस समय के स्कोर से शुरू होता है, फिर अभिजीत +15, राहु काल −25, यमगंड −15, गुलिक −10 और पहले 15 मिनट −10। 62 से ऊपर अनुकूल समय, 45 से नीचे वाले हिस्से से बचें।",
  ],
  tips: [
    ["1 · दिन की योजना", "9:15 से पहले स्कोर देखें। अच्छे दिन (70+) पर अपनी सामान्य योजना रखें; मिले-जुले या सावधानी वाले दिन छोटा साइज़, कम ट्रेड और स्टॉप लॉस का सख़्ती से पालन करें।"],
    ["2 · सही समय चुनें", "नई एंट्री बेस्ट विंडो या हरे हिस्सों में लें। राहु काल और लाल हिस्सों में नई पोज़ीशन न बनाएँ - वहाँ सिर्फ़ चल रहे ट्रेड संभालें।"],
    ["3 · चंद्रमा के बदलाव पर नज़र", "जब चंद्रमा नए नक्षत्र में जाता है (नीली लाइन), बाज़ार का मूड अक्सर बदलता है। उस समय दिशा या उतार-चढ़ाव बदलने के लिए तैयार रहें।"],
    ["4 · इसे अपना बनाएँ", "अपनी जन्म तारीख और समय डालें। चंद्रबल और ताराबल बताएँगे कि आज का दिन आपके लिए कैसा है - कमज़ोर दिनों में साइज़ कम रखें।"],
    ["5 · अपने सेटअप के साथ इस्तेमाल करें", "यह सिर्फ़ समय का संकेत है। ट्रेड स्कैनर के सेटअप (Live Strategies, One Red, Cup, Value Buy) से लें और पंचांग से तय करें कि कब और कितना - इसे अकेले कभी खरीद या बिक्री का संकेत न मानें।"],
    ["6 · रिकॉर्ड रखें", "कुछ हफ़्ते अपने ट्रेड के साथ स्कोर लिखें। अगर ऊँचे स्कोर वाले दिनों और समय में नतीजे बेहतर हैं तो इस पर ज़्यादा भरोसा करें, नहीं तो कम।"],
  ] as [string, string][],
};

export function TradingPanchangPage() {
  const [day, setDay] = useState(todayIst);
  const [birth, setBirthState] = useState<Birth>(readBirth);
  const [editing, setEditing] = useState(false);
  const [tab, setTabState] = useState<PTab>(() => (localStorage.getItem("panchang.tab") as PTab | null) ?? "today");
  const setTab = (t: PTab) => { setTabState(t); try { localStorage.setItem("panchang.tab", t); } catch { /* not saved */ } };
  const [lang, setLang] = useState<"en" | "hi">(() => (localStorage.getItem("panchang.lang") === "hi" ? "hi" : "en"));
  useEffect(() => { localStorage.setItem("panchang.lang", lang); }, [lang]);
  const [dob, setDob] = useState(() => birth?.dob ?? "");
  const [tob, setTob] = useState(() => birth?.tob ?? "");
  const [bplace, setBplace] = useState(() => birth?.place ?? "Mumbai");
  const [city, setCityState] = useState(() => localStorage.getItem("panchang.city") ?? "Mumbai");
  const setCity = (c: string) => { setCityState(c); localStorage.setItem("panchang.city", c); };
  const place = cityOf(city);
  const setBirth = (b: Birth) => { setBirthState(b); localStorage.setItem(BIRTH_KEY, JSON.stringify(b)); };

  const data = useMemo(() => {
    const noon = istDate(day, 12 * 60);
    const kt = keyTimes(day);
    const sess = sessionSlots(day, birth);
    const sc = dayScore(istDate(day, 11 * 60), birth);
    const moon = sidereal("Moon", noon);
    return { kt, sess, sc, moonNak: nakshatraOf(moon), tithi: tithiOf(istDate(day, 555)), yoga: yogaOf(istDate(day, 555)),
      horas: horas(day).filter((h) => h.end > 555 && h.start < 930) };
  }, [day, birth]);
  const { kt, sess, sc } = data;
  const [showBt, setShowBt] = useState(false);
  const bt = useMemo(() => (showBt ? backtest((niftyDaily as unknown as { d: [string, number, number][] }).d, birth) : null), [showBt, birth]);
  const best = sess.best;
  const nstats = useMemo(() => niftyStats((niftyDaily as unknown as { d: [string, number, number][] }).d), []);
  // live "now" line on the market-hours chart, moving every 30 s (owner, 22 Dec: "time aage kyu nhi ho raha")
  const nowMin = () => { const d = new Date(Date.now() + 330 * 60000); return d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60; };
  const [now, setNow] = useState(nowMin);
  useEffect(() => { const id = setInterval(() => setNow(nowMin()), 30000); return () => clearInterval(id); }, []);
  const showNow = day === todayIst() && now >= 555 && now <= 930;
  const [swiss, setSwiss] = useState<Swiss | null>(null);
  const [swissErr, setSwissErr] = useState(false);
  const [swissTry, setSwissTry] = useState(0);
  useEffect(() => {
    // the server can be waking up: try up to 5 times with a growing wait, then show Retry
    let live = true;
    setSwiss(null); setSwissErr(false);
    (async () => {
      for (let i = 0; i < 5 && live; i++) {
        try {
          const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 25000);
          const r = await fetch(`${API_BASE}/api/panchang/day?day=${day}&lat=${place.lat}&lon=${place.lon}`, { signal: ctl.signal });
          clearTimeout(to);
          if (r.ok) { const d = await r.json(); if (live) setSwiss(d); return; }
        } catch { /* retry */ }
        await new Promise((res) => setTimeout(res, 2000 * (i + 1)));
      }
      if (live) setSwissErr(true);
    })();
    return () => { live = false; };
  }, [day, swissTry, place.lat, place.lon]);
  const swissWait = swissErr
    ? <p className="muted small">Could not reach the server. <button type="button" className="tp-link" onClick={() => setSwissTry((n) => n + 1)}>Retry</button></p>
    : <p className="muted small">Loading from the server... (first load can take a few seconds)</p>;
  const chog = useMemo(() => choghadiya(day, swiss?.sunrise ?? kt.rise, swiss?.sunset ?? kt.set), [day, swiss, kt]);

  return (
    <div className="tp-page">
      <div className="tp-head">
        <div>
          <h1>Trading Panchang</h1>
          <p className="muted small">The day's sky, a market-day score and the hours to trade or avoid · {place.name} timings · Lahiri</p>
        </div>
        <div className="tp-nav">
          <button type="button" className="tp-btn" aria-label="Previous day" onClick={() => setDay(addDays(day, -1))}>‹</button>
          <input type="date" className="tp-date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          <button type="button" className="tp-btn" aria-label="Next day" onClick={() => setDay(addDays(day, 1))}>›</button>
          <button type="button" className="tp-btn" onClick={() => setDay(todayIst())}>Today</button>
          <CityPicker label="City" value={city} onChange={setCity} />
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
            <label className="tp-field"><span>Birth place</span>
              <CityPicker label="Birth place" value={bplace} onChange={setBplace} /></label>
            <button type="button" className="tp-btn tp-btn-main" disabled={!dob || !tob} onClick={() => {
              const [h, m] = tob.split(":").map(Number);
              const lon = sidereal("Moon", istDate(dob, h * 60 + m));
              setBirth({ rashi: rashiOf(lon), nakshatra: nakshatraOf(lon), dob, tob, place: bplace });
            }}>Work out my Moon</button>
            {birth && <button type="button" className="tp-btn" onClick={() => { setBirthState(null); localStorage.removeItem(BIRTH_KEY); }}>Clear</button>}
          </div>
          {birth && <span className="tp-moon-out">Your Moon: <b>{RASHIS[birth.rashi]}</b> · Nakshatra <b>{NAKSHATRAS[birth.nakshatra]}</b>
            {birth.dob ? ` · from ${birth.dob} ${birth.tob ?? ""}` : ""}</span>}
        </div>
      )}

      <PanchangTabs tab={tab} onTab={setTab} lang={lang} onLang={(l) => { setLang(l); try { localStorage.setItem("panchang.lang", l); } catch { /* not saved */ } }} />
      {tab === "today" && (<>
      {birth ? <TradeToday day={day} birthRashi={birth.rashi} /> : (
        <section className="card tp-today tp-today-mid"><div className="tp-today-main"><span className="tp-today-q">Trade today?</span>
          <span className="muted small">Add your birth details (button above) to see, each day, whether the Moon is in a good or a weak house from your Moon.</span></div></section>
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
            <li><span><i className="tp-dot info" />Tithi</span><b>{data.tithi.paksha} {data.tithi.name}</b></li>
            <li><span><i className={`tp-dot ${data.yoga.good ? "good" : "bad"}`} />Yoga</span><b>{data.yoga.name}</b></li>
            <li><span><i className="tp-dot info" />Sunrise · Sunset</span><b>{hhmm(kt.rise)} · {hhmm(kt.set)}</b></li>
            {sess.changes.map((c) => (
              <li key={`${c.kind}${c.at}`}><span><i className="tp-dot moon" />Moon → {c.kind === "nakshatra" ? NAKSHATRAS[c.to] : RASHIS[c.to]}</span><b>{hhmm(c.at)}</b></li>
            ))}
          </ul>
        </section>
      </div>

      <div className="tp-adv">
        <section className="card tp-panch">
          <div className="tp-hours-head"><h2>Panchang</h2><span className="muted small">Each element with the time it ends · Swiss Ephemeris</span></div>
          {swiss ? (
            <ul className="tp-panch-list">
              {(["tithi", "nakshatra", "yoga", "karana"] as const).map((k) => (
                <li key={k}><span className="tp-panch-k">{k[0].toUpperCase() + k.slice(1)}</span>
                  <span className="tp-panch-v">{swiss[k].map((x, i) => (
                    <span key={i}><b>{x.name}</b> <small className="muted">till {tm(x.until)}</small></span>
                  ))}</span></li>
              ))}
              <li><span className="tp-panch-k">Sunrise · Sunset</span><span className="tp-panch-v"><b>{tm(swiss.sunrise)} · {tm(swiss.sunset)}</b></span></li>
              {swiss.muhurats && (
                <li><span className="tp-panch-k">Muhurat</span><span className="tp-panch-v tp-muh">{swiss.muhurats.map((m) => (
                  <span key={m.name + m.start}><i className={`tp-dot ${m.tone}`} /><b>{m.name}</b> <small className="muted">{tm(m.start)} – {tm(m.end)}</small></span>
                ))}</span></li>
              )}
              <li><span className="tp-panch-k">Ayanamsa</span><span className="tp-panch-v"><b>Lahiri {degFmt(swiss.ayanamsa)}</b></span></li>
            </ul>
          ) : swissWait}
        </section>
        <section className="card tp-planets">
          <div className="tp-hours-head"><h2>Planets at sunrise</h2><span className="muted small">Sidereal (Lahiri) · R = retrograde</span></div>
          {swiss ? (
            <table className="tp-ptable">
              <thead><tr><th>Planet</th><th>Rashi</th><th>Degree</th><th>Nakshatra</th><th>Pada</th></tr></thead>
              <tbody>{swiss.planets.map((p) => (
                <tr key={p.name}>
                  <td><i className="tp-pglyph" style={{ background: P_STYLE[p.name]?.color }}>{P_STYLE[p.name]?.glyph}</i>{p.name}{p.retro && p.name !== "Rahu" && p.name !== "Ketu" ? <span className="tp-retro">R</span> : null}</td>
                  <td>{p.rashi}</td><td>{degFmt(p.deg)}</td><td>{p.nakshatra}</td><td>{p.pada}</td>
                </tr>
              ))}</tbody>
            </table>
          ) : swissWait}
        </section>
      </div>
      </>)}
      {tab === "hours" && (<>
      <section className="card tp-hours">
        <div className="tp-hours-head"><h2>Market hours</h2><span className="muted small">Bar height is the score of each stretch of the session. Tap a bar for detail.</span></div>
        <div className="tp-chart">
          <div className="tp-line good" style={{ bottom: "62%" }}><span>62 favourable</span></div>
          <div className="tp-line bad" style={{ bottom: "45%" }}><span>45 avoid below</span></div>
          {sess.slots.map((s) => (
            <div key={s.start} className="tp-col" style={{ flex: s.end - s.start }}
              title={`${hhmm(s.start)} – ${hhmm(s.end)} · ${s.score}${s.notes.length ? ` · ${s.notes.join(", ")}` : ""}`}>
              <div className={`tp-barv ${s.score >= 62 ? "good" : s.score >= 45 ? "mid" : "bad"}${best && s.start === best.start ? " best" : ""}${showNow && now >= s.start && now < s.end ? " now" : ""}`} style={{ height: `${Math.max(s.score, 8)}%` }}>
                <span>{s.score}</span>
              </div>
            </div>
          ))}
          {showNow && (
            <div className="tp-now" style={{ left: `${((now - 555) / 375) * 100}%` }}>
              <span>Now {hhmm(now)}</span>
            </div>
          )}
          {sess.changes.map((c) => (
            <div key={c.at} className="tp-marker" style={{ left: `${((c.at - 555) / 375) * 100}%` }}>
              <span>Moon → {c.kind === "nakshatra" ? NAKSHATRAS[c.to] : RASHIS[c.to]} {hhmm(c.at)}</span>
            </div>
          ))}
        </div>
        <div className="tp-axis"><span>09:15</span><span>10:30</span><span>11:45</span><span>13:00</span><span>14:15</span><span>15:30</span></div>
      </section>
      <section className="card tp-hora">
        <div className="tp-hours-head"><h2>Hora in market hours</h2><span className="muted small">Each planetary hour has a ruling planet - many astro traders time intraday entries by it.</span></div>
        <div className="tp-hora-row">
          {data.horas.map((h) => {
            const note = HORA_NOTE[h.lord];
            return (
              <div key={h.start} className={`tp-hora-cell ${note?.tone ?? "mid"}`} style={{ flex: Math.min(h.end, 930) - Math.max(h.start, 555) }}>
                <span className="tp-hora-lord"><i style={{ background: P_STYLE[h.lord].color }}>{P_STYLE[h.lord].glyph}</i>{h.lord}</span>
                <small>{hhmm(Math.max(h.start, 555))} – {hhmm(Math.min(h.end, 930))}</small>
                <small className="tp-hora-note">{note?.text}</small>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card tp-chog">
        <div className="tp-hours-head"><h2>Choghadiya</h2><span className="muted small">Amrit, Shubh, Labh are good · Char neutral · Udveg, Rog, Kaal avoid. Market hours are marked.</span></div>
        {(["day", "night"] as const).map((half) => (
          <div key={half} className="tp-chog-block">
            <div className="tp-label">{half === "day" ? "Day" : "Night"}</div>
            <div className="tp-chog-grid">
              {chog[half].map((c) => (
                <div key={c.start} className={`tp-chog-cell ${CHOG_TONE[c.name]}${half === "day" && c.end > 555 && c.start < 930 ? " mkt" : ""}`}>
                  <b>{c.name}</b><small>{tm(c.start)} – {tm(c.end)}</small>
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>
      </>)}
      {tab === "kundali" && (<>
      {swiss && <PlanetSectors planets={swiss.planets} />}
      {birth?.dob && birth.tob ? <Kundali dob={birth.dob} tob={birth.tob} place={birth.place ?? "Mumbai"} day={day} /> : (
        <section className="card tp-kundali"><div className="tp-hours-head"><h2>Your Kundali</h2>
          <span className="muted small">Add your birth date, time and place to see your Lagna, D1 / D9 charts, dasha, Ashtakavarga and today's transits.</span></div>
          <button type="button" className="tp-btn tp-btn-main" onClick={() => setEditing(true)}>Add birth details</button></section>
      )}
      </>)}
      {tab === "days" && (<>
      <BigDays from={todayIst()} stats={nstats.big} />
      </>)}
      {tab === "test" && (<>
      <NiftyBy stats={nstats} today={{ nak: NAKSHATRAS[data.moonNak], tithi: `${data.tithi.paksha} ${data.tithi.name}` }} />
      <StockBy today={{ nak: NAKSHATRAS[data.moonNak], tithi: `${data.tithi.paksha} ${data.tithi.name}` }} />
      <section className="card tp-bt">
        <div className="tp-hours-head"><h2>Does it work? Nifty backtest</h2>
          <span className="muted small">Every trading day since Oct 2020, grouped by its {birth ? "personal" : "market"} score: how often Nifty closed up and the average move.</span></div>
        {!bt ? <button type="button" className="tp-btn tp-btn-main" onClick={() => setShowBt(true)}>Run the backtest</button> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Score band</th><th className="num-cell">Days</th><th className="num-cell">Nifty up</th><th className="num-cell">Avg move</th><th className="num-cell">Avg size of move</th></tr></thead>
                <tbody>
                  {bt.rows.map((r) => (
                    <tr key={r.label}><td>{r.label}</td><td className="num-cell">{r.days}</td>
                      <td className="num-cell"><b>{r.up.toFixed(0)}%</b></td>
                      <td className={`num-cell ${r.avg >= 0 ? "text-success" : "text-danger"}`}>{r.avg >= 0 ? "+" : ""}{r.avg.toFixed(2)}%</td>
                      <td className="num-cell">{r.avgAbs.toFixed(2)}%</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small">{bt.total} days, {bt.from} to {bt.to}, NSE closes. If the bands look alike, the score is not telling Nifty's direction - use it for your own discipline and timing, not as a signal.</p>
          </>
        )}
      </section>

      </>)}
      {tab === "guide" && (<>
      {/* owner, 2026-12-21: "niche iska likha hua bhi aana chahiye ki yah kaise kam aayega apki trading me" + "hindi me bhi or score kya hai" */}
      <section className="card tp-guide">
        <div className="tp-guide-head">
          <h2>{lang === "hi" ? "स्कोर क्या है और यह ट्रेडिंग में कैसे काम आएगा" : "What the score is and how it helps your trading"}</h2>
          <div className="aw-seg" role="tablist" aria-label="Language">
            <button type="button" className={lang === "en" ? "active" : ""} onClick={() => setLang("en")}>English</button>
            <button type="button" className={lang === "hi" ? "active" : ""} onClick={() => setLang("hi")}>हिंदी</button>
          </div>
        </div>
        <div className="tp-score-explain">
          {(lang === "hi" ? GUIDE_HI : GUIDE_EN).score.map((x) => <p key={x}>{x}</p>)}
        </div>
        <div className="tp-guide-grid">
          {(lang === "hi" ? GUIDE_HI : GUIDE_EN).tips.map(([t, d]) => <div key={t}><b>{t}</b><p>{d}</p></div>)}
        </div>
      </section>
      </>)}
      <p className="muted small">For interest and timing awareness only, not investment advice. Positions are computed in the browser and can differ from a printed panchang by a few minutes.</p>
    </div>
  );
}
