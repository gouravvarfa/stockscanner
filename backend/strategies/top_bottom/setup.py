"""
Top Bottom fresh BUY setups (2026-12-07, user: "jo latest system point se thoda niche ho wah stocks aaye, strong sector
me, weekly 60 ke uppar, bus buy side" - "MUJHE FRESH SIGNAL CHAHIYE USKE ASS PASS HO BUS WAHI").

Runs the SAME Top-Bottom engine as the backtest (backtest.py: daily closes, 1/1 swings, confirmed a bar later, no
minimum size) over the last year of the scan's already-fetched daily bars. A stock qualifies when:
  - the system is in a SELL, so the BUY System Point - the latest confirmed Top, trailing - has NOT been closed above
    yet (a fresh setup, not a BUY already running);
  - the last close is 0-NEAR_PCT % BELOW that point: distance = (point - close) / point;
  - the stock's weekly RSI(14) is above WEEKLY_MIN.
Strong sectors come from the scan itself (the Setup Scanner scans only the stocks of today's strong sectors).
Also reported: the would-be stop-loss (the latest confirmed Bottom) and the risk % from the point to that stop.
"""
from __future__ import annotations

import pandas as pd

from backend.screeners.stock_analysis import StockAnalysisResult
from backend.strategies.top_bottom.backtest import SWING_LEFT_BARS, SWING_RIGHT_BARS, run_top_bottom_backtest
from backend.strategies.top_bottom.swing_detection import detect_confirmed_swings
from backend.strategies.types import StrategySignal

STRATEGY = "Top Bottom"
NEAR_PCT = 3.0
WEEKLY_MIN = 60.0
LOOKBACK_BARS = 250


def evaluate_top_bottom(
    result: StockAnalysisResult, daily_ohlcv: pd.DataFrame, near_pct: float = NEAR_PCT, weekly_min: float = WEEKLY_MIN
) -> StrategySignal:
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
    t = trades[-1]  # the open one (closed only by END_OF_BACKTEST)
    close = closes[-1]
    if t.direction != "SELL":
        return signal(False, f"Top Bottom: already in a BUY since {t.entry_date.date()} - not a fresh setup.",
                      {"tb_state": "IN_BUY", "position_since": str(t.entry_date.date())})

    point = t.active_stop  # the latest confirmed Top (trailing): a daily close above it starts the BUY
    distance = (point - close) / point * 100.0
    bottoms = [s for s in detect_confirmed_swings(dates, closes, SWING_LEFT_BARS, SWING_RIGHT_BARS) if s.kind == "BOTTOM"]
    stop = bottoms[-1].price if bottoms else None
    risk = (point - stop) / point * 100.0 if stop is not None and stop < point else None
    weekly = result.weekly.rsi
    near = 0.0 < distance <= near_pct
    strong = weekly is not None and weekly > weekly_min
    conditions = {"below_buy_point_within_pct": near, "weekly_rsi_above_min": strong, "not_in_buy": True}
    extra = {
        "tb_state": "NEAR_BUY" if near else "IN_SELL",
        "tb_side": "BUY",
        "system_point": round(point, 2),
        "stop_loss": round(stop, 2) if stop is not None else None,
        "risk_pct": round(risk, 2) if risk is not None else None,
        "distance_pct": round(distance, 2),
        "position_since": str(t.entry_date.date()),
    }
    if not near:
        return signal(False, f"Top Bottom: close {close:.2f} is {distance:.2f}% below the BUY point {point:.2f} (needs 0-{near_pct:g}%).", extra, conditions)
    if not strong:
        return signal(False, f"Top Bottom: weekly RSI {weekly if weekly is not None else 'n/a'} is not above {weekly_min:g}.", extra, conditions)
    stop_txt = f"; the stop-loss would be the latest confirmed Bottom {stop:.2f} ({risk:.2f}% risk)" if risk is not None else ""
    explanation = (
        f"Top Bottom fresh BUY setup: close {close:.2f} is {distance:.2f}% below the BUY System Point {point:.2f} "
        f"(the latest confirmed Top, not crossed yet). A daily close above {point:.2f} starts the BUY{stop_txt}. "
        f"Weekly RSI {weekly:.1f}."
    )
    return signal(True, explanation, extra, conditions)
