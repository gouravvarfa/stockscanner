"""Minor GFS intraday RSI states (2026-12-21, owner: "minor gfs ka bhi karna hai ... daily 60 uppar hourly 60 uppar or 15
minute 38 45 ... advanced ke liye 15 minute par 58 se 65 tak").

The live strategy preview already has each stock's daily RSI state from the evening file. Minor GFS also needs the
hourly and the 15-minute RSI. For the candidates (strong / leading sector stocks with a daily RSI of 55+ at the last
close) this engine fetches ~30 days of 15-minute candles ONCE a day from Angel One, at background priority (a chart
always goes first), and from then on closes each new 15-minute and hourly bar from the live price feed that the
Live Strategies stream already receives - no further REST calls. If it ever misses a bar (no one was watching, Render
slept), that stock is fetched again.

Hourly bars are NSE's: 9:15, 10:15 ... 14:15 and the short 15:15-15:30 bar, built from the 15-minute candles.
The browser steps both states with the live price for the bar still forming, exactly like the daily RSI.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import logging

import numpy as np
import pandas as pd

logger = logging.getLogger(__name__)

PERIOD = 14
HISTORY_DAYS = 30
MIN_BARS = PERIOD + 1
M15 = pd.Timedelta(minutes=15)
H1 = pd.Timedelta(minutes=60)
CONCURRENCY = 2
RETRY_S = 300.0  # a stock that failed or went stale is fetched again at most every 5 minutes


def _state(closes: np.ndarray) -> dict | None:
    if len(closes) < MIN_BARS:
        return None
    d = np.diff(closes)
    g, lo = np.clip(d, 0.0, None), np.clip(-d, 0.0, None)
    ag, al = float(g[:PERIOD].mean()), float(lo[:PERIOD].mean())
    for i in range(PERIOD, len(d)):
        ag = (ag * (PERIOD - 1) + g[i]) / PERIOD
        al = (al * (PERIOD - 1) + lo[i]) / PERIOD
    return {"ag": ag, "al": al, "c": float(closes[-1])}


def _step(state: dict | None, close: float) -> dict | None:
    if state is None:
        return None
    ch = close - state["c"]
    return {"ag": (state["ag"] * (PERIOD - 1) + max(ch, 0.0)) / PERIOD,
            "al": (state["al"] * (PERIOD - 1) + max(-ch, 0.0)) / PERIOD, "c": close}


def bucket15(t: pd.Timestamp) -> pd.Timestamp:
    return t.floor("15min")


def bucket_hour(t: pd.Timestamp) -> pd.Timestamp:
    """Start of NSE's hourly bar holding `t` (bars start at 9:15, 10:15, ...)."""
    open_ = t.normalize() + pd.Timedelta(hours=9, minutes=15)
    return open_ + H1 * int((t - open_) // H1)


def _hour_end(start: pd.Timestamp) -> pd.Timestamp:
    return min(start + H1, start.normalize() + pd.Timedelta(hours=15, minutes=30))


def from_candles(df: pd.DataFrame, now: pd.Timestamp) -> dict | None:
    """States from completed 15-minute candles (index = bar start, IST naive)."""
    if df is None or len(df) < MIN_BARS:
        return None
    closes = df["close"].to_numpy(dtype=float)
    hours = df["close"].groupby(df.index.map(bucket_hour)).last()
    done = hours[[_hour_end(h) <= now for h in hours.index]]
    return {"m15": _state(closes), "last15": df.index[-1],
            "h1": _state(done.to_numpy(dtype=float)), "lasth": done.index[-1] if len(done) else None,
            "track15": None, "trackh": None, "ltp": None, "seen": None}


LAST_BAR = dt.time(15, 15)
OPEN_BAR = dt.time(9, 15)
TRUST_S = 20.0  # a bar's close is taken from the last price seen at most this long before the bar ended


def follows(prev: pd.Timestamp | None, cur: pd.Timestamp, step: pd.Timedelta) -> bool:
    """True when `cur` is the bar straight after `prev` (the day's last bar is followed by a later day's 9:15)."""
    if prev is None:
        return False
    if prev.date() < cur.date():
        return prev.time() == LAST_BAR and cur.time() == OPEN_BAR
    return cur - prev == step


class MinorEngine:
    def __init__(self) -> None:
        self.day: dt.date | None = None
        self.states: dict[str, dict] = {}
        self.wanted: list[str] = []
        self.version = 0
        self._task: asyncio.Task | None = None
        self._stale: set[str] = set()
        self._tried: dict[str, float] = {}  # symbol -> when it was last fetched (monotonic), so a failing one waits

    def status(self) -> dict:
        return {"loaded": sum(1 for s in self.states.values() if s.get("m15")), "total": len(self.wanted),
                "loading": bool(self._task and not self._task.done())}

    def ensure(self, symbols: list[str], today: dt.date) -> None:
        """Start the day's fetch (once a day, or for stocks found stale) in the background."""
        if self.day != today or set(symbols) != set(self.wanted):
            if self.day != today:
                self.states, self._tried = {}, {}
            self.day, self.wanted = today, list(symbols)
            self._stale = {s for s in symbols if s not in self.states}
        if self._stale and not (self._task and not self._task.done()):
            import time

            t = time.monotonic()
            todo = sorted(x for x in self._stale if t - self._tried.get(x, -1e9) >= RETRY_S)
            if not todo:
                return
            self._stale -= set(todo)
            for x in todo:
                self._tried[x] = t
            self._task = asyncio.create_task(self._load(todo))

    async def _load(self, symbols: list[str]) -> None:
        from backend.live.market_hours import IST
        from backend.services.provider_factory import get_angelone_provider

        provider = get_angelone_provider()
        try:
            matches = await provider.resolve_equities(symbols)
        except Exception:  # noqa: BLE001
            logger.exception("minor gfs: symbol lookup failed")
            return
        sem = asyncio.Semaphore(CONCURRENCY)

        async def one(sym: str) -> None:
            m = matches.get(sym)
            if m is None:
                return
            async with sem:
                try:
                    df = await provider.get_intraday_ohlc(m.exch_seg, m.token, "FIFTEEN_MINUTE", days_back=HISTORY_DAYS)
                except Exception:  # noqa: BLE001 - tried again after RETRY_S
                    logger.warning("minor gfs: 15m candles failed for %s", sym)
                    self._stale.add(sym)
                    return
            now = pd.Timestamp(dt.datetime.now(IST).replace(tzinfo=None))
            st = from_candles(df, now)
            if st is None:
                self._stale.add(sym)
                return
            self.states[sym] = st
            self.version += 1

        await asyncio.gather(*(one(s) for s in symbols))

    def on_quotes(self, quotes: dict[str, tuple[float, float | None]], now: pd.Timestamp) -> None:
        """Close 15-minute and hourly bars from the live prices (called every couple of seconds while streaming). A bar
        is closed only when the price was seen in its last TRUST_S seconds and it follows the saved bars straight on;
        otherwise the stock is fetched again."""
        b15, bh = bucket15(now), bucket_hour(now)
        changed = False
        for sym, st in self.states.items():
            q = quotes.get(sym)
            if q is None:
                continue
            ok = True
            if st["track15"] is None:  # first price after the fetch: nothing may be missing in between
                ok = follows(st["last15"], b15, M15) and (st["lasth"] is None or follows(st["lasth"], bh, H1))
            else:
                if b15 != st["track15"]:
                    fresh = (st["track15"] + M15) - st["seen"] <= pd.Timedelta(seconds=TRUST_S)
                    if fresh and follows(st["last15"], st["track15"], M15) and b15 - st["track15"] == M15:
                        st["m15"], st["last15"] = _step(st["m15"], st["ltp"]), st["track15"]
                        changed = True
                    else:
                        ok = False
                if ok and bh != st["trackh"]:
                    if follows(st["lasth"], st["trackh"], H1) if st["lasth"] is not None else False:
                        st["h1"], st["lasth"] = _step(st["h1"], st["ltp"]), st["trackh"]
                        changed = True
                    else:
                        ok = False
            if not ok:
                self._stale.add(sym)
                continue
            st["track15"], st["trackh"], st["ltp"], st["seen"] = b15, bh, q[0], now
        for sym in self._stale:
            if self.states.pop(sym, None) is not None:
                changed = True
        if changed:
            self.version += 1

    def payload(self) -> dict:
        def pack(s: dict | None) -> list | None:
            return None if s is None else [round(s["ag"], 6), round(s["al"], 6), round(s["c"], 4)]

        return {sym: {"m": pack(st["m15"]), "h": pack(st["h1"])} for sym, st in self.states.items() if st.get("m15")}


engine = MinorEngine()
