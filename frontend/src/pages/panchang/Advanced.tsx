import { useEffect, useMemo, useState } from "react";
import { NAKSHATRAS, istDate, nakshatraOf, sidereal, tithiOf, hhmm } from "./astro";

/** Advanced panchang pieces (owner, 22 Dec 2026: "hnn sab karo or advanced"): the birth chart from the Swiss Ephemeris
 *  (lagna, D1 + D9, dasha, ashtakavarga, transits), big days ahead, Nifty by nakshatra / tithi, planets and sectors. */

const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";

export const CITIES: { name: string; lat: number; lon: number }[] = [
  { name: "Mumbai", lat: 19.076, lon: 72.8777 }, { name: "Delhi", lat: 28.6139, lon: 77.209 }, { name: "Kolkata", lat: 22.5726, lon: 88.3639 },
  { name: "Chennai", lat: 13.0827, lon: 80.2707 }, { name: "Bengaluru", lat: 12.9716, lon: 77.5946 }, { name: "Hyderabad", lat: 17.385, lon: 78.4867 },
  { name: "Ahmedabad", lat: 23.0225, lon: 72.5714 }, { name: "Pune", lat: 18.5204, lon: 73.8567 }, { name: "Jaipur", lat: 26.9124, lon: 75.7873 },
  { name: "Lucknow", lat: 26.8467, lon: 80.9462 }, { name: "Indore", lat: 22.7196, lon: 75.8577 }, { name: "Bhopal", lat: 23.2599, lon: 77.4126 },
  { name: "Surat", lat: 21.1702, lon: 72.8311 }, { name: "Nagpur", lat: 21.1458, lon: 79.0882 }, { name: "Chandigarh", lat: 30.7333, lon: 76.7794 },
  { name: "Patna", lat: 25.5941, lon: 85.1376 }, { name: "Ranchi", lat: 23.3441, lon: 85.3096 }, { name: "Bhubaneswar", lat: 20.2961, lon: 85.8245 },
  { name: "Guwahati", lat: 26.1445, lon: 91.7362 }, { name: "Kochi", lat: 9.9312, lon: 76.2673 }, { name: "Varanasi", lat: 25.3176, lon: 82.9739 },
  { name: "Dahod (Gujarat)", lat: 22.8355, lon: 74.255 }, { name: "Petlawad (Jhabua)", lat: 23.0115, lon: 74.7977 },
  { name: "Jhabua", lat: 22.7677, lon: 74.5909 },
  { name: "Udaipur", lat: 24.5854, lon: 73.7125 }, { name: "Raipur", lat: 21.2514, lon: 81.6296 }, { name: "Dehradun", lat: 30.3165, lon: 78.0322 },
];
export const cityOf = (name?: string) => CITIES.find((c) => c.name === name) ?? CITIES[0];

const RASHI_ORDER = ["Mesha", "Vrishabha", "Mithuna", "Karka", "Simha", "Kanya", "Tula", "Vrishchika", "Dhanu", "Makara", "Kumbha", "Meena"];
const SHORT: Record<string, string> = { Lagna: "Asc", Sun: "Su", Moon: "Mo", Mars: "Ma", Mercury: "Me", Jupiter: "Ju", Venus: "Ve", Saturn: "Sa", Rahu: "Ra", Ketu: "Ke" };

type NatalPlanet = { name: string; rashi: string; deg: number; house: number; nakshatra: string; pada: number; navamsa: string; retro: boolean; dignity: string };
type Transit = { name: string; rashi: string; deg: number; house: number; house_note: string; from_moon: number; bindus: number | null; sav: number; retro: boolean; dignity: string };
type Natal = {
  lagna: string; planets: NatalPlanet[]; transit: Transit[];
  ashtakavarga: { bav: Record<string, number[]>; sav: number[]; signs: string[] };
  dasha: { maha: { lord: string; start: string; end: string; antar: { lord: string; start: string; end: string }[] }[];
    current: { maha: string | null; maha_end: string | null; antar: string | null; antar_end: string | null } };
};
type BigDay = { day: string; at?: number; kind: "eclipse" | "moon" | "ingress" | "station"; title: string; planet: string };

