"""
Top Bottom in the Setup Scanner (2026-12-07, user: "jo stock apne system point ke aas paas aaye").

Runs the SAME Top-Bottom engine as the backtest (backtest.py, daily closes, 1/1 swings) over the last year of the
scan's already-fetched daily bars, and reports a stock when its close is at a System Point:
  - "Near BUY point" / "Near SELL point": the close is within NEAR_PCT of the level whose close-break flips the system
    (in a SELL: the latest confirmed Top, below it; in a BUY: the latest confirmed Bottom, above it);
  - "BUY today" / "SELL today": the latest bar's close crossed it, so the new side started today.
Both sides (2026-12-07, user: "sell system point bhi ayega na").
"""
from __future__ import annotations

import pandas as pd

from backend.screeners.stock_analysis import StockAnalysisResult
from backend.strategies.top_bottom.backtest import run_top_bottom_backtest
from backend.strategies.types import StrategySignal

STRATEGY = "Top Bottom"
NEAR_PCT = 1.0
LOOKBACK_BARS = 250


def evaluate_top_bottom(result: StockAnalysisResult, daily_ohlcv: pd.DataFrame, near_pct: float = NEAR_PCT) -> StrategySignal:
    def signal(qualifies: bool, explanation: str, extra: dict | None = None, conditions: dict | None = None) -> StrategySignal:
        return StrategySignal(
            strategy=STRATEGY, symbol=result.symbol, qualifies=qualifies, signal_date=result.data_as_of,
            daily_rsi=result.daily.rsi, weekly_rsi=result.weekly.rsi, monthly_rsi=result.monthly.rsi,
            conditions=conditions or {}, explanation=explanation, extra=extra or {},
        )

    df = daily_ohlcv.tail(LOOKBACK_BARS)
    if len(df) < 20:
        return signal(False, "Top Bottom: not enough daily bars.")
    dates = [pd.Timestamp(d).to_pydatetime() for d in df.index]
    closes = [float(c) for c in df["close"]]
    _, trades = run_top_bottom_backtest(result.symbol, result.symbol, "", "STOCK", 0, dates, closes, closes)
    if not trades:
        return signal(False, "Top Bottom: no System Point yet.")
    t = trades[-1]  # still open: closed only by END_OF_BACKTEST
    close = closes[-1]
    buy = t.direction == "BUY"
    triggered = t.entry_date == dates[-1]
    if triggered:
        # the system flipped on today's close: the trade's own System Point, its first stop-loss
        state = "BUY_TRIGGERED" if buy else "SELL_TRIGGERED"
        point, stop = t.system_point, t.active_stop
        near = True
    else:
        # the trailing stop is the level whose close-break flips the system to the other side
        state = "NEAR_SELL" if buy else "NEAR_BUY"
        point, stop = t.active_stop, None
        near = abs(close - point) / close * 100.0 <= near_pct
    side = "BUY" if state in ("BUY_TRIGGERED", "NEAR_BUY") else "SELL"
    gap = (close - point) / point * 100.0  # + above the point, - below it
    conditions = {"near_system_point": near and not triggered, "triggered_today": triggered}
    extra = {
        "tb_state": state if near else ("IN_BUY" if buy else "IN_SELL"),
        "tb_side": side,
        "system_point": round(point, 2),
        "stop_loss": round(stop, 2) if stop is not None else None,
        "distance_pct": round(gap, 2),
        "position_since": str(t.entry_date.date()),
    }
    if not near:
        return signal(False, f"Top Bottom: close {close:.2f} is not within {near_pct:g}% of the {side} System Point {point:.2f}.", extra, conditions)
    level = "Top" if side == "BUY" else "Bottom"
    other = "Bottom" if side == "BUY" else "Top"
    if not triggered:
        explanation = (
            f"Top Bottom: close {close:.2f} is {abs(gap):.2f}% {'below' if side == 'BUY' else 'above'} the {side} System Point "
            f"{point:.2f} (the latest confirmed {level}). A daily close {'above' if side == 'BUY' else 'below'} {point:.2f} "
            f"starts a {side}; its stop-loss is the latest confirmed {other}."
        )
    else:
        explanation = (
            f"Top Bottom: today's close {close:.2f} broke the {side} System Point {point:.2f} - a {side} at {point:.2f} with "
            f"stop-loss {stop:.2f} (the latest confirmed {other}), trailing with each new {other}."
        )
    return signal(True, explanation, extra, conditions)
