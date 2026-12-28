"""
Chart datafeed adapter: Frontend (lightweight-charts) -> this module ->
the existing AngelOneProvider -> real Angel One market data. Angel One
remains the only market-data source; no second provider is introduced.

Timeframes with no native Angel One interval (4H/1W/1M) are built by
resampling real fetched bars (backend/indicators/resample.py — the same
resampling already used by the main scan pipeline for weekly/monthly RSI).
Never fabricates candles: a resampled timeframe is only ever built from
bars Angel One actually returned, and an in-progress trailing period is
dropped rather than shown as if it were a completed bar.
"""
from __future__ import annotations

import asyncio
import time
from collections import OrderedDict

import pandas as pd

from backend.indicators.resample import resample_ohlcv
from backend.live import market_hours
from backend.providers.angelone_provider import AngelOneProvider
from backend.providers.market_data_router import MONTHLY_RSI_LOOKBACK_DAYS, DataUnavailableError

# Timeframes Angel One's historical-candle endpoint supports natively.
_NATIVE_INTERVAL = {
    "1m": "ONE_MINUTE",
    "5m": "FIVE_MINUTE",
    "15m": "FIFTEEN_MINUTE",
    "30m": "THIRTY_MINUTE",
    "1H": "ONE_HOUR",
    "1D": "ONE_DAY",
}

# Timeframes built by resampling a native base interval's real bars.
_AGGREGATE_FROM = {
    "4H": ("ONE_HOUR", "4h"),
    "1W": ("ONE_DAY", "W-FRI"),
    "1M": ("ONE_DAY", "ME"),
}

VALID_TIMEFRAMES = set(_NATIVE_INTERVAL) | set(_AGGREGATE_FROM)

# How many calendar days of history to request per timeframe — generous
# enough for a useful chart without requesting more than Angel One is
# likely to actually hold for intraday granularities. "1M" reuses the same
# MONTHLY_RSI_LOOKBACK_DAYS the scanner's monthly RSI is computed from, so
# the chart's monthly RSI can never disagree with the scanner's for the
# same stock (both resample from the same depth of daily history).
_LOOKBACK_DAYS = {
    "1m": 5, "5m": 10, "15m": 20, "30m": 40, "1H": 90,
    "4H": 180, "1D": 800, "1W": MONTHLY_RSI_LOOKBACK_DAYS, "1M": MONTHLY_RSI_LOOKBACK_DAYS,
}


class ChartUnsupportedTimeframeError(RuntimeError):
    pass


# 2026-12-21 (owner: "chart bhot dhire open horaha hai"): 1D, 1W, 1M and the frontend's today-fill each fetched the same
# daily candles separately - three or four Angel One calls for one chart, every open. Now one fetch of the 1W/1M depth
# (with today's forming candle) serves all of them for a short while; 1D gets the same rows it always had (its last
# _LOOKBACK_DAYS["1D"] days). Requests that arrive together share the one call. Live candles still come from the
# WebSocket feed; this only holds the history the chart opens with.
DAILY_TTL_OPEN_S = 60.0
DAILY_TTL_CLOSED_S = 15 * 60.0
DAILY_CACHE_MAX = 64
_daily_cache: "OrderedDict[tuple, tuple[float, pd.DataFrame]]" = OrderedDict()
_daily_locks: dict[tuple, asyncio.Lock] = {}


def clear_daily_cache() -> None:
    _daily_cache.clear()
    _daily_locks.clear()


async def _daily_bars(angelone: AngelOneProvider, match) -> pd.DataFrame:
    key = (id(angelone), match.exch_seg, match.token)
    ttl = DAILY_TTL_OPEN_S if market_hours.market_state() == "MARKET_OPEN" else DAILY_TTL_CLOSED_S
    lock = _daily_locks.setdefault(key, asyncio.Lock())
    async with lock:
        hit = _daily_cache.get(key)
        if hit is not None and time.monotonic() - hit[0] < ttl:
            _daily_cache.move_to_end(key)
            return hit[1]
        df = await angelone.get_intraday_ohlc(
            match.exch_seg, match.token, "ONE_DAY", MONTHLY_RSI_LOOKBACK_DAYS, include_partial=True,
        )
        _daily_cache[key] = (time.monotonic(), df)
        _daily_cache.move_to_end(key)
        while len(_daily_cache) > DAILY_CACHE_MAX:
            old, _ = _daily_cache.popitem(last=False)
            _daily_locks.pop(old, None)
        return df


