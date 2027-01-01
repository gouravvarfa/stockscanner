"""Range Analysis across the market (2027-01-01, owner: "january me sabse current month me konse stock chale hai woh
bhi pata chal jaye ... specific month ka bhi backtest kardu jo jis month me acha rahe wah stock aaye or ek top me aaye
ki strong sector ka hai").

For every liquid NSE stock, the % range move of each calendar month from the adjusted bhavcopy history (2006 on),
with the same formula as the single-stock sheet (backend/strategies/range_move.py):

    up month (close >= previous month's close):  (High - Low) / Low  x 100
    down month:                                   (High - Low) / High x 100

The page uses this file for two lists: the month in progress (which stocks are moving most this month) and a month
backtest (which stocks did best in a chosen calendar month, year after year). Stocks of a strong sector (Weekly Sectors
rule: daily, weekly and monthly RSI above 60) or a Leading sector (Weekly Sectors quadrant) are tagged, so the page can
put them on top.

File layout (eod/range_months.json), kept compact because it holds ~1,100 stocks x up to 20 years:
    stocks[i].f = first month as YYYYMM, stocks[i].p = one value per month from there to the month before the current
    one: the % range move, negative for a down month, null for a month with fewer than MIN_DAYS sessions.
    stocks[i].c = the % change from the previous month's close, month by month like p (null where p is null; the
    first month of a stock's history has no previous close, so its value there is null too).
    stocks[i].cur = the month in progress (or the latest month in the data): range move, direction, % change from the
    previous month's close, sessions so far.
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import logging
from pathlib import Path

import numpy as np
import pandas as pd

logger = logging.getLogger("scanner.eod.range_months")

MIN_TURNOVER = 5e7  # Rs 5 crore a day (20-day average), the One Red scanner's liquidity rule
MIN_PRICE = 20.0
MIN_DAYS = 10  # a month with fewer sessions (the listing month, a gap in the data) has no value
STALE_DAYS = 10  # a stock without a candle in the last 10 days of the data is left out (suspended / delisted)
INDUSTRY_FILE = Path(__file__).resolve().parent.parent / "data" / "nse_industry.csv"
EQUITY_FILE = Path(__file__).resolve().parent.parent / "data" / "nse_equity_list.csv"


def equity_symbols() -> frozenset[str]:
    """Symbols of NSE's equity list (EQUITY_L): companies only, no ETFs or liquid funds. Empty if the file is missing."""
    try:
        with open(EQUITY_FILE, encoding="utf-8-sig") as fh:
            return frozenset(r[0].strip().upper() for r in csv.reader(fh) if r and r[0].strip() and r[0].strip() != "SYMBOL")
    except OSError:
        return frozenset()


def _industries() -> dict[str, tuple[str, str]]:
    out: dict[str, tuple[str, str]] = {}
    try:
        with open(INDUSTRY_FILE, encoding="utf-8") as fh:
            for r in csv.DictReader(fh):
                out[r["symbol"]] = (r["company"], r["industry"])
    except OSError:
        pass
    return out


def monthly_moves(df: pd.DataFrame) -> pd.DataFrame:
    """One row per calendar month: pct (range move), up (bool), chg (% from the previous month's close), days."""
    d = df.sort_index()
    d = d[~d.index.duplicated(keep="last")]
    g = d.resample("ME")
    mo = pd.DataFrame({"open": g["open"].first(), "high": g["high"].max(), "low": g["low"].min(),
                       "close": g["close"].last(), "days": g["close"].count()})
    mo = mo[mo["days"] > 0]
    prev = mo["close"].shift(1)
    ref = prev.fillna(mo["open"])
    up = mo["close"] >= ref
    base = np.where(up, mo["low"], mo["high"])
    with np.errstate(divide="ignore", invalid="ignore"):
        pct = (mo["high"] - mo["low"]) / base * 100
        chg = (mo["close"] / prev - 1) * 100
    return pd.DataFrame({"pct": pct.where(base > 0), "up": up, "chg": chg, "days": mo["days"], "close": mo["close"]},
                        index=mo.index)


def _r(v: float | None, n: int = 1) -> float | None:
    return None if v is None or not np.isfinite(v) else round(float(v), n)


