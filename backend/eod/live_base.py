"""Live strategy preview base from end-of-day data (2026-12-21, owner: "Strategy One, GFS, Advanced GFS, 50 GFS ...
live ... or prd karo or nrd bhi baki sab eod wala hi rehnedo", "leading or strong sector ke chahiye", "alag alag tab",
"slow kuch bhi nhi hona chahiye").

Strategy One and the three GFS screens need only the daily, weekly and monthly RSI. Wilder's RSI moves one step per
new close, so this file keeps, for every stock of a strong or a leading sector, the RSI averages after the last
completed candle of each timeframe. In market hours the browser takes the live price as today's close and steps the
RSI once per timeframe - the same numbers the scanner would get, without a scan, a server job or an Angel One call.

PRD and NRD need the swing structure of the whole history, so their lists here are the evening result (shown as such).
Output: eod/live_base.json.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
from pathlib import Path

import numpy as np
import pandas as pd

from backend.indicators.resample import to_monthly, to_weekly

logger = logging.getLogger(__name__)

PERIOD = 14
HISTORY_DAYS = 1500  # the live scan's MONTHLY_RSI_LOOKBACK_DAYS, same as the evening Setup Scanner
MIN_DAILY_BARS = 60
MIN_HIGHER_BARS = 20  # analyze_stock reads weekly / monthly RSI only from 20 bars on
LIVE_STRATEGIES = ("Strategy One", "GFS", "Advanced GFS", "50 GFS")
EOD_STRATEGIES = ("PRD", "NRD", "PRD Forming", "NRD Forming")


def wilder_state(close: pd.Series) -> dict | None:
    """Average gain / loss after the last close - the exact recursion of backend.indicators.rsi.rsi()."""
    c = close.to_numpy(dtype=float)
    if len(c) <= PERIOD:
        return None
    d = np.diff(c)
    g, lo = np.clip(d, 0.0, None), np.clip(-d, 0.0, None)
    ag, al = float(g[:PERIOD].mean()), float(lo[:PERIOD].mean())
    for i in range(PERIOD, len(d)):
        ag = (ag * (PERIOD - 1) + g[i]) / PERIOD
        al = (al * (PERIOD - 1) + lo[i]) / PERIOD
    return {"ag": ag, "al": al, "c": float(c[-1]), "rsi": rsi_of(ag, al)}


def rsi_of(ag: float, al: float) -> float:
    return 100.0 if al == 0 else 100.0 - 100.0 / (1.0 + ag / al)


def step(state: dict, close: float) -> float:
    """RSI with one more close after `state` (the browser does the same in TypeScript)."""
    ch = close - state["c"]
    ag = (state["ag"] * (PERIOD - 1) + max(ch, 0.0)) / PERIOD
    al = (state["al"] * (PERIOD - 1) + max(-ch, 0.0)) / PERIOD
    return rsi_of(ag, al)


def _r(x: float | None, nd: int = 6) -> float | None:
    return None if x is None else round(float(x), nd)


def _pack(state: dict | None) -> dict | None:
    return None if state is None else {"ag": _r(state["ag"]), "al": _r(state["al"]), "c": _r(state["c"], 4), "rsi": _r(state["rsi"])}


def _higher(frame: pd.DataFrame) -> dict | None:
    """Weekly / monthly RSI states with the last (possibly still running) period: `cur` = after it, `prev` = before it.
    A live day in the same week / month as the last data day steps from `prev` (that period is still running); a
    live day in a later week / month steps from `cur` (the period has ended)."""
    if len(frame) < MIN_HIGHER_BARS + 1:
        return None
    close = frame["close"]
    return {"period_end": frame.index[-1].date().isoformat(), "cur": _pack(wilder_state(close)), "prev": _pack(wilder_state(close.iloc[:-1]))}


def stock_base(df: pd.DataFrame) -> dict | None:
    tail = df[df.index >= df.index[-1] - pd.Timedelta(days=HISTORY_DAYS)]
    if len(tail) < MIN_DAILY_BARS:
        return None
    daily = wilder_state(tail["close"])
    if daily is None:
        return None
    return {"d": _pack(daily), "w": _higher(to_weekly(tail, include_partial=True)), "m": _higher(to_monthly(tail, include_partial=True))}


def _signal_row(sig) -> dict:
    extra = sig.extra or {}
    return {"symbol": sig.symbol, "daily_rsi": _r(sig.daily_rsi, 2), "weekly_rsi": _r(sig.weekly_rsi, 2),
            "monthly_rsi": _r(sig.monthly_rsi, 2), "explanation": sig.explanation,
            "timeframes": extra.get("divergence_timeframes") or [], "status": extra.get("status")}


def build(store: dict[str, pd.DataFrame], sector_info: dict | None, weekly: dict | None) -> dict:
    from backend.eod.one_red_scan import leading_from_weekly
    from backend.screeners.stock_analysis import analyze_stock
    from backend.services.config_store import get_current_config, get_current_multi_strategy_config
    from backend.services.scan_service import _evaluate_all_strategies

    config = get_current_config()
    multi = get_current_multi_strategy_config()
    members = (sector_info or {}).get("members", {})
    strong_keys = {x["key"] for x in (sector_info or {}).get("sectors", []) if x["status"] == "strong"}
    strong_labels = {x["key"]: x["label"] for x in (sector_info or {}).get("sectors", []) if x["status"] == "strong"}
    leading, lead_members = leading_from_weekly(weekly)
    strong_syms = {s for s, tags in members.items() if any(t["key"] in strong_keys for t in tags)}
    symbols = sorted((strong_syms | set(lead_members)) & set(store))
    try:
        from backend.services.instrument_classifier import load_futures_symbols
        fno = load_futures_symbols()
    except Exception:  # noqa: BLE001 - the flag is optional
        fno = frozenset()

    stocks: dict[str, dict] = {}
    eod: dict[str, list] = {name: [] for name in LIVE_STRATEGIES + EOD_STRATEGIES}
    for sym in symbols:
        df = store[sym]
        try:
            base = stock_base(df)
            if base is None:
                continue
            tail = df[df.index >= df.index[-1] - pd.Timedelta(days=HISTORY_DAYS)]
            res = analyze_stock(sym, tail, config)
            if res is None:
                continue
            for name, sig in _evaluate_all_strategies(res, tail, multi, False):
                if name in eod:
                    eod[name].append(_signal_row(sig))
        except Exception:  # noqa: BLE001 - one bad stock never stops the file
            logger.exception("live base failed for %s", sym)
            continue
        strong_tags = [strong_labels[t["key"]] for t in members.get(sym, []) if t["key"] in strong_keys]
        stocks[sym] = {**base, "div": bool(res.disqualified_by_divergence), "fno": sym in fno,
                       "strong": bool(strong_tags), "leading": sym in lead_members,
                       "sector": ", ".join(dict.fromkeys(strong_tags + lead_members.get(sym, []))) or None,
                       "close": _r(float(df["close"].iloc[-1]), 2)}

    last_day = max(df.index[-1] for df in store.values() if len(df))
    so = config.stock_rsi
    return {
        "data_as_of": last_day.date().isoformat(),
        "generated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": "NSE bhavcopy (end of day)",
        "rules": {
            "Strategy One": {"weekly_min": so.weekly_min, "weekly_max": so.weekly_max, "monthly_min": so.monthly_min},
            "GFS": multi.gfs.model_dump(), "Advanced GFS": multi.advanced_gfs.model_dump(), "50 GFS": multi.gfs50.model_dump(),
            "PRD": {"leg_rsi_min": multi.prd.leg_rsi_min}, "NRD": {"leg_rsi_max": multi.nrd.leg_rsi_max},
        },
        "strong_sectors": sorted(strong_labels.values()),
        "leading_sectors": [x["label"] for x in leading],
        "stocks": stocks,
        "eod": eod,
    }


def write(out_dir: Path, store: dict[str, pd.DataFrame], sector_info: dict | None = None) -> dict:
    try:  # the Weekly Sectors report is written earlier in the same evening job
        weekly = json.loads((out_dir / "weekly.json").read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001 - leading sectors are optional
        weekly = None
    payload = build(store, sector_info, weekly)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "live_base.json").write_text(json.dumps(payload, separators=(",", ":"), default=str), encoding="utf-8")
    logger.info("live base: %d stocks", len(payload["stocks"]))
    return payload
