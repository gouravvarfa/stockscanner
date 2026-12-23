"""Panchang from the Swiss Ephemeris (owner, 2026-12-21: "swiss ... ok karo" + "iss panchang ko or advanced banao").

pyswisseph with its built-in Moshier ephemeris (no data files, sub-arc-second for this use), Lahiri ayanamsa,
sidereal positions. Times are IST minutes from midnight of the asked day (can run past 1440 for an end tomorrow).
"""
from __future__ import annotations

import datetime as dt
from functools import lru_cache

import swisseph as swe

swe.set_sid_mode(swe.SIDM_LAHIRI)
FLAGS = swe.FLG_MOSEPH | swe.FLG_SIDEREAL | swe.FLG_SPEED
IST = 5.5
MUMBAI = (19.076, 72.8777)

RASHIS = ["Mesha", "Vrishabha", "Mithuna", "Karka", "Simha", "Kanya", "Tula", "Vrishchika", "Dhanu", "Makara", "Kumbha", "Meena"]
NAKSHATRAS = ["Ashwini", "Bharani", "Krittika", "Rohini", "Mrigashira", "Ardra", "Punarvasu", "Pushya", "Ashlesha",
              "Magha", "Purva Phalguni", "Uttara Phalguni", "Hasta", "Chitra", "Swati", "Vishakha", "Anuradha", "Jyeshtha", "Mula",
              "Purva Ashadha", "Uttara Ashadha", "Shravana", "Dhanishta", "Shatabhisha", "Purva Bhadrapada", "Uttara Bhadrapada", "Revati"]
TITHIS = ["Pratipada", "Dwitiya", "Tritiya", "Chaturthi", "Panchami", "Shashthi", "Saptami", "Ashtami", "Navami",
          "Dashami", "Ekadashi", "Dwadashi", "Trayodashi", "Chaturdashi"]
YOGAS = ["Vishkambha", "Priti", "Ayushman", "Saubhagya", "Shobhana", "Atiganda", "Sukarma", "Dhriti", "Shula", "Ganda",
         "Vriddhi", "Dhruva", "Vyaghata", "Harshana", "Vajra", "Siddhi", "Vyatipata", "Variyana", "Parigha", "Shiva", "Siddha",
         "Sadhya", "Shubha", "Shukla", "Brahma", "Indra", "Vaidhriti"]
KARANA_MOVING = ["Bava", "Balava", "Kaulava", "Taitila", "Garaja", "Vanija", "Vishti"]
PLANETS = {"Sun": swe.SUN, "Moon": swe.MOON, "Mars": swe.MARS, "Mercury": swe.MERCURY, "Jupiter": swe.JUPITER,
           "Venus": swe.VENUS, "Saturn": swe.SATURN, "Rahu": swe.MEAN_NODE}
NAK = 360 / 27


def _jd(day: str, minutes: float) -> float:
    y, m, d = (int(x) for x in day.split("-"))
    return swe.julday(y, m, d, minutes / 60 - IST)


def _lon(body: int, jd: float) -> tuple[float, float]:
    swe.set_sid_mode(swe.SIDM_LAHIRI)  # the setting is per thread; FastAPI runs this in a worker thread
    xx, _ = swe.calc_ut(jd, body, FLAGS)
    return xx[0] % 360, xx[3]


