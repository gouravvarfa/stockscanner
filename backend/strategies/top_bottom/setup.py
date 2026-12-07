"""
Top Bottom signals (2026-12-07): ONLY stocks whose price is close to their System Point, on both sides. Signals only:
no orders, no stop-loss, no quantity (user: "hame bus signals chahiye trade nhi lena hai").

  user: "MUJHE FRESH SIGNAL CHAHIYE USKE ASS PASS HO BUS WAHI", "sell ka bhi karwao", "jo system point ke pass hai
  ussi ka ho" (with the algo app's system spec, so the scanner and the algo use the very same levels).

Runs the SAME Top-Bottom engine as the backtest (backtest.py: daily CLOSES, 1/1 swings confirmed a bar later, no minimum
size, always reversing at the trailing stop) over the last year of the scan's already-fetched daily bars.

  BUY setup  - the system is in a SELL; the BUY point is where it reverses to BUY: the SELL trade's trailing stop (the
               latest confirmed Top, only ever moved down). Price 0-band % BELOW it. Weekly RSI above 60.
  SELL setup - the mirror: the system is in a BUY; the SELL point is the BUY trade's trailing stop (the latest confirmed
               Bottom, only ever moved up). Price 0-band % ABOVE it. Weekly RSI below 40.
  Fresh      - the system has been on the other side for at least FRESH_DAYS sessions (no one-day whipsaws).
  Crossing   - in market hours today's candle is NOT finished: it never makes a swing and never confirms a signal. Its
               price is the live price; when it is already through the point the row is "crossing now (needs the
               daily close)".

Every stock up to MAX_BAND_PCT away (or crossing) is reported; the page narrows it to the owner's band (default 3%).
The strong/weak sector side is decided by the scan (strong-sector stocks: BUY side, weak-sector stocks: SELL side).
"""
from __future__ import annotations

import datetime as dt
from zoneinfo import ZoneInfo

import pandas as pd

from backend.screeners.stock_analysis import StockAnalysisResult
from backend.strategies.top_bottom.backtest import SWING_LEFT_BARS, SWING_RIGHT_BARS, run_top_bottom_backtest
from backend.strategies.top_bottom.swing_detection import detect_confirmed_swings
from backend.strategies.types import StrategySignal

STRATEGY = "Top Bottom"
DEFAULT_BAND_PCT = 3.0
MAX_BAND_PCT = 5.0       # the page's band setting goes up to this
FRESH_DAYS = 5
BUY_WEEKLY_MIN = 60.0
SELL_WEEKLY_MAX = 40.0
LOOKBACK_BARS = 250
IST = ZoneInfo("Asia/Kolkata")
MARKET_CLOSE = dt.time(15, 30)


def _split_unfinished(df: pd.DataFrame, now: dt.datetime | None) -> tuple[pd.DataFrame, float | None]:
    """(the finished daily bars, today's live price or None). Today's candle before 15:30 IST is unfinished."""
    now = (now or dt.datetime.now(IST)).astimezone(IST)
    if df.empty:
        return df, None
    last = pd.Timestamp(df.index[-1]).date()
    if last == now.date() and now.time() < MARKET_CLOSE:
        return df.iloc[:-1], float(df["close"].iloc[-1])
    return df, None


def top_bottom_state(dates: list, closes: list[float]) -> dict | None:
    """The system's state on these finished closes: BUY / SELL / FLAT, since when, and per setup side the point (where
    the system would reverse or enter). None = not a single confirmed swing yet."""
    swings = detect_confirmed_swings(dates, closes, SWING_LEFT_BARS, SWING_RIGHT_BARS)
    tops = [s.price for s in swings if s.kind == "TOP"]
    bottoms = [s.price for s in swings if s.kind == "BOTTOM"]
    if not tops and not bottoms:
        return None
    _, trades = run_top_bottom_backtest("", "", "", "STOCK", 0, dates, closes, closes)
    top = float(tops[-1]) if tops else None
    bottom = float(bottoms[-1]) if bottoms else None
    if not trades:  # FLAT: the first close through the latest Top (BUY) or Bottom (SELL) opens the system
        setups = {}
        if top is not None:
            setups["BUY"] = top
        if bottom is not None:
            setups["SELL"] = bottom
        return {"state": "FLAT", "since": dates[0], "days": len(closes) - 1, "setups": setups}
    t = trades[-1]  # the open one (closed only by END_OF_BACKTEST)
    entry = next((i for i, d in enumerate(dates) if d == t.entry_date), len(dates) - 1)
    # the setup is toward the reversal, at the system's trailing stop level
    setup = "BUY" if t.direction == "SELL" else "SELL"
    return {
        "state": t.direction, "since": t.entry_date, "days": len(closes) - 1 - entry,
        "setups": {setup: float(t.active_stop)},
    }