MCX_PREFIX = "MCX:"
FUT_PREFIX = "FUT:"
MCX_CONTRACTS = 3  # at most this many live contracts are stitched into one series


async def _stitched_candles(angelone: AngelOneProvider, contracts: list[tuple[str, str, pd.Timestamp, float]],
                            timeframe: str, what: str) -> pd.DataFrame:
    """One continuous series from futures contracts (exch_seg, token, expiry, volume factor), nearest expiry first: every candle comes
    from the nearest contract that had not expired yet (the front month). A contract still live today covers up to
    now, so the farther ones are only fetched when the nearest has already expired (a stale scrip master on the day
    after expiry). Angel One serves only live contracts, so the history is as long as the front contract's life."""
    base, rule = (_NATIVE_INTERVAL[timeframe], None) if timeframe in _NATIVE_INTERVAL else _AGGREGATE_FROM[timeframe]
    days = _LOOKBACK_DAYS[timeframe]
    today = pd.Timestamp.now(tz="Asia/Kolkata").normalize().tz_localize(None)
    rows: dict[pd.Timestamp, pd.Series] = {}
    for exch_seg, token, expiry, factor in contracts[:MCX_CONTRACTS]:  # nearest expiry first: it wins every candle it was live for
        try:
            df = await angelone.get_intraday_ohlc(exch_seg, token, base, days, include_partial=True)
        except Exception:  # noqa: BLE001 - one contract without data must not stop the rest
            df = None
        if df is not None and not df.empty:
            if factor != 1 and "volume" in df:
                df = df.assign(volume=df["volume"] * factor)
            for ts, row in df[df.index.normalize() <= expiry.normalize()].iterrows():
                rows.setdefault(ts, row)
        if expiry.normalize() >= today and rows:
            break
    if not rows:
        raise DataUnavailableError(f"Angel One returned no candles for {what}.")
    out = pd.DataFrame.from_dict(rows, orient="index").sort_index()
    if rule:
        out = resample_ohlcv(out, rule, include_partial=timeframe in ("1W", "1M"))
    return out.dropna(subset=["open", "high", "low", "close"])


async def _mcx_candles(angelone: AngelOneProvider, name: str, timeframe: str) -> pd.DataFrame:
    """An MCX commodity ("MCX:GOLD") as one continuous front-month series (2026-12-24, owner: "isme commodities bhi
    add karwao")."""
    from backend.providers import angelone_scrip_master as scrip_master

    contracts = await scrip_master.mcx_commodity_contracts(name)
    if not contracts:
        raise DataUnavailableError(f"No live MCX {name} futures contract found.")
    return await _stitched_candles(angelone, [("MCX", t, pd.Timestamp(e), 1) for t, e in contracts], timeframe, f"MCX {name}")


async def _future_candles(angelone: AngelOneProvider, name: str, timeframe: str) -> pd.DataFrame:
    """A stock's or index's futures ("FUT:RELIANCE", "FUT:NIFTY") as one continuous front-month series (Futures
    Charts, 2026-12-28)."""
    from backend.providers import angelone_scrip_master as scrip_master

    contracts = await scrip_master.future_contracts(name)
    if not contracts:
        raise DataUnavailableError(f"{name} has no live futures contract - is it an F&O stock?")
    # Angel One's futures candles count volume in lots, the live feed in shares (2026-12-28: RELIANCE FUT 78,707 on
    # 24 Dec = 3.9 crore shares): the candles are turned into shares, so the live bar and the past bars match
    return await _stitched_candles(
        angelone, [(c.exch_seg, c.token, pd.Timestamp(c.expiry), c.lot_size or 1) for c in contracts], timeframe,
        f"{name} futures")


