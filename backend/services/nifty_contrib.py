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
    """(factors, sectors, fitted_at) at once: the saved fit, refitted in the background at most once a day (a refit
    takes ~51 Angel One calls, so nothing waits for it)."""
    if _state["factors"] is None:
        _load_file()
    if provider is not None and time.time() - _state["at"] >= REFIT_EVERY_S and not _lock.locked():
        _state["at"] = time.time()  # one try a day, success or not
        asyncio.get_running_loop().create_task(_refit(provider))
    return _state["factors"] or {}, _state["sectors"], _state["fitted_at"]


async def _refit(provider) -> None:
    async with _lock:
        try:
            from backend.services import chart_service

            syms, sectors = await _constituents()
            cols = {}
            for s in syms + [INDEX]:
                df = await chart_service.get_candles(provider, s, "15m")
                cols[s] = df["close"].astype(float)
                await asyncio.sleep(0.3)  # gentle on Angel One; charts come first
            index = cols.pop(INDEX)
            f, err = fit(pd.DataFrame(cols), index)
            if err <= MAX_FIT_ERROR and len(f) >= 45:
                _state.update(factors=f, sectors=sectors, fitted_at=dt.date.today().isoformat(), source="fit")
                logger.info("nifty factors refitted, max error %.1f pts", err)
            else:
                logger.warning("nifty factors refit rejected (max error %.1f pts, %d stocks)", err, len(f))
        except Exception:  # noqa: BLE001 - the last factors stay
            logger.exception("nifty factors refit failed")


def eod_days(hist: dict[str, pd.DataFrame], index_closes: pd.Series, n: int = 30) -> dict:
    """Contributors of each of the last n sessions from the evening NSE bhavcopy history (no Angel One calls)."""
    if _state["factors"] is None:
        _load_file()
    f, sectors = _state["factors"] or {}, _state["sectors"]
    table = pd.DataFrame({s: hist[s]["close"].astype(float) for s in f if s in hist and len(hist[s])})
    table = table.join(index_closes.rename(INDEX), how="left").sort_index().tail(n + 1)
    out = []
    for i in range(1, len(table)):
        prev, now = table.iloc[i - 1].dropna().to_dict(), table.iloc[i].dropna().to_dict()
        rows = contributions(f, prev, now, sectors)
        a, b = now.get(INDEX), prev.get(INDEX)
        out.append({"date": pd.Timestamp(table.index[i]).date().isoformat(), "rows": rows,
                    "sum": round(sum(r["pts"] for r in rows), 1), "nifty": round(a, 2) if a else None,
                    "nifty_change": round(a - b, 1) if a and b else None})
    return {"fitted_at": _state["fitted_at"], "days": out[::-1]}


def nifty_closes(root: Path) -> pd.Series:
    """The Nifty 50's closes from NSE's daily index files (raw_idx/<year>/<yyyymmdd>.csv)."""
    vals = {}
    for p in sorted((root / "raw_idx").glob("*/*.csv"))[-120:]:
        for line in p.read_text(encoding="utf-8", errors="ignore").splitlines():
            if line.startswith("Nifty 50,"):
                parts = line.split(",")
                try:
                    vals[pd.Timestamp(dt.datetime.strptime(parts[1], "%d-%m-%Y").date())] = float(parts[5])
                except (ValueError, IndexError):
                    pass
                break
    return pd.Series(vals, dtype=float).sort_index()


def write(out_dir: Path, root: Path, hist: dict[str, pd.DataFrame]) -> dict:
    payload = eod_days(hist, nifty_closes(root))
    payload["generated_at"] = dt.datetime.now(dt.timezone.utc).isoformat()
    payload["data_as_of"] = payload["days"][0]["date"] if payload["days"] else None
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "nifty_movers.json").write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    return payload