def evaluate_top_bottom(
    result: StockAnalysisResult, daily_ohlcv: pd.DataFrame, side: str | None = None, sector: str | None = None,
    now: dt.datetime | None = None,
) -> StrategySignal:
    """`side`: "BUY" (a strong-sector stock), "SELL" (a weak-sector stock) or None (either)."""
    def signal(qualifies: bool, explanation: str, extra: dict | None = None, conditions: dict | None = None) -> StrategySignal:
        extra = dict(extra or {})
        if sector:
            extra["sector"] = sector
        return StrategySignal(
            strategy=STRATEGY, symbol=result.symbol, qualifies=qualifies, signal_date=result.data_as_of,
            daily_rsi=result.daily.rsi, weekly_rsi=result.weekly.rsi, monthly_rsi=result.monthly.rsi,
            conditions=conditions or {}, explanation=explanation, extra=extra,
        )

    df, live = _split_unfinished(daily_ohlcv.tail(LOOKBACK_BARS + 1), now)
    df = df.tail(LOOKBACK_BARS)
    if len(df) < 3:
        return signal(False, "Top Bottom: not enough daily bars.")
    dates = [pd.Timestamp(d).to_pydatetime() for d in df.index]
    closes = [float(c) for c in df["close"]]
    st = top_bottom_state(dates, closes)
    if st is None:
        return signal(False, "Top Bottom: no confirmed Top or Bottom yet.")

    last_close = closes[-1]
    price = live if live is not None else last_close

    def dist(setup: str, point: float) -> float:
        # toward the point: positive = not reached yet, negative = through it (only possible on a live price)
        return ((point - price) if setup == "BUY" else (price - point)) / point * 100.0

    choices = st["setups"]
    if side in choices:
        setup = side
    else:  # FLAT with both sides open: the nearer one
        setup = min(choices, key=lambda k: abs(dist(k, choices[k])))
    point = choices[setup]
    distance = dist(setup, point)
    crossing = live is not None and distance < 0
    weekly = result.weekly.rsi
    rsi_ok = weekly is not None and (weekly > BUY_WEEKLY_MIN if setup == "BUY" else weekly < SELL_WEEKLY_MAX)
    side_ok = side is None or side == setup
    fresh = st["days"] >= FRESH_DAYS
    near = crossing or 0.0 <= distance <= MAX_BAND_PCT
    state = ("CROSSING_" if crossing else "NEAR_") + setup if near else f"IN_{st['state']}"
    held = "no signal yet" if st["state"] == "FLAT" else f"on a {st['state']} signal"
    extra = {
        "tb_state": state,
        "tb_side": setup,
        "system_point": round(point, 2),
        "distance_pct": round(distance, 2),
        "last_close": round(last_close, 2),
        "live_price": round(live, 2) if live is not None else None,
        "position_since": str(st["since"].date()),
        "days_in_state": st["days"],
        "crossing": crossing,
    }
    conditions = {"near_point": near, "fresh": fresh, "weekly_rsi": rsi_ok, "sector_side": side_ok}
    rsi_rule = f"above {BUY_WEEKLY_MIN:g}" if setup == "BUY" else f"below {SELL_WEEKLY_MAX:g}"
    where = "below" if setup == "BUY" else "above"
    if not side_ok:
        return signal(False, f"Top Bottom: a {setup} setup, but this stock is scanned for {side} setups only.", extra, conditions)
    if not near:
        return signal(False, f"Top Bottom: price {price:.2f} is {distance:.2f}% {where} the {setup} point {point:.2f} "
                             f"(needs 0-{MAX_BAND_PCT:g}%).", extra, conditions)
    if not fresh:
        return signal(False, f"Top Bottom: {held} for only {st['days']} sessions (fresh needs {FRESH_DAYS}).", extra, conditions)
    if not rsi_ok:
        return signal(False, f"Top Bottom: weekly RSI {weekly if weekly is not None else 'n/a'} is not {rsi_rule}.", extra, conditions)

    if crossing:
        head = (f"Top Bottom {setup} crossing now: live price {price:.2f} is through the {setup} point {point:.2f} - "
                f"needs a daily close {'above' if setup == 'BUY' else 'below'} it.")
    else:
        head = (f"Top Bottom fresh {setup} setup: price {price:.2f} is {distance:.2f}% {where} the {setup} System Point "
                f"{point:.2f} ({held} for {st['days']} sessions). A daily close "
                f"{'above' if setup == 'BUY' else 'below'} {point:.2f} gives the {setup} signal.")
    return signal(True, f"{head} Weekly RSI {weekly:.1f}.", extra, conditions)