function useJson<T>(url: string | null): { data: T | null; err: boolean; retry: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!url) { setData(null); return; }
    let live = true;
    setData(null); setErr(false);
    (async () => {
      for (let i = 0; i < 5 && live; i++) {
        try {
          const r = await fetch(url);
          if (r.ok) { const d = await r.json(); if (live) setData(d); return; }
        } catch { /* retry */ }
        await new Promise((res) => setTimeout(res, 2000 * (i + 1)));
      }
      if (live) setErr(true);
    })();
    return () => { live = false; };
  }, [url, n]);
  return { data, err, retry: () => setN((x) => x + 1) };
}

function Wait({ err, retry }: { err: boolean; retry: () => void }) {
  return err
    ? <p className="muted small">Could not reach the server. <button type="button" className="tp-link" onClick={retry}>Retry</button></p>
    : <p className="muted small">Loading from the server... (first load can take a few seconds)</p>;
}

/** South-Indian chart: the signs sit in fixed boxes round a 4 x 4 grid, the lagna box is marked. */
const GRID: (number | null)[] = [11, 0, 1, 2, 10, null, null, 3, 9, null, null, 4, 8, 7, 6, 5];
function Chart({ title, lagna, placed }: { title: string; lagna: string; placed: Record<string, string[]> }) {
  const lag = RASHI_ORDER.indexOf(lagna);
  return (
    <div className="tp-kchart">
      {GRID.map((s, i) => s === null
        ? (i === 5 ? <div key={i} className="tp-kcenter"><b>{title}</b><small>Lagna {lagna}</small></div> : null)
        : (
          <div key={i} className={`tp-kbox${s === lag ? " lag" : ""}`}>
            <small>{RASHI_ORDER[s]}{s === lag ? " · Asc" : ""}</small>
            <span>{(placed[RASHI_ORDER[s]] ?? []).filter((p) => p !== "Lagna").map((p) => SHORT[p] ?? p).join(" ")}</span>
          </div>
        ))}
    </div>
  );
}

const HOUSE_TONE = (h: number) => ([2, 5, 9, 11].includes(h) ? "good" : [6, 8, 12].includes(h) ? "bad" : "mid");

