"""Numerology tested on the market (2026-12-16, owner: "isko market ke perspect se bhot advanced karna").

Writes numerology.json for the Numerology page: how the market actually behaved on each numerology number, on NSE
end-of-day data, so the page can show every number next to its real record and say plainly when there is no edge.

  Nifty / Bank Nifty  NIFTYBEES / BANKBEES daily closes (the ETFs track the indices; NSE data from 2006). Days grouped
                      by the Universal Day, months by the index's own Personal Month (birth = the index base date).
  Market              the equal-weight average daily return of every NSE stock that day, by Universal Day and Month.
  Stocks              every stock with an NSE listing date: its daily return MINUS that day's market average (so a
                      market-wide day does not count), grouped by the stock's own Personal Day / Year.

Each group: days, average return %, % of up days, average size of the move, share of big moves, and z = how far the
average is from the overall average in standard errors (|z| < 3 is ordinary chance for this many tests).
Numbers follow the page (frontend/src/pages/numerology/numerology.ts): every cycle reduced to 1-9.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
from pathlib import Path

import numpy as np
import pandas as pd

logger = logging.getLogger(__name__)

LISTING_CSV = Path(__file__).resolve().parents[1] / "data" / "nse_equity_list.csv"
INDICES = {  # name -> (store symbol, birth = base date of the index)
    "nifty": ("NIFTYBEES", dt.date(1995, 11, 3), "Nifty 50"),
    "banknifty": ("BANKBEES", dt.date(2000, 1, 1), "Nifty Bank"),
}
BIG_MOVE = {"index": 2.0, "market": 2.0, "stock": 5.0}  # % daily move counted as "big"


def _single(v: np.ndarray | int) -> np.ndarray | int:
    """Digit sum reduced to 1-9 (0 stays 0): 1 + (n - 1) % 9 for n > 0."""
    a = np.asarray(v)
    out = np.where(a > 0, 1 + (a - 1) % 9, 0)
    return out if out.ndim else int(out)


def universal(dates: pd.DatetimeIndex) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    uy = _single(dates.year.values)
    um = _single(uy + dates.month.values)
    ud = _single(um + dates.day.values)
    return uy, um, ud


def personal(birth_day: np.ndarray | int, birth_month: np.ndarray | int, dates: pd.DatetimeIndex | np.ndarray,
             years=None, months=None, days=None) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    if years is None:
        years, months, days = dates.year.values, dates.month.values, dates.day.values
    py = _single(_single(birth_day) + _single(birth_month) + _single(years))
    pm = _single(py + months)
    pd_ = _single(pm + days)
    return py, pm, pd_


def group_stats(ret: np.ndarray, keys: np.ndarray, big: float) -> list[dict]:
    """ret in %, one row per key 1-9."""
    ok = np.isfinite(ret)
    ret, keys = ret[ok], keys[ok]
    mu, sd = float(ret.mean()), float(ret.std()) or 1.0
    rows = []
    for k in range(1, 10):
        r = ret[keys == k]
        if not len(r):
            rows.append({"n": k, "days": 0})
            continue
        rows.append({
            "n": k, "days": int(len(r)), "avg": round(float(r.mean()), 3), "up": round(float((r > 0).mean() * 100), 1),
            "move": round(float(np.abs(r).mean()), 2), "big": round(float((np.abs(r) >= big).mean() * 100), 1),
            "z": round((float(r.mean()) - mu) / (sd / np.sqrt(len(r))), 2),
        })
    return rows


def _summary(ret: np.ndarray) -> dict:
    r = ret[np.isfinite(ret)]
    return {"days": int(len(r)), "avg": round(float(r.mean()), 3), "up": round(float((r > 0).mean() * 100), 1),
            "move": round(float(np.abs(r).mean()), 2)}


def listing_dates() -> dict[str, dt.date]:
    out: dict[str, dt.date] = {}
    df = pd.read_csv(LISTING_CSV, skipinitialspace=True)
    df.columns = [c.strip() for c in df.columns]
    for sym, d in zip(df["SYMBOL"], df["DATE OF LISTING"]):
        try:
            out[str(sym).strip()] = dt.datetime.strptime(str(d).strip(), "%d-%b-%Y").date()
        except ValueError:
            continue
    return out


def build(store: dict[str, pd.DataFrame]) -> dict:
    out: dict = {"generated_at": dt.datetime.utcnow().isoformat() + "Z"}

    # ---- indices (ETF proxies) ----
    for key, (sym, birth, label) in INDICES.items():
        df = store.get(sym)
        if df is None or len(df) < 500:
            continue
        close = df["close"].astype(float)
        ret = close.pct_change().mul(100).iloc[1:]
        ret = ret[ret.abs() < 15]  # a bad print or an unadjusted split, never a real index day
        idx = ret.index
        _, _, ud = universal(idx)
        monthly = close.resample("ME").last().pct_change().mul(100).dropna()
        _, mpm, _ = personal(birth.day, birth.month, monthly.index)
        out[key] = {
            "label": label, "proxy": sym, "birth": birth.isoformat(), "from": idx[0].date().isoformat(),
            "to": idx[-1].date().isoformat(), "all": _summary(ret.values),
            "by_universal_day": group_stats(ret.values, ud, BIG_MOVE["index"]),
            # the index's own Personal Day is the Universal Day shifted by a fixed amount (one birth date), so only
            # its Personal Month is a separate test
            "by_personal_month": group_stats(monthly.values, mpm, 6.0),
        }
        out["data_as_of"] = idx[-1].date().isoformat()

    # ---- every stock: returns, the market's equal-weight day, excess returns ----
    listed = listing_dates()
    frames = []
    for sym, df in store.items():
        birth = listed.get(sym)
        if birth is None or len(df) < 250:
            continue
        r = df["close"].astype(float).pct_change().mul(100).iloc[1:]
        r = r[r.abs() < 25]  # splits / bonuses not adjusted, circuit noise
        if len(r):
            frames.append(pd.DataFrame({"sym": sym, "ret": r.values, "bd": birth.day, "bm": birth.month}, index=r.index))
    if frames:
        allr = pd.concat(frames)
        market = allr.groupby(level=0)["ret"].mean()
        market = market[allr.groupby(level=0).size() >= 200]  # days with a real cross-section
        _, um, ud = universal(market.index)
        mon = (1 + market / 100).resample("ME").prod().sub(1).mul(100)
        _, mum, _ = universal(mon.index)
        out["market"] = {
            "label": "All NSE stocks (equal weight)", "from": market.index[0].date().isoformat(),
            "all": _summary(market.values),
            "by_universal_day": group_stats(market.values, ud, BIG_MOVE["market"]),
            "by_universal_month": group_stats(mon.values, mum, 6.0),
        }
        allr = allr[allr.index.isin(market.index)]
        excess = allr["ret"].values - market.reindex(allr.index).values
        idx = allr.index
        py, _, pdd = personal(allr["bd"].values, allr["bm"].values, None, idx.year.values, idx.month.values, idx.day.values)
        out["stocks"] = {
            "label": "Every listed stock, return minus that day's market", "stocks": int(allr["sym"].nunique()),
            "from": idx.min().date().isoformat(), "rows": int(len(allr)),
            "by_personal_day": group_stats(excess, pdd, BIG_MOVE["stock"]),
            "by_personal_year": group_stats(excess, py, BIG_MOVE["stock"]),
        }
    return out


def write(out_dir: Path, store: dict[str, pd.DataFrame]) -> None:
    data = build(store)
    (out_dir / "numerology.json").write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    logger.info("numerology: %s", ", ".join(k for k in data if isinstance(data[k], dict)))