def _tithi(jd):
    return int(((_lon(swe.MOON, jd)[0] - _lon(swe.SUN, jd)[0]) % 360) // 12)


def _karana(jd):
    return int(((_lon(swe.MOON, jd)[0] - _lon(swe.SUN, jd)[0]) % 360) // 6)


def _nak(jd):
    return int(_lon(swe.MOON, jd)[0] // NAK)


def _yoga(jd):
    return int(((_lon(swe.MOON, jd)[0] + _lon(swe.SUN, jd)[0]) % 360) // NAK)


def _rashi(jd):
    return int(_lon(swe.MOON, jd)[0] // 30)


def tithi_name(i: int) -> str:
    k = i % 15
    if k == 14:
        return "Purnima" if i == 14 else "Amavasya"
    return TITHIS[k]


def karana_name(i: int) -> str:
    if i == 0:
        return "Kimstughna"
    if i >= 57:
        return ["Shakuni", "Chatushpada", "Naga"][i - 57]
    return KARANA_MOVING[(i - 1) % 7]


def _next_change(fn, day: str, start: float, limit: float = 2 * 1440) -> float | None:
    """IST minute (from the day's midnight) when fn changes after `start`, to the minute."""
    v0 = fn(_jd(day, start))
    m = start
    while m < start + limit:
        n = m + 20
        if fn(_jd(day, n)) != v0:
            lo, hi = m, n
            while hi - lo > 0.5:
                mid = (lo + hi) / 2
                if fn(_jd(day, mid)) == v0:
                    lo = mid
                else:
                    hi = mid
            return round(hi, 1)
        m = n
    return None


def _sun_event(day: str, lat: float, lon: float, rise: bool) -> float:
    jd0 = _jd(day, 0)
    flag = (swe.CALC_RISE if rise else swe.CALC_SET) | swe.BIT_DISC_CENTER
    res = swe.rise_trans(jd0, swe.SUN, flag, (lon, lat, 0))
    t = res[1][0]
    return round((t - jd0) * 1440, 1)


def _spans(fn, namer, day: str, start: float, end: float) -> list[dict]:
    """Every value of fn from `start` until it has covered `end`, with its end time."""
    out, t = [], start
    for _ in range(8):
        v = fn(_jd(day, t + 0.01))
        nxt = _next_change(fn, day, t)
        out.append({"n": v, "name": namer(v), "until": nxt})
        if nxt is None or nxt >= end:
            break
        t = nxt
    return out


@lru_cache(maxsize=64)
def day_panchang(day: str, lat: float = MUMBAI[0], lon: float = MUMBAI[1]) -> dict:
    dt.date.fromisoformat(day)  # validates
    swe.set_sid_mode(swe.SIDM_LAHIRI)
    rise = _sun_event(day, lat, lon, True)
    sset = _sun_event(day, lat, lon, False)
    jd_rise = _jd(day, rise)
    planets = []
    for name, body in PLANETS.items():
        lo, speed = _lon(body, jd_rise)
        planets.append(_planet_row(name, lo, speed < 0 if name != "Rahu" else True))
        if name == "Rahu":
            planets.append(_planet_row("Ketu", (lo + 180) % 360, True))
    return {
        "day": day, "place": {"lat": lat, "lon": lon}, "ayanamsa": round(swe.get_ayanamsa_ut(jd_rise), 4),
        "sunrise": rise, "sunset": sset, "planets": planets,
        # each element from sunrise to the next sunrise, with the time it ends
        "tithi": _spans(_tithi, lambda i: f"{'Shukla' if i < 15 else 'Krishna'} {tithi_name(i)}", day, rise, rise + 1440),
        "nakshatra": _spans(_nak, lambda i: NAKSHATRAS[i], day, rise, rise + 1440),
        "yoga": _spans(_yoga, lambda i: YOGAS[i], day, rise, rise + 1440),
        "karana": _spans(_karana, karana_name, day, rise, rise + 1440),
        "moon_rashi": _spans(_rashi, lambda i: RASHIS[i], day, 0, 1440),
        "moon_nakshatra_today": _spans(_nak, lambda i: NAKSHATRAS[i], day, 0, 1440),
        "muhurats": muhurats(day, rise, sset, _sun_event((dt.date.fromisoformat(day) + dt.timedelta(days=1)).isoformat(), lat, lon, True) + 1440),
        "source": "Swiss Ephemeris (Moshier), Lahiri",
    }


def _planet_row(name: str, lon: float, retro: bool) -> dict:
    nak = int(lon // NAK)
    return {"name": name, "lon": round(lon, 4), "rashi": RASHIS[int(lon // 30)], "deg": round(lon % 30, 2),
            "nakshatra": NAKSHATRAS[nak], "pada": int((lon % NAK) // (NAK / 4)) + 1, "retro": bool(retro)}


# ---- Natal chart: lagna, houses, navamsa, Vimshottari dasha, Ashtakavarga, transits (owner, 22 Dec: "sab karo or advanced") ----
SEVEN = ["Sun", "Moon", "Mars", "Mercury", "Jupiter", "Venus", "Saturn"]
EXALT = {"Sun": 0, "Moon": 1, "Mars": 9, "Mercury": 5, "Jupiter": 3, "Venus": 11, "Saturn": 6}
OWN = {"Sun": [4], "Moon": [3], "Mars": [0, 7], "Mercury": [2, 5], "Jupiter": [8, 11], "Venus": [1, 6], "Saturn": [9, 10]}
# Parashari Ashtakavarga: for each planet, the houses (counted from each contributor) that give it a bindu
_BAV = {
    "Sun": {"Sun": [1, 2, 4, 7, 8, 9, 10, 11], "Moon": [3, 6, 10, 11], "Mars": [1, 2, 4, 7, 8, 9, 10, 11], "Mercury": [3, 5, 6, 9, 10, 11, 12],
            "Jupiter": [5, 6, 9, 11], "Venus": [6, 7, 12], "Saturn": [1, 2, 4, 7, 8, 9, 10, 11], "Lagna": [3, 4, 6, 10, 11, 12]},
    "Moon": {"Sun": [3, 6, 7, 8, 10, 11], "Moon": [1, 3, 6, 7, 10, 11], "Mars": [2, 3, 5, 6, 9, 10, 11], "Mercury": [1, 3, 4, 5, 7, 8, 10, 11],
             "Jupiter": [1, 4, 7, 8, 10, 11, 12], "Venus": [3, 4, 5, 7, 9, 10, 11], "Saturn": [3, 5, 6, 11], "Lagna": [3, 6, 10, 11]},
    "Mars": {"Sun": [3, 5, 6, 10, 11], "Moon": [3, 6, 11], "Mars": [1, 2, 4, 7, 8, 10, 11], "Mercury": [3, 5, 6, 11],
             "Jupiter": [6, 10, 11, 12], "Venus": [6, 8, 11, 12], "Saturn": [1, 4, 7, 8, 9, 10, 11], "Lagna": [1, 3, 6, 10, 11]},
    "Mercury": {"Sun": [5, 6, 9, 11, 12], "Moon": [2, 4, 6, 8, 10, 11], "Mars": [1, 2, 4, 7, 8, 9, 10, 11], "Mercury": [1, 3, 5, 6, 9, 10, 11, 12],
                "Jupiter": [6, 8, 11, 12], "Venus": [1, 2, 3, 4, 5, 8, 9, 11], "Saturn": [1, 2, 4, 7, 8, 9, 10, 11], "Lagna": [1, 2, 4, 6, 8, 10, 11]},
    "Jupiter": {"Sun": [1, 2, 3, 4, 7, 8, 9, 10, 11], "Moon": [2, 5, 7, 9, 11], "Mars": [1, 2, 4, 7, 8, 10, 11], "Mercury": [1, 2, 4, 5, 6, 9, 10, 11],
                "Jupiter": [1, 2, 3, 4, 7, 8, 10, 11], "Venus": [2, 5, 6, 9, 10, 11], "Saturn": [3, 5, 6, 12], "Lagna": [1, 2, 4, 5, 6, 7, 9, 10, 11]},
    "Venus": {"Sun": [8, 11, 12], "Moon": [1, 2, 3, 4, 5, 8, 9, 11, 12], "Mars": [3, 5, 6, 9, 11, 12], "Mercury": [3, 5, 6, 9, 11],
              "Jupiter": [5, 8, 9, 10, 11], "Venus": [1, 2, 3, 4, 5, 8, 9, 10, 11], "Saturn": [3, 4, 5, 8, 9, 10, 11], "Lagna": [1, 2, 3, 4, 5, 8, 9, 11]},
    "Saturn": {"Sun": [1, 2, 4, 7, 8, 10, 11], "Moon": [3, 6, 11], "Mars": [3, 5, 6, 10, 11, 12], "Mercury": [6, 8, 9, 10, 11, 12],
               "Jupiter": [5, 6, 11, 12], "Venus": [6, 11, 12], "Saturn": [3, 5, 6, 11], "Lagna": [1, 3, 4, 6, 10, 11]},
}
DASHA = [("Ketu", 7), ("Venus", 20), ("Sun", 6), ("Moon", 10), ("Mars", 7), ("Rahu", 18), ("Jupiter", 16), ("Saturn", 19), ("Mercury", 17)]
HOUSE_NOTE = {1: "Self", 2: "Wealth", 3: "Effort", 4: "Comfort", 5: "Speculation", 6: "Competition", 7: "Partners",
              8: "Sudden loss", 9: "Luck", 10: "Career", 11: "Gains", 12: "Expenses"}


def dignity(name: str, sign: int) -> str:
    if name not in EXALT:
        return ""
    if sign == EXALT[name]:
        return "Exalted"
    if sign == (EXALT[name] + 6) % 12:
        return "Debilitated"
    if sign in OWN[name]:
        return "Own sign"
    return ""


def _positions(jd: float) -> dict[str, tuple[float, float]]:
    out = {n: _lon(b, jd) for n, b in PLANETS.items()}
    out["Ketu"] = ((out["Rahu"][0] + 180) % 360, out["Rahu"][1])
    return out


def _bav(signs: dict[str, int]) -> dict[str, list[int]]:
    """Bindus of each of the 7 planets in each of the 12 signs, from the natal signs (incl. Lagna)."""
    out = {}
    for p, table in _BAV.items():
        row = [0] * 12
        for contrib, houses in table.items():
            for h in houses:
                row[(signs[contrib] + h - 1) % 12] += 1
        out[p] = row
    return out


def _add_years(t: dt.datetime, years: float) -> dt.datetime:
    return t + dt.timedelta(days=years * 365.25)


def _dasha(moon_lon: float, birth: dt.datetime, now: dt.datetime) -> dict:
    nak = int(moon_lon // NAK)
    frac = (moon_lon % NAK) / NAK
    i0 = nak % 9
    start = _add_years(birth, -frac * DASHA[i0][1])  # when the running maha dasha began (before birth)
    mahas = []
    t = start
    for k in range(10):
        lord, yrs = DASHA[(i0 + k) % 9]
        end = _add_years(t, yrs)
        antars, a = [], t
        for j in range(9):
            al, ay = DASHA[(i0 + k + j) % 9]
            ae = _add_years(a, yrs * ay / 120)
            antars.append({"lord": al, "start": a.date().isoformat(), "end": ae.date().isoformat()})
            a = ae
        mahas.append({"lord": lord, "start": t.date().isoformat(), "end": end.date().isoformat(), "antar": antars})
        t = end
    cur = next((m for m in mahas if m["start"] <= now.date().isoformat() < m["end"]), None)
    cur_a = next((a for a in cur["antar"] if a["start"] <= now.date().isoformat() < a["end"]), None) if cur else None
    return {"maha": mahas, "current": {"maha": cur and cur["lord"], "maha_end": cur and cur["end"],
                                       "antar": cur_a and cur_a["lord"], "antar_end": cur_a and cur_a["end"]}}


@lru_cache(maxsize=64)
def natal(dob: str, tob: str, lat: float, lon: float, day: str) -> dict:
    swe.set_sid_mode(swe.SIDM_LAHIRI)
    h, m = (int(x) for x in tob.split(":"))
    jd = _jd(dob, h * 60 + m)
    _, ascmc = swe.houses_ex(jd, lat, lon, b"W", swe.FLG_SIDEREAL)
    asc = ascmc[0] % 360
    lag = int(asc // 30)
    pos = _positions(jd)
    signs = {n: int(v[0] // 30) for n, v in pos.items()}
    signs["Lagna"] = lag
    planets = [{"name": "Lagna", "lon": round(asc, 4), "rashi": RASHIS[lag], "deg": round(asc % 30, 2), "house": 1,
                "nakshatra": NAKSHATRAS[int(asc // NAK)], "pada": int((asc % NAK) // (NAK / 4)) + 1,
                "navamsa": RASHIS[int(asc / (30 / 9)) % 12], "retro": False, "dignity": ""}]
    for n, (lo, sp) in pos.items():
        s = signs[n]
        planets.append({"name": n, "lon": round(lo, 4), "rashi": RASHIS[s], "deg": round(lo % 30, 2), "house": (s - lag) % 12 + 1,
                        "nakshatra": NAKSHATRAS[int(lo // NAK)], "pada": int((lo % NAK) // (NAK / 4)) + 1,
                        "navamsa": RASHIS[int(lo / (30 / 9)) % 12], "retro": n in ("Rahu", "Ketu") or sp < 0, "dignity": dignity(n, s)})
    bav = _bav(signs)
    sav = [sum(bav[p][i] for p in SEVEN) for i in range(12)]
    # transit: today's planets at 9:15 IST through the natal houses, with their Ashtakavarga bindus
    tjd = _jd(day, 555)
    tpos = _positions(tjd)
    transit = []
    for n, (lo, sp) in tpos.items():
        s = int(lo // 30)
        house = (s - lag) % 12 + 1
        transit.append({"name": n, "rashi": RASHIS[s], "deg": round(lo % 30, 2), "house": house, "house_note": HOUSE_NOTE[house],
                        "from_moon": (s - signs["Moon"]) % 12 + 1, "bindus": bav[n][s] if n in bav else None, "sav": sav[s],
                        "retro": n in ("Rahu", "Ketu") or sp < 0, "dignity": dignity(n, s)})
    birth_dt = dt.datetime.fromisoformat(f"{dob}T{tob}")
    return {"lagna": RASHIS[lag], "lagna_n": lag, "moon_rashi": signs["Moon"], "moon_nakshatra": int(pos["Moon"][0] // NAK),
            "planets": planets, "ashtakavarga": {"bav": bav, "sav": sav, "signs": RASHIS},
            "dasha": _dasha(pos["Moon"][0], birth_dt, dt.datetime.fromisoformat(f"{day}T12:00")), "transit": transit}


# ---- Big days: eclipses, Amavasya / Purnima, retrograde and direct stations, sign changes ----
@lru_cache(maxsize=16)
def events(start: str, days: int = 90) -> list[dict]:
    swe.set_sid_mode(swe.SIDM_LAHIRI)
    out: list[dict] = []
    d0 = dt.date.fromisoformat(start)
    jd0, jd1 = _jd(start, 0), _jd(start, 0) + days

    def ist(jd: float) -> tuple[str, int]:
        y, mo, d, hr = swe.revjul(jd + IST / 24)
        return dt.date(y, mo, d).isoformat(), int(round(hr * 60))

    for kind, fn in (("Solar eclipse", lambda j: swe.sol_eclipse_when_glob(j, swe.FLG_MOSEPH)),
                     ("Lunar eclipse", lambda j: swe.lun_eclipse_when(j, swe.FLG_MOSEPH))):
        j = jd0
        while True:
            t = fn(j)[1][0]
            if t > jd1:
                break
            day, mi = ist(t)
            out.append({"day": day, "at": mi, "kind": "eclipse", "title": kind, "planet": "Sun" if kind[0] == "S" else "Moon"})
            j = t + 20
    def when(f, j0: float, j1: float) -> float:
        """The moment between j0 and j1 where f flips (f(j0) != f(j1)), to about a minute."""
        a0 = f(j0)
        for _ in range(14):
            m = (j0 + j1) / 2
            if f(m) == a0:
                j0 = m
            else:
                j1 = m
        return (j0 + j1) / 2

    def add(jd: float, **e) -> None:
        day, mi = ist(jd)
        out.append({"day": day, "at": mi, **e})

    prev = None
    for k in range(days + 2):
        day = (d0 + dt.timedelta(days=k)).isoformat()
        jd = _jd(day, 0)
        pos = _positions(jd)
        elong = (pos["Moon"][0] - pos["Sun"][0]) % 360
        if prev:
            pe, pj = prev["_el"], prev["_jd"]
            for target, name in ((0, "Amavasya"), (180, "Purnima")):
                if (pe - target) % 360 > 300 and (elong - target) % 360 < 60:
                    t = when(lambda j, tg=target: ((_lon(PLANETS["Moon"], j)[0] - _lon(PLANETS["Sun"], j)[0] - tg) % 360) < 180, pj, jd)
                    add(t, kind="moon", title=name, planet="Moon")
            for n in ("Sun", "Mars", "Mercury", "Jupiter", "Venus", "Saturn", "Rahu"):
                s0, s1 = int(prev[n][0] // 30), int(pos[n][0] // 30)
                if s0 != s1:
                    t = when(lambda j, b=PLANETS[n], s0=s0: int(_lon(b, j)[0] // 30) == s0, pj, jd)
                    add(t, kind="ingress", title=f"{n} enters {RASHIS[s1]}", planet=n)
                if n not in ("Sun", "Rahu") and (prev[n][1] < 0) != (pos[n][1] < 0):
                    t = when(lambda j, b=PLANETS[n]: _lon(b, j)[1] < 0, pj, jd)
                    add(t, kind="station", title=f"{n} {'turns retrograde' if pos[n][1] < 0 else 'turns direct'}", planet=n)
        prev = dict(pos)
        prev["_el"] = elong
        prev["_jd"] = jd
    out = [e for e in out if start <= e["day"] < (d0 + dt.timedelta(days=days)).isoformat()]
    out.sort(key=lambda e: (e["day"], e.get("at", 0)))
    return out


# ---- Muhurat windows for any place ----
RAHU_PART = [8, 2, 7, 5, 6, 4, 3]   # Sun..Sat, 1-based eighth of the day
YAMA_PART = [5, 4, 3, 2, 1, 7, 6]
GULIKA_PART = [7, 6, 5, 4, 3, 2, 1]
# Dur muhurta: which of the 15 day muhurtas (1-based) are inauspicious, Sun..Sat
DUR = [[14], [9, 12], [4], [8], [6, 12], [4, 9], [1, 2]]


def muhurats(day: str, rise: float, sset: float, next_rise: float) -> list[dict]:
    wd = (dt.date.fromisoformat(day).weekday() + 1) % 7  # 0 = Sunday
    eighth = (sset - rise) / 8
    mu = (sset - rise) / 15
    night_mu = (next_rise - sset) / 15
    w = lambda name, s, e, tone: {"name": name, "start": round(s, 1), "end": round(e, 1), "tone": tone}
    out = [w("Brahma Muhurta", rise - 2 * night_mu, rise - night_mu, "good"),
           w("Abhijit", rise + 7 * mu, rise + 8 * mu, "good"),
           w("Rahu Kaal", rise + (RAHU_PART[wd] - 1) * eighth, rise + RAHU_PART[wd] * eighth, "bad"),
           w("Yamaganda", rise + (YAMA_PART[wd] - 1) * eighth, rise + YAMA_PART[wd] * eighth, "bad"),
           w("Gulika", rise + (GULIKA_PART[wd] - 1) * eighth, rise + GULIKA_PART[wd] * eighth, "bad")]
    out += [w("Dur Muhurta", rise + (k - 1) * mu, rise + k * mu, "bad") for k in DUR[wd]]
    out.append(w("Godhuli", sset - mu / 2, sset + mu / 2, "good"))
    return sorted(out, key=lambda x: x["start"])
