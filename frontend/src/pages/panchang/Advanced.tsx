import { useEffect, useMemo, useState } from "react";
import { AstroChart, type AstroTf } from "../../chart/AstroChart";
import { StockLogo } from "../../components/StockLogo";
import { isFno } from "../../components/MarketTabs";
import { FNO_SYMBOLS } from "../../data_fno";
import { NAKSHATRAS, RASHIS, istDate, nakshatraOf, rashiOf, sidereal, tithiOf, hhmm } from "./astro";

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
  { name: "Rajgarh (Dhar)", lat: 22.678, lon: 74.945 }, { name: "Biaora (Rajgarh)", lat: 23.9204, lon: 76.9104 },
  // every district headquarters of Madhya Pradesh and Gujarat (owner, 22 Dec 2026)
  { name: "Agar Malwa (MP)", lat: 23.71, lon: 76.01 },
  { name: "Alirajpur (MP)", lat: 22.31, lon: 74.36 },
  { name: "Anuppur (MP)", lat: 23.10, lon: 81.69 },
  { name: "Ashoknagar (MP)", lat: 24.58, lon: 77.73 },
  { name: "Balaghat (MP)", lat: 21.81, lon: 80.18 },
  { name: "Barwani (MP)", lat: 22.03, lon: 74.90 },
  { name: "Betul (MP)", lat: 21.91, lon: 77.90 },
  { name: "Bhind (MP)", lat: 26.56, lon: 78.79 },
  { name: "Burhanpur (MP)", lat: 21.31, lon: 76.23 },
  { name: "Chhatarpur (MP)", lat: 24.92, lon: 79.58 },
  { name: "Chhindwara (MP)", lat: 22.06, lon: 78.94 },
  { name: "Damoh (MP)", lat: 23.83, lon: 79.44 },
  { name: "Datia (MP)", lat: 25.67, lon: 78.46 },
  { name: "Dewas (MP)", lat: 22.97, lon: 76.05 },
  { name: "Dhar (MP)", lat: 22.60, lon: 75.30 },
  { name: "Dindori (MP)", lat: 22.94, lon: 81.08 },
  { name: "Guna (MP)", lat: 24.65, lon: 77.31 },
  { name: "Gwalior (MP)", lat: 26.22, lon: 78.18 },
  { name: "Harda (MP)", lat: 22.34, lon: 77.09 },
  { name: "Narmadapuram (MP)", lat: 22.75, lon: 77.72 },
  { name: "Jabalpur (MP)", lat: 23.18, lon: 79.99 },
  { name: "Katni (MP)", lat: 23.83, lon: 80.39 },
  { name: "Khandwa (MP)", lat: 21.83, lon: 76.35 },
  { name: "Khargone (MP)", lat: 21.82, lon: 75.61 },
  { name: "Maihar (MP)", lat: 24.27, lon: 80.76 },
  { name: "Mandla (MP)", lat: 22.60, lon: 80.37 },
  { name: "Mandsaur (MP)", lat: 24.07, lon: 75.07 },
  { name: "Mauganj (MP)", lat: 24.67, lon: 81.88 },
  { name: "Morena (MP)", lat: 26.50, lon: 78.00 },
  { name: "Narsinghpur (MP)", lat: 22.95, lon: 79.19 },
  { name: "Neemuch (MP)", lat: 24.47, lon: 74.87 },
  { name: "Niwari (MP)", lat: 25.36, lon: 78.80 },
  { name: "Pandhurna (MP)", lat: 21.60, lon: 78.52 },
  { name: "Panna (MP)", lat: 24.72, lon: 80.19 },
  { name: "Raisen (MP)", lat: 23.33, lon: 77.79 },
  { name: "Rajgarh (MP)", lat: 24.01, lon: 76.73 },
  { name: "Ratlam (MP)", lat: 23.33, lon: 75.04 },
  { name: "Rewa (MP)", lat: 24.53, lon: 81.30 },
  { name: "Sagar (MP)", lat: 23.84, lon: 78.74 },
  { name: "Satna (MP)", lat: 24.60, lon: 80.83 },
  { name: "Sehore (MP)", lat: 23.20, lon: 77.08 },
  { name: "Seoni (MP)", lat: 22.09, lon: 79.54 },
  { name: "Shahdol (MP)", lat: 23.30, lon: 81.36 },
  { name: "Shajapur (MP)", lat: 23.43, lon: 76.27 },
  { name: "Sheopur (MP)", lat: 25.67, lon: 76.70 },
  { name: "Shivpuri (MP)", lat: 25.42, lon: 77.66 },
  { name: "Sidhi (MP)", lat: 24.40, lon: 81.88 },
  { name: "Singrauli (MP)", lat: 24.20, lon: 82.67 },
  { name: "Tikamgarh (MP)", lat: 24.74, lon: 78.83 },
  { name: "Ujjain (MP)", lat: 23.18, lon: 75.78 },
  { name: "Umaria (MP)", lat: 23.52, lon: 80.84 },
  { name: "Vidisha (MP)", lat: 23.52, lon: 77.81 },
  { name: "Amreli (Gujarat)", lat: 21.60, lon: 71.22 },
  { name: "Anand (Gujarat)", lat: 22.56, lon: 72.95 },
  { name: "Modasa (Aravalli) (Gujarat)", lat: 23.46, lon: 73.30 },
  { name: "Palanpur (Banaskantha) (Gujarat)", lat: 24.17, lon: 72.43 },
  { name: "Bharuch (Gujarat)", lat: 21.71, lon: 72.98 },
  { name: "Bhavnagar (Gujarat)", lat: 21.76, lon: 72.15 },
  { name: "Botad (Gujarat)", lat: 22.17, lon: 71.67 },
  { name: "Chhota Udaipur (Gujarat)", lat: 22.30, lon: 74.01 },
  { name: "Khambhalia (Dwarka) (Gujarat)", lat: 22.20, lon: 69.65 },
  { name: "Gandhinagar (Gujarat)", lat: 23.22, lon: 72.65 },
  { name: "Veraval (Gir Somnath) (Gujarat)", lat: 20.91, lon: 70.37 },
  { name: "Jamnagar (Gujarat)", lat: 22.47, lon: 70.06 },
  { name: "Junagadh (Gujarat)", lat: 21.52, lon: 70.46 },
  { name: "Nadiad (Kheda) (Gujarat)", lat: 22.69, lon: 72.86 },
  { name: "Bhuj (Kutch) (Gujarat)", lat: 23.24, lon: 69.67 },
  { name: "Lunawada (Mahisagar) (Gujarat)", lat: 23.13, lon: 73.61 },
  { name: "Mehsana (Gujarat)", lat: 23.59, lon: 72.37 },
  { name: "Morbi (Gujarat)", lat: 22.82, lon: 70.84 },
  { name: "Rajpipla (Narmada) (Gujarat)", lat: 21.87, lon: 73.50 },
  { name: "Navsari (Gujarat)", lat: 20.95, lon: 72.92 },
  { name: "Godhra (Panchmahal) (Gujarat)", lat: 22.78, lon: 73.61 },
  { name: "Patan (Gujarat)", lat: 23.85, lon: 72.13 },
  { name: "Porbandar (Gujarat)", lat: 21.64, lon: 69.61 },
  { name: "Rajkot (Gujarat)", lat: 22.30, lon: 70.80 },
  { name: "Himmatnagar (Sabarkantha) (Gujarat)", lat: 23.60, lon: 72.97 },
  { name: "Surendranagar (Gujarat)", lat: 22.73, lon: 71.64 },
  { name: "Vyara (Tapi) (Gujarat)", lat: 21.11, lon: 73.39 },
  { name: "Ahwa (Dang) (Gujarat)", lat: 20.76, lon: 73.69 },
  { name: "Vadodara (Gujarat)", lat: 22.31, lon: 73.18 },
  { name: "Valsad (Gujarat)", lat: 20.59, lon: 72.93 },
  { name: "Udaipur", lat: 24.5854, lon: 73.7125 }, { name: "Raipur", lat: 21.2514, lon: 81.6296 }, { name: "Dehradun", lat: 30.3165, lon: 78.0322 },
];
/** A place box you can type into: matches any part of the name, ignoring case ("dah" finds Dahod). */
export function CityPicker({ value, onChange, label }: { value: string; onChange: (name: string) => void; label?: string }) {
  const [q, setQ] = useState(value);
  const [open, setOpen] = useState(false);
  useEffect(() => { setQ(value); }, [value]);
  const t = q.trim().toLowerCase();
  const hits = (t && t !== value.toLowerCase() ? CITIES.filter((c) => c.name.toLowerCase().includes(t)) : CITIES).slice(0, 60);
  const pick = (name: string) => { onChange(name); setQ(name); setOpen(false); };
  return (
    <div className="tp-city">
      <input type="search" className="tp-date" aria-label={label ?? "Place"} placeholder="Search a city or district" value={q}
        onFocus={(e) => { setOpen(true); e.currentTarget.select(); }} onBlur={() => setTimeout(() => { setOpen(false); setQ(value); }, 150)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) pick(hits[0].name); if (e.key === "Escape") setOpen(false); }} />
      {open && (
        <ul className="tp-city-list" role="listbox">
          {hits.length ? hits.map((c) => (
            <li key={c.name} role="option" aria-selected={c.name === value} className={c.name === value ? "on" : ""}
              onMouseDown={(e) => { e.preventDefault(); pick(c.name); }}>{c.name}</li>
          )) : <li className="muted">No place found</li>}
        </ul>
      )}
    </div>
  );
}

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

