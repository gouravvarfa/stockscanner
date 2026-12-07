"""
Sector Rotation (2026-12-07, user: every year some sector leads - Pharma now, IT around 2020 - and when a sector
outperforms, which of its stocks lead, and which stock leads EVERY time it outperforms).

From the end-of-day store (adjusted daily closes since 2006). The NSE sector-index files only go back to Oct 2020, so
a sector's yearly return here is the MEDIAN calendar-year return of its stocks (the same members the scanners use);
Nifty = NIFTYBEES. A year counts for a stock only when it traded most of that year. The running year is year-to-date.

  - years: every sector's return per year, ranked, and Nifty's;
  - a sector OUTPERFORMED in a year when its return beat the MARKET's - the median return of every stock of every
    sector here. Not Nifty: today's members of a sector include small companies that later grew (survivor bias), which
    lifts old years far above Nifty; the market median has the same bias, so the comparison stays fair. Nifty is shown;
  - in each such year its top stocks; and per stock, in how many of the sector's outperform years it beat the
    sector itself ("leads every time") and by how much on average;
  - now: each sector's 1-, 3- and 6-month and year-to-date return, for "who leads today".
Written to rotation.json by the evening job.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
from pathlib import Path

import pandas as pd

logger = logging.getLogger("scanner.eod.rotation")

# overlapping twins left out (Private Bank ~ Banking, Healthcare ~ Pharma, CPSE ~ PSE)
SKIP = {"pvt_bank", "healthcare", "cpse"}
FIRST_YEAR = 2010
MIN_DAYS = 150          # a stock needs this many trading days in a full year to count
MIN_STOCKS = 3          # a sector-year needs this many stocks
TOP_PER_YEAR = 5
MIN_TURNOVER_CR = 2.0   # a leader needs a 3-month median daily turnover of at least this (rupees crore)
MIN_OUT_YEARS = 4       # a stock needs data in this many of its sector's outperform years to be a "consistent leader"


def _year_returns(close: pd.Series, years: list[int], current: int) -> dict[int, float]:
    out: dict[int, float] = {}
    ends = close.groupby(close.index.year).last()
    counts = close.groupby(close.index.year).size()
    for y in years:
        if y - 1 not in ends.index or y not in ends.index:
            continue
        if y != current and counts.get(y, 0) < MIN_DAYS:
            continue
        prev = float(ends[y - 1])
        if prev > 0:
            out[y] = (float(ends[y]) / prev - 1.0) * 100.0
    return out


def _period_return(close: pd.Series, days: int) -> float | None:
    if close.empty:
        return None
    start = close[close.index <= close.index[-1] - pd.Timedelta(days=days)]
    if start.empty or float(start.iloc[-1]) <= 0:
        return None
    return (float(close.iloc[-1]) / float(start.iloc[-1]) - 1.0) * 100.0


def _median(values: list[float]) -> float | None:
    return float(pd.Series(values).median()) if len(values) >= MIN_STOCKS else None


def build(store: dict[str, pd.DataFrame], members: dict[str, list[dict]], sectors: list[dict]) -> dict:
    nifty = store.get("NIFTYBEES")
    last_day = max(df.index[-1] for df in store.values() if not df.empty)
    current = last_day.year
    years = list(range(FIRST_YEAR, current + 1))
    stock_years: dict[str, dict[int, float]] = {}
    stock_now: dict[str, dict] = {}
    by_sector: dict[str, list[str]] = {}
    for sym, tags in members.items():
        df = store.get(sym)
        if df is None or df.empty:
            continue
        close = df["close"].dropna()
        stock_years[sym] = _year_returns(close, years, current)
        recent = close.index[-1] >= last_day - pd.Timedelta(days=10)
        tail = df.tail(63)
        turnover = float((tail["close"] * tail["volume"]).median()) / 1e7 if "volume" in df else 0.0
        stock_now[sym] = {"ytd": stock_years[sym].get(current) if recent else None,
                          "m3": _period_return(close, 91) if recent else None, "liquid": recent and turnover >= MIN_TURNOVER_CR}
        for t in tags:
            by_sector.setdefault(t["key"], []).append(sym)

    nifty_years = _year_returns(nifty["close"].dropna(), years, current) if nifty is not None else {}
    market_years = {}
    for y in years:
        med = _median([r[y] for r in stock_years.values() if y in r])
        if med is not None:
            market_years[y] = med
    out_sectors = []
    for s in sectors:
        key = s["key"]
        syms = by_sector.get(key, [])
        if key in SKIP or len(syms) < MIN_STOCKS:
            continue
        yearly: dict[int, float] = {}
        for y in years:
            med = _median([stock_years[x][y] for x in syms if y in stock_years.get(x, {})])
            if med is not None:
                yearly[y] = med
        # periods "now": median of the members' own returns
        now = {}
        for label, days in (("m1", 30), ("m3", 91), ("m6", 182)):
            vals = []
            for x in syms:
                c = store[x]["close"].dropna()
                if c.index[-1] >= last_day - pd.Timedelta(days=10):
                    r = _period_return(c, days)
                    if r is not None:
                        vals.append(r)
            now[label] = _median(vals)
        now["ytd"] = yearly.get(current)

        out_years = [y for y in years if y in yearly and y in market_years and yearly[y] > market_years[y]]
        leaders_by_year = []
        for y in out_years:
            ranked = sorted(((stock_years[x][y], x) for x in syms if y in stock_years.get(x, {})), reverse=True)
            leaders_by_year.append({"year": y, "sector": round(yearly[y], 1), "market": round(market_years[y], 1),
                                    "top": [{"symbol": x, "ret": round(r, 1)} for r, x in ranked[:TOP_PER_YEAR]]})
        consistent = []
        done_years = [y for y in out_years if y != current]  # judge on finished years only
        for x in syms:
            have = [y for y in done_years if y in stock_years.get(x, {})]
            if len(have) < MIN_OUT_YEARS or not stock_now[x]["liquid"]:
                continue
            excess = [stock_years[x][y] - yearly[y] for y in have]
            hits = sum(1 for e in excess if e > 0)
            consistent.append({
                "symbol": x, "hits": hits, "years": len(have),
                "hit_rate": round(hits / len(have) * 100.0, 0),
                "avg_ret": round(sum(stock_years[x][y] for y in have) / len(have), 1),
                "avg_excess": round(sum(excess) / len(excess), 1),
                "ytd": None if stock_now[x]["ytd"] is None else round(stock_now[x]["ytd"], 1),
                "m3": None if stock_now[x]["m3"] is None else round(stock_now[x]["m3"], 1),
            })
        consistent.sort(key=lambda r: (-r["hit_rate"], -r["hits"], -r["avg_excess"]))
        out_sectors.append({
            "key": key, "label": s["label"], "stocks": len(syms),
            "years": {str(y): round(v, 1) for y, v in yearly.items()},
            "now": {k: (None if v is None else round(v, 1)) for k, v in now.items()},
            "outperform_years": out_years,
            "leaders_by_year": leaders_by_year,
            "consistent": consistent[:15],
        })
    return {
        "generated_at": dt.datetime.utcnow().isoformat() + "Z",
        "as_of": last_day.date().isoformat(),
        "current_year": current,
        "years": [y for y in years if any(str(y) in s["years"] for s in out_sectors)],
        "nifty": {str(y): round(v, 1) for y, v in nifty_years.items()},
        "market": {str(y): round(v, 1) for y, v in market_years.items()},
        "nifty_now": {k: (None if nifty is None or (r := _period_return(nifty["close"].dropna(), d)) is None else round(r, 1))
                      for k, d in (("m1", 30), ("m3", 91), ("m6", 182))},
        "sectors": out_sectors,
    }


def write(out_dir: Path, store: dict[str, pd.DataFrame]) -> None:
    from backend.eod import sectors as sec
    from backend.services.sector_strength_service import SECTORS

    # every sector's stocks (classify() lists only the strong / 40-support ones): NSE index members + NSE industry tags
    snap = json.loads(sec.CONSTITUENTS.read_text(encoding="utf-8")).get("sectors", {})
    extra = sec.industry_members()
    members: dict[str, list[dict]] = {}
    for s in SECTORS:
        for sym in {m["symbol"] for m in snap.get(s["key"], [])} | set(extra.get(s["key"], [])):
            members.setdefault(sym, []).append({"key": s["key"]})
    payload = build(store, members, SECTORS)
    (out_dir / "rotation.json").write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    logger.info("rotation: %d sectors, years %s", len(payload["sectors"]), payload["years"][:1] + payload["years"][-1:])
