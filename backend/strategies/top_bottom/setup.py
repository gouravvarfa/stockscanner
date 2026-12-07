"""
Top Bottom in the Setup Scanner (2026-12-07, user: "jo stock apne system point ke aas paas aaye").

Runs the SAME Top-Bottom engine as the backtest (backtest.py, daily closes, 1/1 swings) over the last year of the
scan's already-fetched daily bars, and reports a stock when its close is at its BUY System Point:
  - "Near BUY point": the system is in a SELL, and the close is at most NEAR_PCT below the level whose close-break
    flips it to BUY (the latest confirmed Top, trailing);
  - "BUY triggered": the latest bar's close crossed that level, so the BUY started today.
Buy side only: the Setup Scanner runs on the stocks of today's strong sectors.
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
    last = len(closes) - 1
    triggered = t.direction == "BUY" and t.entry_date == dates[last]
    if t.direction == "SELL":
        point, stop = t.active_stop, None  # the close-break above it flips the system to BUY
        gap = (point - close) / close * 100.0
        near = 0.0 <= gap <= near_pct
        state = "NEAR_BUY"
    else:
        point, stop = t.system_point, t.active_stop
        gap = (close - point) / point * 100.0
        near = triggered
        state = "BUY_TRIGGERED"
    conditions = {"near_buy_point": near and state == "NEAR_BUY", "buy_triggered_today": triggered}
    extra = {
        "tb_state": state if near else ("IN_BUY" if t.direction == "BUY" else "IN_SELL"),
        "system_point": round(point, 2),
        "stop_loss": round(stop, 2) if stop is not None else None,
        "distance_pct": round(gap, 2),
        "position_since": str(t.entry_date.date()),
    }
    if not near:
        return signal(False, f"Top Bottom: close {close:.2f} is not at the BUY System Point {point:.2f}.", extra, conditions)
    if state == "NEAR_BUY":
        explanation = (
            f"Top Bottom: close {close:.2f} is {gap:.2f}% below the BUY System Point {point:.2f} (the latest confirmed "
            f"Top). A daily close above {point:.2f} starts a BUY; its stop-loss is the latest confirmed Bottom."
        )
    else:
        explanation = (
            f"Top Bottom: today's close {close:.2f} broke the BUY System Point {point:.2f} - a BUY at {point:.2f} with "
            f"stop-loss {stop:.2f} (the latest confirmed Bottom), trailing up with each new Bottom."
        )
    return signal(True, explanation, extra, conditions)
