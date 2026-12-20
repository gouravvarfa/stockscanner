"""FII / DII money flow (2026-12-20, owner: "FII / DII ka roz ka paisa", "week or month or year ka paisa bhi dikhna chahiye").

Three official sources, all free:
  * NSE  /api/fiidiiTradeReact - FII/FPI and DII buy / sell / net in the cash market for the last session only, so each
    evening's figure is added to the file and week / month / year totals grow from it.
  * NSDL Yearwise report - FPI net equity investment month by month for the calendar year (custodian-confirmed), so the
    month and year totals for FPIs are there from day one.
  * NSE archive fao_participant_oi_DDMMYYYY.csv - how many index-future contracts FIIs (and retail clients) hold long and
    short. Kept for the last ~260 sessions; missing days are fetched, so a first run back-fills the year.
Output: eod/flows.json. Every part is optional - a failing source keeps its previous values.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import re
import time
from pathlib import Path

import httpx

log = logging.getLogger(__name__)

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36",
      "Accept": "application/json,text/html,text/csv,*/*", "Referer": "https://www.nseindia.com/reports/fii-dii"}
NSE_PAGE = "https://www.nseindia.com/reports/fii-dii"
NSE_API = "https://www.nseindia.com/api/fiidiiTradeReact"
NSDL_YEAR = "https://www.fpi.nsdl.co.in/web/Reports/Yearwise.aspx?RptType=6"
OI_URL = "https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_{d}.csv"
PAST_YEARS = 5  # FPI month by month for the last 5 calendar years too (owner: "pichle salo ka bhi", "last 5 year ka")
KEEP_DAYS = 400  # daily cash rows kept
OI_DAYS = 380  # calendar days of participant OI kept / back-filled
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]


def _num(s) -> float | None:
    s = str(s or "").replace(",", "").strip()
    neg = s.startswith("(") and s.endswith(")")
    s = s.strip("()")
    try:
        v = float(s)
    except ValueError:
        return None
    return -v if neg else v


def parse_nse(rows: list[dict]) -> dict | None:
    """NSE's two rows (DII, FII/FPI) -> one day {date, fii_buy, fii_sell, fii_net, dii_buy, dii_sell, dii_net}."""
    day: dict = {}
    for r in rows or []:
        cat = str(r.get("category", "")).upper()
        who = "fii" if "FII" in cat or "FPI" in cat else "dii" if "DII" in cat else None
        if not who:
            continue
        try:
            day["date"] = dt.datetime.strptime(str(r.get("date")), "%d-%b-%Y").date().isoformat()
        except ValueError:
            return None
        for k, src in (("buy", "buyValue"), ("sell", "sellValue"), ("net", "netValue")):
            day[f"{who}_{k}"] = _num(r.get(src))
    return day if "date" in day and "fii_net" in day and "dii_net" in day else None


def parse_nsdl_months(html: str) -> dict | None:
    """NSDL calendar-year table -> {"year": 2026, "months": {"2026-01": equity net Cr, ...}, "upto": "18 Dec 2026"}."""
    text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html))
    m = re.search(r"Calendar Year - (\d{4})", text)
    if not m:
        return None
    year = int(m.group(1))
    text = text[m.end():]
    months = {}
    for i, name in enumerate(MONTHS):
        mm = re.search(rf"\b{name}\b(?: \*\*)? (-?[\d,]+(?:\.\d+)?)", text)
        if mm:
            months[f"{year}-{i + 1:02d}"] = _num(mm.group(1))
    upto = re.search(r"\*\* up to (\d{1,2} \w{3} \d{4})", text)
    return {"year": year, "months": months, "upto": upto.group(1) if upto else None} if months else None


def nsdl_past_year(client: httpx.Client, page_html: str, year: int) -> dict | None:
    """The NSDL report shows other years through its year drop-down (an ASP.NET postback with the page's form fields)."""
    form = dict(re.findall(r'<input[^>]*name="(__[A-Z]+)"[^>]*value="([^"]*)"', page_html))
    r = client.post(NSDL_YEAR, data={**form, "__EVENTTARGET": "ddl", "__EVENTARGUMENT": "", "ddl": str(year)})
    got = parse_nsdl_months(r.raise_for_status().text)
    return got if got and got["year"] == year else None


def parse_oi(text: str) -> dict | None:
    """Participant-wise OI csv -> index-future long / short contracts of FIIs and clients."""
    out = {}
    for line in text.splitlines():
        cells = [c.strip().strip('"') for c in line.split(",")]
        if len(cells) >= 3 and cells[0] in ("FII", "Client"):
            k = cells[0].lower()
            out[f"{k}_long"], out[f"{k}_short"] = _num(cells[1]), _num(cells[2])
    if out.get("fii_long") is None or out.get("fii_short") is None:
        return None
    t = out["fii_long"] + out["fii_short"]
    out["fii_long_pct"] = round(out["fii_long"] * 100 / t, 1) if t else None
    return out