def build(store: dict[str, pd.DataFrame], sector_info: dict | None = None, weekly: dict | None = None) -> dict:
    from backend.eod.one_red_scan import leading_from_weekly

    last_day = max(df.index[-1] for df in store.values() if len(df))
    cur_key = (last_day.year, last_day.month)
    members = (sector_info or {}).get("members", {})
    strong_labels = {x["key"]: x["label"] for x in (sector_info or {}).get("sectors", []) if x.get("status") == "strong"}
    leading, lead_members = leading_from_weekly(weekly)
    industries = _industries()
    try:
        from backend.services.instrument_classifier import load_futures_symbols
        fno = load_futures_symbols()
    except Exception:  # noqa: BLE001 - the flag is optional
        fno = frozenset()
    try:
        from backend.services.universe_loader import company_name_for
    except Exception:  # noqa: BLE001
        company_name_for = None  # type: ignore[assignment]

    equities = equity_symbols()
    stocks = []
    for sym in sorted(store):
        df = store[sym]
        try:
            if equities and sym not in equities:  # an ETF / liquid fund (every stock listed here trades today)
                continue
            if len(df) < 40 or df.index[-1] < last_day - pd.Timedelta(days=STALE_DAYS):
                continue
            tail = df.iloc[-20:]
            turnover = float((tail["close"] * tail["volume"]).sum() / len(tail))
            if turnover < MIN_TURNOVER or float(df["close"].iloc[-1]) < MIN_PRICE:
                continue
            mo = monthly_moves(df)
            if mo.empty:
                continue
            keys = [(t.year, t.month) for t in mo.index]
            cur = None
            if keys[-1] == cur_key:
                row = mo.iloc[-1]
                cur = {"pct": _r(row.pct, 2), "up": bool(row.up), "chg": _r(row.chg, 2), "days": int(row.days),
                       "close": _r(row.close, 2)}
                mo = mo.iloc[:-1]
                keys = keys[:-1]
            if mo.empty and cur is None:
                continue
            values: list[float | None] = []
            changes: list[float | None] = []
            for (_, r) in mo.iterrows():
                if r.days < MIN_DAYS or r.pct is None or not np.isfinite(r.pct):
                    values.append(None)
                    changes.append(None)
                else:
                    v = round(float(r.pct), 1)
                    values.append(v if r.up else -v)
                    changes.append(_r(r.chg))
            # no leading gap: start at the first month with a value
            first = next((i for i, v in enumerate(values) if v is not None), len(values))
            values, changes, keys = values[first:], changes[first:], keys[first:]
            strong_tags = [strong_labels[t["key"]] for t in members.get(sym, []) if t["key"] in strong_labels]
            lead_tags = lead_members.get(sym, [])
            company, industry = industries.get(sym, (None, None))
            if company is None and company_name_for is not None:
                try:
                    company = company_name_for(sym)
                except Exception:  # noqa: BLE001
                    company = None
            stocks.append({
                "s": sym,
                "n": company,
                "ind": industry,
                "st": ", ".join(dict.fromkeys(strong_tags)) or None,
                "ld": ", ".join(dict.fromkeys(lead_tags)) or None,
                "fno": sym in fno,
                "to": round(turnover / 1e7, 1),
                "f": keys[0][0] * 100 + keys[0][1] if keys else None,
                "p": values,
                "c": changes,
                "cur": cur,
            })
        except Exception:  # noqa: BLE001 - one bad stock never stops the file
            logger.exception("range months failed for %s", sym)

    return {
        "data_as_of": last_day.date().isoformat(),
        "generated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": "NSE bhavcopy (end of day, split / bonus adjusted)",
        "rules": {"min_turnover_cr": MIN_TURNOVER / 1e7, "min_price": MIN_PRICE, "min_days": MIN_DAYS,
                  "orange": 20.0, "green": 30.0},
        "current": {"year": cur_key[0], "month": cur_key[1]},
        "strong_sectors": sorted(strong_labels.values()),
        "leading_sectors": [x["label"] for x in leading],
        "stocks": stocks,
    }


def write(out_dir: Path, store: dict[str, pd.DataFrame], sector_info: dict | None = None) -> dict:
    try:  # the Weekly Sectors report is written earlier in the same evening job
        weekly = json.loads((out_dir / "weekly.json").read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001 - leading sectors are optional
        weekly = None
    payload = build(store, sector_info, weekly)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "range_months.json").write_text(json.dumps(payload, separators=(",", ":"), default=str), encoding="utf-8")
    logger.info("range months: %d stocks", len(payload["stocks"]))
    return payload
