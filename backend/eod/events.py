"""Market event days (2026-12-05, user: Budget and big-company announcement/meeting days beside Anniversary Dates).

Written each evening to events.json:
- upcoming board meetings / results of Nifty 50 companies, from NSE's event calendar and board-meeting intimations;
- the next Budget and RBI policy days;
- how Nifty (NIFTYBEES, adjusted) moved on past Budget and election-result days.
When NSE does not answer, the company list of the previous events.json is kept.
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import logging
from pathlib import Path

import httpx
import pandas as pd

logger = logging.getLogger("scanner.eod")

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36",
      "Accept": "application/json,text/csv,*/*", "Referer": "https://www.nseindia.com/companies-listing/corporate-filings-event-calendar"}
NIFTY50_CSV = "https://archives.nseindia.com/content/indices/ind_nifty50list.csv"
CALENDAR = "https://www.nseindia.com/api/event-calendar"
MEETINGS = "https://www.nseindia.com/api/corporate-board-meetings?index=equities"
# the largest Nifty 50 weights (approximate - weights move daily)
HEAVY = ["HDFCBANK", "RELIANCE", "ICICIBANK", "BHARTIARTL", "INFY", "LT", "SBIN", "ITC", "TCS", "AXISBANK", "KOTAKBANK", "M&M"]

UPCOMING = [  # (date, name, note)
    ("2027-02-01", "Union Budget 2027-28", "Expected date - the Budget has been presented on 1 February since 2017"),
    ("2027-02-05", "RBI policy decision", "MPC meets 3-5 February 2027 (RBI calendar)"),
]
PAST = {
    "Union Budget": ["2007-02-28", "2008-02-29", "2009-07-06", "2010-02-26", "2011-02-28", "2012-03-16", "2013-02-28", "2014-07-10",
                     "2015-02-28", "2016-02-29", "2017-02-01", "2018-02-01", "2019-07-05", "2020-02-01", "2021-02-01", "2022-02-01",
                     "2023-02-01", "2024-07-23", "2025-02-01", "2026-02-01"],
    "Election results": ["2009-05-18", "2014-05-16", "2019-05-23", "2024-06-04"],
}


def past_stats(nifty: pd.DataFrame) -> list[dict]:
    close = nifty["close"].astype(float).dropna()
    out = []
    for name, dates in PAST.items():
        rows = []
        for d in dates:
            i = int(close.index.searchsorted(pd.Timestamp(d)))  # that day, or the next trading day on file
            if i < 1 or i >= len(close) or (close.index[i] - pd.Timestamp(d)).days > 4:
                continue
            after = lambda n: round((close.iloc[i + n] / close.iloc[i] - 1) * 100, 1) if i + n < len(close) else None
            rows.append({"date": d, "traded": close.index[i].date().isoformat(), "day": round((close.iloc[i] / close.iloc[i - 1] - 1) * 100, 1),
                         "before5": round((close.iloc[i - 1] / close.iloc[i - 6] - 1) * 100, 1) if i >= 6 else None,
                         "next5": after(5), "next20": after(20)})
        out.append({"name": name, "rows": rows})
    return out


def company_events(client: httpx.Client, today: dt.date) -> list[dict]:
    names = {r["Symbol"].strip(): r["Company Name"].strip() for r in csv.DictReader(io.StringIO(client.get(NIFTY50_CSV).raise_for_status().text))}
    client.get("https://www.nseindia.com/companies-listing/corporate-filings-event-calendar")  # cookies
    found: dict[tuple[str, str], dict] = {}

    def add(symbol, date, purpose, desc):
        try:
            day = dt.datetime.strptime(str(date), "%d-%b-%Y").date()
        except ValueError:
            return
        if symbol in names and day >= today:
            found.setdefault((day.isoformat(), symbol), {"date": day.isoformat(), "symbol": symbol, "company": names[symbol],
                                                         "purpose": str(purpose or "Board meeting"), "desc": str(desc or "")[:300],
                                                         "heavy": symbol in HEAVY})

    for r in client.get(CALENDAR).raise_for_status().json():
        add(r.get("symbol"), r.get("date"), r.get("purpose"), r.get("bm_desc"))
    for r in client.get(MEETINGS).raise_for_status().json():
        desc = r.get("bm_desc") or ""
        purpose = "Financial results" if "financial results" in desc.lower() else r.get("bm_purpose")
        add(r.get("bm_symbol"), r.get("bm_date"), purpose, desc)
    return sorted(found.values(), key=lambda e: (e["date"], not e["heavy"], e["symbol"]))


def reaction(close: pd.Series, date: pd.Timestamp) -> tuple | None:
    """Move from the last close before the event date to the first close after it (results often come after the market
    closes or on a Saturday), and the 5 trading days that followed."""
    before = int(close.index.searchsorted(date)) - 1
    after = int(close.index.searchsorted(date, side="right"))
    if before < 0 or after >= len(close) or (close.index[after] - date).days > 5:
        return None
    nxt = round((close.iloc[after + 5] / close.iloc[after] - 1) * 100, 1) if after + 5 < len(close) else None
    return round((close.iloc[after] / close.iloc[before] - 1) * 100, 1), nxt


def heavy_history(client: httpx.Client, store: dict[str, pd.DataFrame], today: dt.date) -> list[dict]:
    """Each heavyweight's own meeting / results dates (NSE, from 2011) with what the stock and Nifty did."""
    nifty = store["NIFTYBEES"]["close"].astype(float).dropna()
    out = []
    for sym in HEAVY:
        if sym not in store:
            continue
        close = store[sym]["close"].astype(float).dropna()
        events: dict[dt.date, str] = {}
        company = sym
        for r in client.get(CALENDAR, params={"index": "equities", "symbol": sym}).raise_for_status().json():
            try:
                day = dt.datetime.strptime(r["date"], "%d-%b-%Y").date()
            except (KeyError, ValueError):
                continue
            company = r.get("company") or company
            events[day] = str(r.get("purpose") or "Board meeting")
        rows = []
        for day in sorted((d for d in events if d < today), reverse=True):
            s, n = reaction(close, pd.Timestamp(day)), reaction(nifty, pd.Timestamp(day))
            if s and n:
                rows.append({"date": day.isoformat(), "purpose": events[day], "stock": s[0], "nifty": n[0], "next5": s[1]})
        coming = sorted(d for d in events if d >= today)
        out.append({"symbol": sym, "company": company, "next": {"date": coming[0].isoformat(), "purpose": events[coming[0]]} if coming else None,
                    "rows": rows[:40]})
    return out


def write(out_dir: Path, store: dict[str, pd.DataFrame], today: dt.date | None = None) -> None:
    today = today or dt.date.today()
    path = out_dir / "events.json"
    try:
        with httpx.Client(headers=UA, follow_redirects=True, timeout=40) as client:
            companies, companies_as_of = company_events(client, today), today.isoformat()
            heavy = heavy_history(client, store, today)
    except Exception:  # noqa: BLE001
        logger.exception("NSE event calendar not available - keeping the previous list")
        old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        companies, companies_as_of, heavy = old.get("companies", []), old.get("companies_as_of"), old.get("heavy", [])
    payload = {"generated_at": dt.datetime.utcnow().isoformat() + "Z", "companies": companies, "companies_as_of": companies_as_of, "heavy": heavy,
               "upcoming": [{"date": d, "name": n, "note": note} for d, n, note in UPCOMING if d >= today.isoformat()],
               "past": past_stats(store["NIFTYBEES"]) if "NIFTYBEES" in store else []}
    path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    logger.info("events: %d Nifty 50 company dates", len(companies))