export function NiftyBy({ stats, today, name = "Nifty", since = " since Oct 2020", children }: { stats: ReturnType<typeof niftyStats>; today: { nak: string; tithi: string }; name?: string; since?: string; children?: React.ReactNode }) {
  const [by, setBy] = useState<"nak" | "tithi">("nak");
  const [sort, setSort] = useState<"up" | "abs">("up");
  const [open, setOpen] = useState<string | null>(null);
  const rows = [...stats[by]].filter((r) => r.n >= 8).sort((a, b) => b[sort] - a[sort]);
  const cur = by === "nak" ? today.nak : today.tithi;
  return (
    <section className="card tp-nifty">
      <div className="tp-hours-head"><h2>{name} by {by === "nak" ? "nakshatra" : "tithi"}</h2>
        <span className="muted small">{stats.days} trading days{since} · all days: up {stats.allUp.toFixed(0)}%, average move {stats.absAll.toFixed(2)}% · today outlined</span></div>
      {children}
      <div className="tp-seg">
        <button type="button" className={by === "nak" ? "on" : ""} onClick={() => setBy("nak")}>Nakshatra</button>
        <button type="button" className={by === "tithi" ? "on" : ""} onClick={() => setBy("tithi")}>Tithi</button>
        <span className="tp-seg-gap" />
        <button type="button" className={sort === "up" ? "on" : ""} onClick={() => setSort("up")}>Sort by up %</button>
        <button type="button" className={sort === "abs" ? "on" : ""} onClick={() => setSort("abs")}>Sort by move size</button>
      </div>
      <div className="tp-nifty-grid">
        {rows.map((r) => (
          <div key={r.key} className="tp-nwrap">
          <button type="button" className={`tp-nrow${r.key === cur ? " here" : ""}${by === "nak" ? " tap" : ""}${open === r.key ? " open" : ""}`} disabled={by !== "nak"} onClick={() => setOpen(open === r.key ? null : r.key)} aria-expanded={open === r.key}>
            <span className="tp-nname">{r.key}</span>
            <span className="tp-nbar"><i style={{ width: `${r.up}%` }} className={r.up >= 58 ? "good" : r.up <= 46 ? "bad" : "mid"} /></span>
            <span className={r.up >= 58 ? "up" : r.up <= 46 ? "down" : ""}>{r.up.toFixed(0)}% up</span>
            <span className="muted">{r.abs.toFixed(2)}% move</span>
            <span className="muted small">{r.n} days</span>
          </button>
          {by === "nak" && open === r.key && <NakshatraInfo name={r.key} up={r.up} allUp={stats.allUp} n={r.n} />}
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

// ---- Trade today? Moon from your birth Moon (owner, 23 Dec 2026) ----
/** Old rule: keep away from trading while the Moon is in the 2nd (loss of money), 8th (Chandrashtama) or 12th
 *  (expense) house from your birth Moon; 1, 3, 6, 7, 10, 11 are good (Chandrabalam). Moon at 09:15 and 15:30 IST. */
const HOUSE_NOTE: Record<number, [("good" | "mid" | "warn" | "bad"), string]> = {
  1: ["good", "Moon on your Moon - clear mind"], 2: ["warn", "2nd - money loss house, trade small"], 3: ["good", "3rd - courage, good for action"],
  4: ["mid", "4th - neutral"], 5: ["mid", "5th - neutral, avoid gambling trades"], 6: ["good", "6th - you beat rivals"],
  7: ["good", "7th - good for deals"], 8: ["bad", "8th - Chandrashtama, avoid new trades"], 9: ["mid", "9th - neutral"],
  10: ["good", "10th - work goes well"], 11: ["good", "11th - gains house, best day"], 12: ["warn", "12th - expense house, trade small"],
};
export function TradeToday({ day, birthRashi }: { day: string; birthRashi: number }) {
  const days = Array.from({ length: 7 }, (_, k) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); });
  const houseAt = (d: string, min: number) => ((rashiOf(sidereal("Moon", istDate(d, min))) - birthRashi + 12) % 12) + 1;
  const worst = (a: number, b: number) => { const rank = { bad: 3, warn: 2, mid: 1, good: 0 } as const; return rank[HOUSE_NOTE[a][0]] >= rank[HOUSE_NOTE[b][0]] ? a : b; };
  const h0 = houseAt(day, 555), h1 = houseAt(day, 930), h = worst(h0, h1);
  const [tone, note] = HOUSE_NOTE[h];
  const label = { good: "Yes - a good day for you", mid: "Normal day", warn: "Careful - trade small", bad: "Better to sit out" }[tone];
  return (
    <section className={`card tp-today tp-today-${tone}`}>
      <div className="tp-today-main">
        <span className="tp-today-q">Trade today?</span>
        <b className="tp-today-a">{label}</b>
        <span className="muted small">Moon in house {h0}{h1 !== h0 ? ` → ${h1} by the close` : ""} from your Moon ({RASHIS[birthRashi]}): {note}.</span>
      </div>
      <div className="tp-today-week">
        {days.map((d) => { const hh = worst(houseAt(d, 555), houseAt(d, 930)); return (
          <span key={d} className={`tp-today-d tp-today-${HOUSE_NOTE[hh][0]}`} title={HOUSE_NOTE[hh][1]}>
            <small>{new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" })}</small><b>{hh}</b></span>); })}
      </div>
      <p className="muted small tp-today-foot">An old astrology rule, not tested on the market - use it to size down on red days, never as a buy or sell signal.</p>
    </section>
  );
}

// ---- Any stock by nakshatra / tithi (owner, 23 Dec 2026): the same test as Nifty, on a stock's ~4 years of daily candles ----
export function StockBy({ today, nifty }: { today: { nak: string; tithi: string }; nifty: ReturnType<typeof niftyStats> }) {
  const [input, setInput] = useState(() => localStorage.getItem("panchang.testSym") ?? "NIFTY");
  const [sym, setSymState] = useState(input);
  const setSym = (v: string) => { setSymState(v); try { localStorage.setItem("panchang.testSym", v); } catch { /* not saved */ } };
  const [tf, setTfState] = useState<AstroTf>(() => (localStorage.getItem("panchang.testTf") as AstroTf | null) ?? "15m");
  const setTf = (v: AstroTf) => { setTfState(v); try { localStorage.setItem("panchang.testTf", v); } catch { /* not saved */ } };
  const [last, setLast] = useState<{ t: number; c: number } | null>(null);
  const [name, setName] = useState("");
  useEffect(() => { let live = true; void loadSymbols().then((l) => { if (live) setName(l.find((x) => x.s === sym)?.n ?? ""); }); return () => { live = false; }; }, [sym]);
  const isNifty = sym === "NIFTY";
  const { data, err, retry } = useJson<{ candles: { time: number; open: number; close: number }[] }>(!isNifty && sym ? `${API_BASE}/api/chart/candles?symbol=${encodeURIComponent(sym)}&timeframe=1D` : null);
  const stats = useMemo(() => {
    if (isNifty) return { s: nifty, from: "2020-10-01" };
    const c = data?.candles ?? [];
    if (c.length < 100) return null;
    const series = c.map((x) => [new Date((x.time + 5.5 * 3600) * 1000).toISOString().slice(0, 10), x.open, x.close] as [string, number, number]);
    return { s: niftyStats(series), from: series[0][0] };
  }, [data, isNifty, nifty]);
  const since = stats ? ` since ${new Date(`${stats.from}T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" })}` : "";
  return (
    <>
      <section className="card tp-test">
        <div className="tp-test-search">
          <form className="tp-stock-pick" onSubmit={(e) => { e.preventDefault(); const v = input.trim().toUpperCase(); if (v) setSym(v); }}>
            <SymbolPicker value={input} onChange={setInput} onPick={(v) => { setInput(v); setSym(v); }} />
            <button type="submit" className="tp-btn tp-btn-main">Test</button>
          </form>
          <div className="tp-seg tp-tf">
            {(["15m", "1H", "1D"] as const).map((k) => <button key={k} type="button" className={tf === k ? "on" : ""} onClick={() => setTf(k)}>{k === "15m" ? "15 min" : k === "1H" ? "1 hour" : "Daily"}</button>)}
          </div>
        </div>
      </section>
      <section className="card tp-test">
        <div className="dash-card-head">
          <div className="dash-stock">
            <span className="wk-logo"><StockLogo symbol={sym} /></span>
            <div>
              <h2 className="tp-test-title">{name || sym}</h2>
              <p className="muted small">{sym.replace(/^MCX:/, "")} · {isCommodity(sym) ? "MCX futures (front month)" : isFno(sym) ? "F&O" : INDICES.some(([x]) => x === sym) ? "Index" : "Stock"}{last ? ` · last candle ${new Date(last.t * 1000).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", ...(tf === "1D" ? {} : { hour: "2-digit", minute: "2-digit" }), timeZone: "UTC" })} · ₹${last.c.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ""}</p>
            </div>
          </div>
        </div>
        <div className="tp-inline-chart"><AstroChart key={sym + tf} symbol={sym} tf={tf} onLast={setLast} /></div>
        <div className="tp-astro-key">
          <span><i style={{ background: "#9333ea" }} />Grahan (eclipse)</span><span><i style={{ background: "#64748b" }} />Amavasya / Purnima</span>
          <span><i style={{ background: "#2563eb" }} />Sign change →</span><span><i style={{ background: "#d97706" }} />Retrograde R / Direct D</span>
          <span><i className="dash" />Dashed = still ahead</span>
        </div>
      </section>
      {err && !isNifty ? (
        <section className="card tp-nifty"><span className="muted small">Could not load {sym}.</span> <button type="button" className="tp-btn" onClick={retry}>Retry</button></section>
      ) : !stats ? (
        <section className="card tp-nifty"><span className="muted small">Loading {sym}…</span></section>
      ) : <NiftyBy stats={stats.s} today={today} name={sym} since={since} />}
    </>
  );
}

// ---- Tabs with their rules on top (owner, 23 Dec 2026: "alag alag tab banado" + "uppar uske rules ki isse kya hoga") ----
export type PTab = "today" | "hours" | "kundali" | "days" | "test" | "guide";
const TABS: { k: PTab; en: string; hi: string }[] = [
  { k: "today", en: "Today", hi: "आज" }, { k: "hours", en: "Market hours", hi: "बाज़ार के घंटे" }, { k: "kundali", en: "Kundali", hi: "कुंडली" },
  { k: "days", en: "Big days", hi: "बड़े दिन" }, { k: "test", en: "Nakshatra test", hi: "नक्षत्र टेस्ट" }, { k: "guide", en: "Guide", hi: "गाइड" },
];
const RULES: Record<PTab, { en: string[]; hi: string[] }> = {
  today: {
    en: ["Trade today? reads the Moon from your birth Moon: green = normal size, amber (2nd / 12th) = trade small, red (8th, Chandrashtama) = no new trades.",
      "The score (0-100) mixes the Moon's nakshatra, waxing / waning Moon, Saturn and Jupiter. 60+ is a good day, below 40 keep size low.",
      "Panchang and Planets show what is in force today and until when - a change during market hours often brings a change of mood."],
    hi: ["आज ट्रेड करें? - आपकी जन्म राशि से आज का चंद्रमा: हरा = सामान्य, पीला (2/12 भाव) = छोटी पोज़िशन, लाल (8वां, चंद्राष्टम) = नई ट्रेड नहीं।",
      "स्कोर (0-100) नक्षत्र, शुक्ल / कृष्ण पक्ष, शनि और गुरु से बनता है। 60+ अच्छा दिन, 40 से कम पर साइज़ कम रखें।",
      "पंचांग और ग्रह बताते हैं आज क्या चल रहा है और कब तक - बाज़ार के समय बदलाव हो तो मूड भी बदल सकता है।"],
  },
  hours: {
    en: ["Market hours: each bar is a stretch of the session - tall green bars are the better times to enter, short red ones (Rahu Kaal and the like) to wait.",
      "Hora: the planet ruling each hour. Jupiter and Venus horas are taken as good for buying, Saturn and Mars for caution.",
      "Choghadiya: Amrit, Shubh, Labh good · Char neutral · Udveg, Rog, Kaal avoid for new entries."],
    hi: ["बाज़ार के घंटे: हर बार सेशन का एक हिस्सा है - ऊंचे हरे बार एंट्री के लिए बेहतर, छोटे लाल (राहु काल आदि) में रुकें।",
      "होरा: हर घंटे का स्वामी ग्रह। गुरु और शुक्र की होरा खरीद के लिए अच्छी, शनि और मंगल में सावधानी।",
      "चौघड़िया: अमृत, शुभ, लाभ अच्छे · चर सामान्य · उद्वेग, रोग, काल में नई एंट्री से बचें।"],
  },
  kundali: {
    en: ["Your Lagna, D1 / D9 charts, the dasha running now and Ashtakavarga. Transits with more bindus (4+) are your stronger periods.",
      "Planets and sectors: the sector a planet rules can stay in focus while that planet is strong or changing sign."],
    hi: ["आपका लग्न, D1 / D9 चार्ट, अभी चल रही दशा और अष्टकवर्ग। ज़्यादा बिंदु (4+) वाले गोचर आपके मज़बूत समय हैं।",
      "ग्रह और सेक्टर: जो ग्रह मज़बूत हो या राशि बदले, उसका सेक्टर चर्चा में रह सकता है।"],
  },
  days: {
    en: ["Eclipses, Amavasya / Purnima, planets changing sign and turning retrograde in the next 90 days.",
      "On these days moves are often bigger than usual - keep stops tight and size lower. They are not buy or sell signals."],
    hi: ["अगले 90 दिनों के ग्रहण, अमावस्या / पूर्णिमा, ग्रहों का राशि बदलना और वक्री होना।",
      "इन दिनों चाल अक्सर बड़ी होती है - स्टॉप टाइट और साइज़ कम रखें। ये खरीद / बिक्री के संकेत नहीं हैं।"],
  },
  test: {
    en: ["Search any stock, F&O stock, index or MCX commodity (Gold, Silver, Crude...). Commodities use the front-month future, so their history is about a year. How often it closed up under each nakshatra and tithi, and how big its moves were. Tap a nakshatra to read what it means.",
      "Only trust a group far from the all-days figure and with many days; a few percent away is normal chance.",
      "The chart shows eclipses, Amavasya / Purnima, sign changes and retrogrades as lines - dashed ones are still ahead. Zoom in to see every event, zoomed out only the big ones show."],
    hi: ["निफ़्टी (या जो स्टॉक लिखें) हर नक्षत्र और तिथि पर कितनी बार ऊपर बंद हुआ और कितना हिला। नक्षत्र पर टैप करें - उसका मतलब खुलेगा।",
      "सिर्फ़ उस समूह पर भरोसा करें जो सभी दिनों के आंकड़े से काफ़ी दूर हो और जिसमें ज़्यादा दिन हों; कुछ प्रतिशत का फ़र्क सामान्य है।",
      "चार्ट पर ग्रहण, अमावस्या / पूर्णिमा, राशि परिवर्तन और वक्री की लाइनें हैं - डैश वाली आगे आने वाली हैं। ज़ूम करें तो सब दिखेंगी, ज़ूम आउट पर सिर्फ़ बड़ी।"],
  },
  guide: { en: ["How the score works and how to use this page in your trading."], hi: ["स्कोर कैसे बनता है और इस पेज को ट्रेडिंग में कैसे इस्तेमाल करें।"] },
};
export function PanchangTabs({ tab, onTab, lang, onLang }: { tab: PTab; onTab: (t: PTab) => void; lang: "en" | "hi"; onLang: (l: "en" | "hi") => void }) {
  return (
    <>
      <div className="tp-tabs" role="tablist" aria-label="Panchang sections">
        {TABS.map((t) => <button key={t.k} type="button" role="tab" aria-selected={tab === t.k} className={tab === t.k ? "on" : ""} onClick={() => onTab(t.k)}>{lang === "hi" ? t.hi : t.en}</button>)}
        <span className="tp-seg-gap" />
        <div className="aw-seg" role="tablist" aria-label="Language">
          <button type="button" className={lang === "en" ? "active" : ""} onClick={() => onLang("en")}>English</button>
          <button type="button" className={lang === "hi" ? "active" : ""} onClick={() => onLang("hi")}>हिंदी</button>
        </div>
      </div>
      <div className="card tp-rules">
        <b>{lang === "hi" ? "इससे क्या पता चलता है" : "What this tells you"}</b>
        <ul>{RULES[tab][lang].map((r) => <li key={r}>{r}</li>)}</ul>
      </div>
    </>
  );
}

// ---- What each nakshatra means (owner, 23 Dec 2026: "nakshtra ko esa karna ki isse kya hota hai ... numerology me open karte hai") ----
const NAK_LORD = ["Ketu", "Venus", "Sun", "Moon", "Mars", "Rahu", "Jupiter", "Saturn", "Mercury"];
const NAK_NATURE: Record<string, [string, string]> = {
  fixed: ["Fixed (Dhruva)", "steady days - suits buying to hold and long-term positions"],
  movable: ["Movable (Chara)", "movement and travel - suits swing trades and switching positions"],
  fierce: ["Fierce (Ugra)", "sharp, emotional moves - keep stops tight, avoid big fresh bets"],
  mixed: ["Mixed (Mishra)", "ordinary days - routine trading, follow your system"],
  quick: ["Quick (Kshipra)", "fast results - suits intraday and quick trades"],
  soft: ["Soft (Mridu)", "calm, gentle days - good for starting new positions"],
  sharp: ["Sharp (Tikshna)", "sudden breaks and falls - book profits, protect positions"],
};
const NAK_INFO: Record<string, [string, string, string]> = { // nature, deity, symbol
  Ashwini: ["quick", "Ashwini Kumaras", "horse's head"], Bharani: ["fierce", "Yama", "yoni"], Krittika: ["mixed", "Agni", "razor"],
  Rohini: ["fixed", "Brahma", "chariot"], Mrigashira: ["soft", "Soma", "deer's head"], Ardra: ["sharp", "Rudra", "teardrop"],
  Punarvasu: ["movable", "Aditi", "quiver of arrows"], Pushya: ["quick", "Brihaspati", "cow's udder"], Ashlesha: ["sharp", "Nagas", "coiled serpent"],
  Magha: ["fierce", "Pitrs (ancestors)", "throne"], "Purva Phalguni": ["fierce", "Bhaga", "front legs of a bed"], "Uttara Phalguni": ["fixed", "Aryaman", "back legs of a bed"],
  Hasta: ["quick", "Savitr", "hand"], Chitra: ["soft", "Vishvakarma", "pearl"], Swati: ["movable", "Vayu", "young shoot"],
  Vishakha: ["mixed", "Indra-Agni", "archway"], Anuradha: ["soft", "Mitra", "lotus"], Jyeshtha: ["sharp", "Indra", "earring"],
  Mula: ["sharp", "Nirriti", "bunch of roots"], "Purva Ashadha": ["fierce", "Apas (waters)", "fan"], "Uttara Ashadha": ["fixed", "Vishvedevas", "elephant tusk"],
  Shravana: ["movable", "Vishnu", "ear"], Dhanishta: ["movable", "Eight Vasus", "drum"], Shatabhisha: ["movable", "Varuna", "empty circle"],
  "Purva Bhadrapada": ["fierce", "Aja Ekapada", "sword"], "Uttara Bhadrapada": ["fixed", "Ahir Budhnya", "twin"], Revati: ["soft", "Pushan", "fish"],
};
export function NakshatraInfo({ name, up, allUp, n }: { name: string; up: number; allUp: number; n: number }) {
  const i = NAKSHATRAS.indexOf(name);
  const info = NAK_INFO[name];
  if (i < 0 || !info) return null;
  const [natLabel, natText] = NAK_NATURE[info[0]];
  const gap = up - allUp;
  return (
    <div className="tp-nak-info">
      <div><small>Lord</small><b>{NAK_LORD[i % 9]}</b></div>
      <div><small>Nature</small><b>{natLabel}</b></div>
      <div><small>Deity · symbol</small><b>{info[1]} · {info[2]}</b></div>
      <p><b>In the market:</b> {natText}. Ruled by {NAK_LORD[i % 9]}, so the sectors of {NAK_LORD[i % 9]} can be in focus.</p>
      <p><b>What the data says:</b> up on {up.toFixed(0)}% of {n} days, {Math.abs(gap) < 6 ? "close to normal - no real edge" : gap > 0 ? `${gap.toFixed(0)} points above normal - a mild tilt up` : `${(-gap).toFixed(0)} points below normal - a mild tilt down`}.</p>
    </div>
  );
}

// ---- Symbol search for the nakshatra test (owner, 23 Dec 2026: "search me list aajani chahiye f and o ki or sare stocks or indices ki") ----
const INDICES: [string, string][] = [
  ["NIFTY", "Nifty 50"], ["BANKNIFTY", "Nifty Bank"], ["FINNIFTY", "Nifty Financial Services"], ["MIDCPNIFTY", "Nifty Midcap Select"],
  ["NIFTY IT", "Nifty IT"], ["NIFTY PHARMA", "Nifty Pharma"], ["NIFTY AUTO", "Nifty Auto"], ["NIFTY FMCG", "Nifty FMCG"], ["NIFTY METAL", "Nifty Metal"],
  ["NIFTY REALTY", "Nifty Realty"], ["NIFTY ENERGY", "Nifty Energy"], ["NIFTY MEDIA", "Nifty Media"], ["NIFTY PSU BANK", "Nifty PSU Bank"],
  ["NIFTY PVT BANK", "Nifty Private Bank"], ["NIFTY INFRA", "Nifty Infrastructure"], ["NIFTY PSE", "Nifty PSE"], ["NIFTY CPSE", "Nifty CPSE"],
];
// 2026-12-24 (owner: "isme commodities bhi add karwao"): MCX futures, served by the chart API as "MCX:<name>"
export const COMMODITIES: [string, string][] = [
  ["MCX:GOLD", "Gold"], ["MCX:GOLDM", "Gold Mini"], ["MCX:SILVER", "Silver"], ["MCX:SILVERM", "Silver Mini"],
  ["MCX:CRUDEOIL", "Crude Oil"], ["MCX:NATURALGAS", "Natural Gas"], ["MCX:COPPER", "Copper"], ["MCX:ZINC", "Zinc"],
  ["MCX:ALUMINIUM", "Aluminium"], ["MCX:LEAD", "Lead"],
];
const isCommodity = (s: string) => s.startsWith("MCX:");
type Sym = { s: string; n: string; g: "Index" | "Commodity" | "F&O" | "Stock" };
let listing: Promise<Sym[]> | null = null;
const loadSymbols = () => (listing ??= import("../../data/nse_listing.json").then((m) => {
  const stocks = ((m.default ?? m) as unknown as { stocks: [string, string, string][] }).stocks;
  const names = new Map(stocks.map(([sy, n]) => [sy, n]));
  return [
    ...INDICES.map(([sy, n]) => ({ s: sy, n, g: "Index" as const })),
    ...COMMODITIES.map(([sy, n]) => ({ s: sy, n: `${n} (MCX futures)`, g: "Commodity" as const })),
    ...[...FNO_SYMBOLS].sort().map((sy) => ({ s: sy, n: names.get(sy) ?? "", g: "F&O" as const })),
    ...stocks.filter(([sy]) => !isFno(sy)).map(([sy, n]) => ({ s: sy, n, g: "Stock" as const })),
  ];
}));

function SymbolPicker({ value, onChange, onPick }: { value: string; onChange: (v: string) => void; onPick: (v: string) => void }) {
  const [all, setAll] = useState<Sym[]>([]);
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<"all" | Sym["g"]>("all");
  const [hi, setHi] = useState(0);
  useEffect(() => { if (open && !all.length) void loadSymbols().then(setAll); }, [open, all.length]);
  const q = value.trim().toUpperCase();
  const list = useMemo(() => {
    const inG = all.filter((x) => group === "all" || x.g === group);
    if (!q) return inG.slice(0, 60);
    const bare = (x: Sym) => x.s.replace(/^MCX:/, "");
    const starts = inG.filter((x) => bare(x).startsWith(q) || x.s.startsWith(q));
    const rest = inG.filter((x) => !starts.includes(x) && (x.s.includes(q) || x.n.toUpperCase().includes(q)));
    return [...starts, ...rest].slice(0, 60);
  }, [all, q, group]);
  const pick = (v: string) => { onPick(v); setOpen(false); };
  return (
    <div className="sym-pick" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false); }}>
      <input value={value} placeholder="Search stock, index or commodity" aria-label="Stock, index or commodity"
        onFocus={() => setOpen(true)} onChange={(e) => { onChange(e.target.value); setOpen(true); setHi(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, list.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === "Enter" && open && list[hi]) { e.preventDefault(); pick(list[hi].s); }
          else if (e.key === "Escape") setOpen(false);
        }} />
      {open && (
        <div className="sym-drop" tabIndex={-1}>
          <div className="sym-tabs">
            {(["all", "Index", "Commodity", "F&O", "Stock"] as const).map((g) => (
              <button key={g} type="button" className={group === g ? "on" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => { setGroup(g); setHi(0); }}>
                {g === "all" ? "All" : g === "Index" ? "Indices" : g === "Commodity" ? "Commodities" : g === "F&O" ? "F&O" : "Cash stocks"}</button>
            ))}
          </div>
          {!all.length ? <div className="sym-empty">Loading the list…</div> : list.length === 0 ? <div className="sym-empty">No match</div> : list.map((x, i) => (
            <button key={x.g + x.s} type="button" className={`sym-row${i === hi ? " hi" : ""}`} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(x.s)} onMouseEnter={() => setHi(i)}>
              <b>{x.s}</b><span>{x.n}</span><i className={`sym-g sym-g-${x.g === "F&O" ? "fno" : x.g.toLowerCase()}`}>{x.g}</i>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
