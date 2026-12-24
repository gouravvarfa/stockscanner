"""Nifty 50 contributors (owner, 2026-12-24: "nifty 50 ka chart hai usme din ka yah pata chal sakta hai kya ki kis
company ke karan down hai or kis company karan uppar gaya").

The Nifty is a free-float market-cap index: its level is the sum over its 50 stocks of (free-float shares x price),
divided by a fixed divisor. So Nifty = sum(a_i * price_i) for constants a_i (Nifty points per rupee of stock i), and a
stock moved the Nifty by exactly a_i x (price - previous close) points; its weight is a_i x price / Nifty.

NSE's own weight APIs refuse automated clients (403 / retired), so a_i is fitted: non-negative least squares of the
Nifty's 15-minute closes on its 50 stocks' 15-minute closes over the last ~3 weeks (Angel One candles). On 24 Dec 2026
both halves of the window gave the same weights to 0.1 % and the fit stayed within 2 Nifty points. The fit is redone
once a day; backend/data/nifty50_factors.json (that first fit) is the fallback. It is an estimate: points can differ
from NSE's by a few, the order of who moved the index does not.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import io
import json
import logging
import time
from pathlib import Path

import numpy as np
import pandas as pd

logger = logging.getLogger(__name__)

FACTORS_FILE = Path(__file__).resolve().parents[1] / "data" / "nifty50_factors.json"
CONSTITUENTS_URL = "https://archives.nseindia.com/content/indices/ind_nifty50list.csv"
REFIT_EVERY_S = 24 * 3600
MAX_FIT_ERROR = 15.0  # Nifty points; a worse fit is not used
INDEX = "NIFTY"

_state: dict = {"factors": None, "sectors": {}, "fitted_at": None, "at": 0.0, "source": None}
_lock = asyncio.Lock()
_days_cache: dict = {"at": 0.0, "key": None, "data": None}


def nnls(a: np.ndarray, b: np.ndarray, iters: int = 200) -> np.ndarray:
    """Non-negative least squares by dropping negative columns and refitting (enough for 50 well-scaled columns)."""
    act = np.ones(a.shape[1], bool)
    x = np.zeros(a.shape[1])
    for _ in range(iters):
        x = np.zeros(a.shape[1])
        x[act] = np.linalg.lstsq(a[:, act], b, rcond=None)[0]
        if (x >= 0).all():
            return x
        act &= x > 0
    return np.clip(x, 0, None)


def fit(prices: pd.DataFrame, index: pd.Series) -> tuple[dict[str, float], float]:
    """Columns = stocks, rows = the same timestamps as `index`. Returns ({symbol: points per rupee}, max error)."""
    both = prices.join(index.rename("__index__"), how="inner").dropna()
    y = both.pop("__index__").to_numpy(float)
    x = both.to_numpy(float)
    a = nnls(x, y)
    err = float(np.abs(x @ a - y).max()) if len(y) else float("inf")
    return {s: float(v) for s, v in zip(both.columns, a)}, err


def contributions(factors: dict[str, float], prev: dict[str, float], now: dict[str, float],
                  sectors: dict[str, str] | None = None) -> list[dict]:
    """One row per stock with both prices: points it moved the Nifty, its day change % and its weight %."""
    level = sum(a * prev[s] for s, a in factors.items() if s in prev) or 1.0
    rows = []
    for s, a in factors.items():
        if s not in prev or s not in now or not prev[s]:
            continue
        rows.append({"symbol": s, "pts": round(a * (now[s] - prev[s]), 2), "pct": round((now[s] / prev[s] - 1) * 100, 2),
                     "w": round(a * prev[s] / level * 100, 2), "sector": (sectors or {}).get(s)})
    rows.sort(key=lambda r: -r["pts"])
    return rows


def _load_file() -> None:
    try:
        data = json.loads(FACTORS_FILE.read_text(encoding="utf-8"))
        _state.update(factors=data["factors"], sectors=data.get("sectors", {}), fitted_at=data.get("fitted_at"),
                      source="saved fit")
    except Exception:  # noqa: BLE001
        logger.exception("nifty factors file unreadable")


async def _constituents() -> tuple[list[str], dict[str, str]]:
    import httpx

    try:
        async with httpx.AsyncClient(timeout=15.0, headers={"User-Agent": "Mozilla/5.0"}) as client:
            text = (await client.get(CONSTITUENTS_URL)).text
        df = pd.read_csv(io.StringIO(text))
        return df["Symbol"].tolist(), dict(zip(df["Symbol"], df["Industry"]))
    except Exception:  # noqa: BLE001 - the saved list is used
        return list((_state["factors"] or {}).keys()), dict(_state["sectors"])


async def factors(provider) -> tuple[dict[str, float], dict[str, str], str | None]:
    """(factors, sectors, fitted_at): refitted at most once a day, the saved fit until then or if a refit fails."""
    if _state["factors"] is None:
        _load_file()
    if time.time() - _state["at"] < REFIT_EVERY_S:
        return _state["factors"] or {}, _state["sectors"], _state["fitted_at"]
    async with _lock:
        if time.time() - _state["at"] < REFIT_EVERY_S:
            return _state["factors"] or {}, _state["sectors"], _state["fitted_at"]
        _state["at"] = time.time()  # one try a day, success or not
        try:
            from backend.services import chart_service

            syms, sectors = await _constituents()
            cols = {}
            for s in syms + [INDEX]:
                df = await chart_service.get_candles(provider, s, "15m")
                cols[s] = df["close"].astype(float)
            index = cols.pop(INDEX)
            f, err = fit(pd.DataFrame(cols), index)
            if err <= MAX_FIT_ERROR and len(f) >= 45:
                _state.update(factors=f, sectors=sectors, fitted_at=dt.date.today().isoformat(), source="fit")
                logger.info("nifty factors refitted, max error %.1f pts", err)
            else:
                logger.warning("nifty factors refit rejected (max error %.1f pts, %d stocks)", err, len(f))
        except Exception:  # noqa: BLE001 - the last factors stay
            logger.exception("nifty factors refit failed")
    return _state["factors"] or {}, _state["sectors"], _state["fitted_at"]


async def days(provider, n: int = 30) -> dict:
    """Contributors of each of the last n sessions, from daily candles (kept 10 minutes)."""
    from backend.services import chart_service

    f, sectors, fitted = await factors(provider)
    key = (n, fitted)
    if _days_cache["key"] == key and time.time() - _days_cache["at"] < 600:
        return _days_cache["data"]
    closes = {}
    for s in list(f) + [INDEX]:
        try:
            df = await chart_service.get_candles(provider, s, "1D")
        except Exception:  # noqa: BLE001 - one stock missing only drops its row
            logger.warning("nifty contributors: no daily candles for %s", s)
            continue
        closes[s] = df["close"].astype(float)
    table = pd.DataFrame(closes).sort_index()
    table = table[table.index.dayofweek < 5].tail(n + 1)
    out = []
    for i in range(1, len(table)):
        prev, now = table.iloc[i - 1].dropna().to_dict(), table.iloc[i].dropna().to_dict()
        rows = contributions(f, prev, now, sectors)
        nifty = (now.get(INDEX), prev.get(INDEX))
        out.append({"date": pd.Timestamp(table.index[i]).date().isoformat(), "rows": rows,
                    "sum": round(sum(r["pts"] for r in rows), 1),
                    "nifty": round(nifty[0], 2) if nifty[0] else None,
                    "nifty_change": round(nifty[0] - nifty[1], 1) if nifty[0] and nifty[1] else None})
    data = {"fitted_at": fitted, "days": out[::-1]}
    _days_cache.update(at=time.time(), key=key, data=data)
    return data