export function Kundali({ dob, tob, place, day }: { dob: string; tob: string; place: string; day: string }) {
  const c = cityOf(place);
  const { data: n, err, retry } = useJson<Natal>(`${API_BASE}/api/panchang/natal?dob=${dob}&tob=${tob}&lat=${c.lat}&lon=${c.lon}&day=${day}`);
  const charts = useMemo(() => {
    if (!n) return null;
    const d1: Record<string, string[]> = {}, d9: Record<string, string[]> = {};
    for (const p of n.planets) { (d1[p.rashi] ??= []).push(p.name); (d9[p.navamsa] ??= []).push(p.name); }
    const lagNav = n.planets.find((p) => p.name === "Lagna")?.navamsa ?? n.lagna;
    return { d1, d9, lagNav };
  }, [n]);
  // transit strength: each of the 7 planets' bindus in the sign it is passing (4 is average, 8 the best)
  const strength = useMemo(() => {
    if (!n) return null;
    const rows = n.transit.filter((t) => t.bindus !== null);
    const avg = rows.reduce((a, t) => a + (t.bindus ?? 0), 0) / rows.length;
    return Math.round((avg / 8) * 100);
  }, [n]);

  if (!n || !charts) return <section className="card tp-kundali"><div className="tp-hours-head"><h2>Your Kundali</h2></div><Wait err={err} retry={retry} /></section>;
  const cur = n.dasha.current;
  return (
    <>
      <section className="card tp-kundali">
        <div className="tp-hours-head"><h2>Your Kundali</h2><span className="muted small">Born {dob} {tob} · {c.name} · Lagna <b>{n.lagna}</b> · Swiss Ephemeris, Lahiri, whole-sign houses</span></div>
        <div className="tp-kgrid">
          <Chart title="Rashi (D1)" lagna={n.lagna} placed={charts.d1} />
          <Chart title="Navamsa (D9)" lagna={charts.lagNav} placed={charts.d9} />
          <div className="tp-dasha">
            <div className="tp-label">Vimshottari dasha</div>
            <div className="tp-dasha-now"><small>Running now</small><b>{cur.maha} / {cur.antar}</b>
              <span className="muted small">{cur.maha} maha dasha till {cur.maha_end} · {cur.antar} antar till {cur.antar_end}</span></div>
            <ul className="tp-dasha-list">
              {n.dasha.maha.slice(0, 9).map((m) => (
                <li key={m.start} className={m.lord === cur.maha && m.start <= day && day < m.end ? "on" : ""}><span>{m.lord}</span><small>{m.start.slice(0, 4)} – {m.end.slice(0, 4)}</small></li>
              ))}
            </ul>
          </div>
        </div>
        <table className="tp-ptable">
          <thead><tr><th>Planet</th><th>Rashi</th><th>Degree</th><th>House</th><th>Nakshatra</th><th>Navamsa</th><th>Strength</th></tr></thead>
          <tbody>{n.planets.map((p) => (
            <tr key={p.name}><td>{p.name}{p.retro && p.name !== "Rahu" && p.name !== "Ketu" ? <span className="tp-retro">R</span> : null}</td>
              <td>{p.rashi}</td><td>{Math.floor(p.deg)}°{String(Math.floor((p.deg % 1) * 60)).padStart(2, "0")}'</td><td>{p.house}</td>
              <td>{p.nakshatra} {p.pada}</td><td>{p.navamsa}</td>
              <td>{p.dignity ? <span className={`tp-dig ${p.dignity === "Debilitated" ? "bad" : "good"}`}>{p.dignity}</span> : <span className="muted">-</span>}</td></tr>
          ))}</tbody>
        </table>
      </section>

      <div className="tp-adv">
        <section className="card tp-transit">
          <div className="tp-hours-head"><h2>Today's transits in your chart</h2>
            <span className="muted small">Transit strength <b className={strength! >= 55 ? "up" : strength! < 45 ? "down" : ""}>{strength}</b> / 100 · bindus 4+ support, under 4 weak</span></div>
          <table className="tp-ptable">
            <thead><tr><th>Planet</th><th>Passing</th><th>House</th><th>Bindus</th><th>Sign total</th></tr></thead>
            <tbody>{n.transit.map((t) => (
              <tr key={t.name}><td>{t.name}{t.retro && t.name !== "Rahu" && t.name !== "Ketu" ? <span className="tp-retro">R</span> : null}</td>
                <td>{t.rashi}</td>
                <td><span className={`tp-dig ${HOUSE_TONE(t.house)}`}>{t.house} · {t.house_note}</span></td>
                <td>{t.bindus === null ? <span className="muted">-</span> : <b className={t.bindus >= 4 ? "up" : "down"}>{t.bindus}</b>}</td>
                <td className={t.sav >= 28 ? "up" : "down"}>{t.sav}</td></tr>
            ))}</tbody>
          </table>
          <p className="muted small">Trading houses: 2 wealth, 5 speculation, 11 gains are helpful; 8 sudden loss and 12 expenses call for care. A sign total of 28+ is above average.</p>
        </section>
        <section className="card tp-ashtak">
          <div className="tp-hours-head"><h2>Ashtakavarga</h2><span className="muted small">Bindus each planet gets in each sign · today's sign outlined</span></div>
          <div className="tp-ashtak-wrap">
            <table className="tp-ptable tp-ashtak-t">
              <thead><tr><th></th>{n.ashtakavarga.signs.map((s) => <th key={s} title={s}>{s.slice(0, 3)}</th>)}</tr></thead>
              <tbody>
                {Object.entries(n.ashtakavarga.bav).map(([p, row]) => {
                  const tr = n.transit.find((t) => t.name === p);
                  return (
                    <tr key={p}><td>{SHORT[p]}</td>{row.map((v, i) => (
                      <td key={i} className={`${v >= 5 ? "up" : v <= 2 ? "down" : ""}${tr && RASHI_ORDER[i] === tr.rashi ? " here" : ""}`}>{v}</td>
                    ))}</tr>
                  );
                })}
                <tr className="tp-sav"><td>Total</td>{n.ashtakavarga.sav.map((v, i) => <td key={i} className={v >= 28 ? "up" : "down"}>{v}</td>)}</tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}

// ---- Big days ahead ----
const KIND_LABEL: Record<BigDay["kind"], string> = { eclipse: "Eclipse", moon: "Moon", ingress: "Sign change", station: "Retro / direct" };
export function BigDays({ from, stats }: { from: string; stats: { amavasya: number; purnima: number; all: number } }) {
  const { data, err, retry } = useJson<BigDay[]>(`${API_BASE}/api/panchang/events?start=${from}&days=90`);
  return (
    <section className="card tp-bigdays">
      <div className="tp-hours-head"><h2>Big days ahead</h2>
        <span className="muted small">Next 90 days · Nifty's average move since 2020: all days {stats.all.toFixed(2)}% · Amavasya {stats.amavasya.toFixed(2)}% · Purnima {stats.purnima.toFixed(2)}%</span></div>
      {!data ? <Wait err={err} retry={retry} /> : (
        <div className="tp-bd-list">
          {data.map((e, i) => (
            <div key={i} className={`tp-bd ${e.kind}`}>
              <div className="tp-bd-date"><b>{new Date(`${e.day}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })}</b>
                <small>{new Date(`${e.day}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" })}</small></div>
              <div><b>{e.title}</b><small className="muted">{KIND_LABEL[e.kind]}{e.at !== undefined ? ` · ${hhmm(e.at % 1440)} IST` : ""}</small></div>
            </div>
          ))}
        </div>
      )}
      <p className="muted small">Eclipses, new and full Moon, retrograde turns and sign changes are said to bring bigger moves - treat them as days to size down, not as a direction.</p>
    </section>
  );
}

// ---- Nifty by nakshatra and tithi ----
type Row = { key: string; n: number; up: number; avg: number; abs: number };
export function niftyStats(series: [string, number, number][]) {
  const nak: Record<number, number[]> = {}, tit: Record<string, number[]> = {};
  const all: number[] = [];
  for (const [day, o, c] of series) {
    if (!o) continue;
    const mv = ((c - o) / o) * 100;
    const t = istDate(day, 12 * 60);
    (nak[nakshatraOf(sidereal("Moon", t))] ??= []).push(mv);
    const ti = tithiOf(istDate(day, 555));
    (tit[`${ti.paksha} ${ti.name}`] ??= []).push(mv);
    all.push(mv);
  }
  const row = (key: string, xs: number[]): Row => ({ key, n: xs.length, up: (xs.filter((x) => x > 0).length / xs.length) * 100,
    avg: xs.reduce((a, b) => a + b, 0) / xs.length, abs: xs.reduce((a, b) => a + Math.abs(b), 0) / xs.length });
  const absAll = all.reduce((a, b) => a + Math.abs(b), 0) / all.length;
  const pick = (k: string) => (tit[k] ? row(k, tit[k]).abs : absAll);
  return {
    nak: Object.entries(nak).map(([k, xs]) => row(NAKSHATRAS[Number(k)], xs)),
    tithi: Object.entries(tit).map(([k, xs]) => row(k, xs)),
    allUp: (all.filter((x) => x > 0).length / all.length) * 100, absAll, days: all.length,
    big: { all: absAll, amavasya: pick("Krishna Amavasya"), purnima: pick("Shukla Purnima") },
  };
}

export function NiftyBy({ stats, today }: { stats: ReturnType<typeof niftyStats>; today: { nak: string; tithi: string } }) {
  const [by, setBy] = useState<"nak" | "tithi">("nak");
  const [sort, setSort] = useState<"up" | "abs">("up");
  const rows = [...stats[by]].filter((r) => r.n >= 8).sort((a, b) => b[sort] - a[sort]);
  const cur = by === "nak" ? today.nak : today.tithi;
  return (
    <section className="card tp-nifty">
      <div className="tp-hours-head"><h2>Nifty by {by === "nak" ? "nakshatra" : "tithi"}</h2>
        <span className="muted small">{stats.days} trading days since Oct 2020 · all days: up {stats.allUp.toFixed(0)}%, average move {stats.absAll.toFixed(2)}% · today outlined</span></div>
      <div className="tp-seg">
        <button type="button" className={by === "nak" ? "on" : ""} onClick={() => setBy("nak")}>Nakshatra</button>
        <button type="button" className={by === "tithi" ? "on" : ""} onClick={() => setBy("tithi")}>Tithi</button>
        <span className="tp-seg-gap" />
        <button type="button" className={sort === "up" ? "on" : ""} onClick={() => setSort("up")}>Sort by up %</button>
        <button type="button" className={sort === "abs" ? "on" : ""} onClick={() => setSort("abs")}>Sort by move size</button>
      </div>
      <div className="tp-nifty-grid">
        {rows.map((r) => (
          <div key={r.key} className={`tp-nrow${r.key === cur ? " here" : ""}`}>
            <span className="tp-nname">{r.key}</span>
            <span className="tp-nbar"><i style={{ width: `${r.up}%` }} className={r.up >= 58 ? "good" : r.up <= 46 ? "bad" : "mid"} /></span>
            <span className={r.up >= 58 ? "up" : r.up <= 46 ? "down" : ""}>{r.up.toFixed(0)}% up</span>
            <span className="muted">{r.abs.toFixed(2)}% move</span>
            <span className="muted small">{r.n} days</span>
          </div>
        ))}
      </div>
      <p className="muted small">With 40-60 days in each group, a gap of a few percent from {stats.allUp.toFixed(0)}% is normal chance. Only lean on a group that stays far away from it, and check it again as more days come in.</p>
    </section>
  );
}

// ---- Planets and sectors ----
const SECTOR_OF: Record<string, string> = {
  Sun: "PSU, Power, Govt", Moon: "FMCG, Dairy, Pharma", Mars: "Defence, Realty, Metals", Mercury: "IT, Telecom, Media",
  Jupiter: "Banks, Finance, Insurance", Venus: "Auto, Consumer, Hotels", Saturn: "Oil & Gas, Infra, Metals", Rahu: "Tech, Chemicals, Aviation", Ketu: "Pharma, Spiritual, Niche",
};
export function PlanetSectors({ planets }: { planets: { name: string; rashi: string; retro: boolean }[] }) {
  const EX: Record<string, number> = { Sun: 0, Moon: 1, Mars: 9, Mercury: 5, Jupiter: 3, Venus: 11, Saturn: 6 };
  const OWN: Record<string, number[]> = { Sun: [4], Moon: [3], Mars: [0, 7], Mercury: [2, 5], Jupiter: [8, 11], Venus: [1, 6], Saturn: [9, 10] };
  const rows = planets.map((p) => {
    const s = RASHI_ORDER.indexOf(p.rashi);
    let pts = 0, note = "Neutral";
    if (p.name in EX) {
      if (s === EX[p.name]) { pts = 2; note = "Exalted"; } else if (s === (EX[p.name] + 6) % 12) { pts = -2; note = "Debilitated"; } else if (OWN[p.name].includes(s)) { pts = 1; note = "Own sign"; }
      if (p.retro) { pts -= 1; note += " · retrograde"; }
    }
    return { ...p, pts, note };
  }).sort((a, b) => b.pts - a.pts);
  return (
    <section className="card tp-sectors">
      <div className="tp-hours-head"><h2>Planets and sectors</h2><span className="muted small">Traditional links · a strong planet is said to favour its sectors - check them against Strong / Leading sectors</span></div>
      <div className="tp-sec-grid">
        {rows.map((r) => (
          <div key={r.name} className={`tp-sec ${r.pts > 0 ? "good" : r.pts < 0 ? "bad" : "mid"}`}>
            <div><b>{r.name}</b><small>{r.rashi} · {r.note}</small></div>
            <span>{SECTOR_OF[r.name]}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