async def get_candles(angelone: AngelOneProvider, symbol: str, timeframe: str, long_history: bool = False) -> pd.DataFrame:
    """
    `long_history=True` (only ever passed when the chart was opened from
    Cup Breakout — see backend/api/chart.py) serves 1D/1W/1M from the SAME
    ~10-year chunked-fetch + dedicated cache the Cup scanner itself uses
    (backend/providers/cup_history.py), instead of the normal single-call
    ~4.1-year window every other strategy's chart view uses. A single Angel
    One call was verified live (2026-09-23) to silently truncate well short
    of 10 years (e.g. ~5.5y for a 10y request), which is exactly why Cup's
    own history fetch already chunks — this reuses that, rather than
    duplicating chunking logic here. Never changes the default (short)
    window any other caller gets, so monthly-RSI parity with the scanner
    (see the depth-matching note above) is untouched for every other
    strategy's chart.
    """
    if timeframe not in VALID_TIMEFRAMES:
        raise ChartUnsupportedTimeframeError(
            f"Unsupported timeframe '{timeframe}'. Must be one of {sorted(VALID_TIMEFRAMES)}."
        )

    if symbol.upper().startswith(MCX_PREFIX):
        return await _mcx_candles(angelone, symbol[len(MCX_PREFIX):].strip().upper(), timeframe)
    if symbol.upper().startswith(FUT_PREFIX):
        return await _future_candles(angelone, symbol[len(FUT_PREFIX):].strip().upper(), timeframe)

    if long_history and timeframe in ("1D", "1W", "1M"):
        from backend.config.cup_config import DEFAULT_CUP_CONFIG
        from backend.providers.cup_history import CupDataUnavailableError, fetch_cup_history

        try:
            base_bars = await fetch_cup_history(angelone, symbol, DEFAULT_CUP_CONFIG)
        except CupDataUnavailableError as exc:
            raise DataUnavailableError(str(exc)) from exc
        if timeframe == "1D" or base_bars.empty:
            return base_bars
        rule = "W-FRI" if timeframe == "1W" else "ME"
        # include_partial=True: the chart must show the current in-progress
        # week/month (e.g. APLAPOLLO's live September 2026 candle), built
        # from whatever real completed daily bars already exist for it —
        # never fabricated, never used for strategy confirmation (see
        # resample_ohlcv's docstring).
        return resample_ohlcv(base_bars, rule, include_partial=True).dropna(subset=["open", "high", "low", "close"])

    if symbol.upper() in ("USDINR", "USD/INR", "USDINR FUT"):
        # USD/INR chart (2026-12-18): the front-month CDS future, the closest live USD/INR price Angel One has.
        match = await angelone.resolve_currency_future("USDINR")
    else:
        match = await angelone.resolve_equity(symbol)
    if match is None and symbol.upper() not in ("USDINR", "USD/INR", "USDINR FUT"):
        # Not a stock: a sector index chart (Weekly Sectors opens e.g. "NIFTY PSU BANK"), by Angel One's exact
        # index name. Index candles have no volume.
        match = await angelone.resolve_index(symbol)
    if match is None:
        raise DataUnavailableError(f"Angel One has no equity or index listing for '{symbol}'.")

    days = _LOOKBACK_DAYS[timeframe]

    # 1D shows today's still-forming candle live (2026-09-28) — real ticks
    # Angel One already has, never fabricated; every OTHER caller of
    # get_intraday_ohlc (the scanner, Expiry Level 1/5) omits this and
    # keeps seeing confirmed-only candles, unaffected.
    if timeframe in ("1D", "1W", "1M"):
        daily = await _daily_bars(angelone, match)
        if timeframe == "1D":
            if daily.empty:
                return daily
            return daily[daily.index >= daily.index[-1] - pd.Timedelta(days=days)]
        if daily.empty:
            return daily
        rule = _AGGREGATE_FROM[timeframe][1]
        return resample_ohlcv(daily, rule, include_partial=True).dropna(subset=["open", "high", "low", "close"])

    if timeframe in _NATIVE_INTERVAL:
        return await angelone.get_intraday_ohlc(
            match.exch_seg, match.token, _NATIVE_INTERVAL[timeframe], days,
            include_partial=(timeframe == "1D"),
        )

    base_interval, rule = _AGGREGATE_FROM[timeframe]
    # Only the 1W/1M base fetch (ONE_DAY) needs today's live day — 4H's own
    # base fetch (ONE_HOUR) is untouched, since 4H has no "current period"
    # concept for this chart (see the include_partial note below).
    base_bars = await angelone.get_intraday_ohlc(
        match.exch_seg, match.token, base_interval, days, include_partial=(base_interval == "ONE_DAY"),
    )
    if base_bars.empty:
        return base_bars

    # include_partial=True for 1W/1M only (never 4H — see module docstring:
    # 4H has no meaningful "current period" concept for this chart and
    # dropping its trailing bucket is still correct) — same live-current-
    # period rule as the long_history path above.
    resampled = resample_ohlcv(base_bars, rule, include_partial=timeframe in ("1W", "1M"))
    # resample_ohlcv only drops a bucket when EVERY column is NaN, but a
    # calendar-fixed bucket (e.g. "4h") that falls entirely outside market
    # hours/on a non-trading day still gets a real volume SUM of 0 (not
    # NaN) while open/high/low/close are NaN — that row must still be
    # dropped rather than shown as a null/fabricated candle.
    return resampled.dropna(subset=["open", "high", "low", "close"])