def _sum(days: list[dict], key: str, since: str) -> float | None:
    vals = [d[key] for d in days if d["date"] >= since and d.get(key) is not None]
    return round(sum(vals), 2) if vals else None


def summary(daily: list[dict], today: dt.date) -> dict:
    """Totals of the cash flows: last session, last 5 sessions, this month, this year (from the rows on file)."""
    if not daily:
        return {}
    last = daily[-1]
    week = daily[-5:]
    out = {"date": last["date"], "first": daily[0]["date"]}
    for who in ("fii", "dii"):
        out[who] = {
            "day": last.get(f"{who}_net"),
            "week": round(sum(d.get(f"{who}_net") or 0 for d in week), 2),
            "month": _sum(daily, f"{who}_net", last["date"][:7] + "-01"),
            "year": _sum(daily, f"{who}_net", last["date"][:4] + "-01-01"),
        }
    out["week_days"] = len(week)
    return out


def build(prev: dict, client: httpx.Client, today: dt.date, oi_pause: float = 0.3) -> dict:
    data = {"daily": list(prev.get("daily", [])), "fpi": prev.get("fpi"), "oi": list(prev.get("oi", [])),
            "oi_none": list(prev.get("oi_none", []))}
    try:  # NSE cash, last session
        client.get(NSE_PAGE)
        day = parse_nse(client.get(NSE_API).raise_for_status().json())
        if day:
            data["daily"] = [d for d in data["daily"] if d["date"] != day["date"]] + [day]
    except Exception:  # noqa: BLE001
        log.exception("NSE FII/DII fetch failed")
    data["daily"] = sorted(data["daily"], key=lambda d: d["date"])[-KEEP_DAYS:]
    try:  # NSDL FPI month by month: this year every evening, each of the last 5 years once
        page = client.get(NSDL_YEAR).raise_for_status().text
        fpi = parse_nsdl_months(page)
        if fpi:
            months = {**(prev.get("fpi") or {}).get("months", {}), **fpi["months"]}
            for y in range(fpi["year"] - PAST_YEARS, fpi["year"]):
                if sum(1 for k in months if k.startswith(f"{y}-")) < 12:
                    try:
                        past = nsdl_past_year(client, page, y)
                        if past:
                            months.update(past["months"])
                    except Exception:  # noqa: BLE001
                        log.warning("NSDL FPI %d failed", y)
            fpi["months"] = dict(sorted(months.items()))
            data["fpi"] = fpi
    except Exception:  # noqa: BLE001
        log.exception("NSDL FPI fetch failed")
    have = {r["date"] for r in data["oi"]} | set(data["oi_none"])
    start = today - dt.timedelta(days=OI_DAYS)
    d = today
    while d >= start:  # participant OI: every weekday not on file yet
        iso = d.isoformat()
        if d.weekday() < 5 and iso not in have:
            try:
                r = client.get(OI_URL.format(d=d.strftime("%d%m%Y")))
                row = parse_oi(r.text) if r.status_code == 200 else None
                if row:
                    data["oi"].append({"date": iso, **row})
                elif r.status_code == 404 and d < today - dt.timedelta(days=3):
                    data["oi_none"].append(iso)  # a holiday: do not ask again (today's file may still be coming)
            except Exception:  # noqa: BLE001
                log.warning("participant OI %s failed", iso)
            time.sleep(oi_pause)
        d -= dt.timedelta(days=1)
    cut = start.isoformat()
    data["oi"] = sorted((r for r in data["oi"] if r["date"] >= cut), key=lambda r: r["date"])
    data["oi_none"] = sorted(x for x in data["oi_none"] if x >= cut)
    data["summary"] = summary(data["daily"], today)
    data["generated_at"] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    return data


def write(out: Path, today: dt.date | None = None) -> None:
    path = out / "flows.json"
    try:
        prev = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        prev = {}
    with httpx.Client(headers=UA, timeout=30.0, follow_redirects=True) as client:
        data = build(prev, client, today or dt.date.today())
    path.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    s = data.get("summary") or {}
    log.info("flows: %d cash days, %d OI days, FII %s DII %s on %s", len(data["daily"]), len(data["oi"]),
             (s.get("fii") or {}).get("day"), (s.get("dii") or {}).get("day"), s.get("date"))
