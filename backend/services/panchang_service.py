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
        "source": "Swiss Ephemeris (Moshier), Lahiri",
    }


def _planet_row(name: str, lon: float, retro: bool) -> dict:
    nak = int(lon // NAK)
    return {"name": name, "lon": round(lon, 4), "rashi": RASHIS[int(lon // 30)], "deg": round(lon % 30, 2),
            "nakshatra": NAKSHATRAS[nak], "pada": int((lon % NAK) // (NAK / 4)) + 1, "retro": bool(retro)}
