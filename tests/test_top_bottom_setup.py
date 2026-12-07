from types import SimpleNamespace

import pandas as pd

from backend.strategies.top_bottom.setup import evaluate_top_bottom


def _result(symbol="TEST"):
    tf = SimpleNamespace(rsi=55.0)
    return SimpleNamespace(symbol=symbol, data_as_of=None, daily=tf, weekly=tf, monthly=tf)


def _ohlcv(closes):
    idx = pd.bdate_range("2026-01-01", periods=len(closes))
    return pd.DataFrame({"open": closes, "high": closes, "low": closes, "close": closes, "volume": 1}, index=idx)


# Rise to a Top at 110, fall through the Bottom at 100 (system goes SELL), a lower Top at 98, then drift back up.
BASE = [100, 102, 104, 106, 108, 110, 107, 104, 101, 100, 102, 101, 99, 96, 94, 92, 95, 98, 96, 94, 93]


def test_near_buy_point_when_close_is_just_below_the_latest_top():
    sig = evaluate_top_bottom(_result(), _ohlcv(BASE + [97.3]))
    assert sig.qualifies
    assert sig.extra["tb_state"] == "NEAR_BUY"
    assert sig.extra["system_point"] == 98
    assert -1 <= sig.extra["distance_pct"] <= 0
    assert sig.extra["tb_side"] == "BUY"


def test_buy_triggered_on_the_bar_that_closes_above_the_point():
    sig = evaluate_top_bottom(_result(), _ohlcv(BASE + [97.3, 99]))
    assert sig.qualifies
    assert sig.extra["tb_state"] == "BUY_TRIGGERED"
    assert sig.extra["system_point"] == 98
    assert sig.extra["stop_loss"] is not None


def test_far_from_the_point_does_not_qualify():
    sig = evaluate_top_bottom(_result(), _ohlcv(BASE + [90]))
    assert not sig.qualifies


# A steady rise: the system is in a BUY whose trailing stop (the latest confirmed Bottom) is 113.
UP = [100, 102, 101, 99, 98, 100, 103, 101, 104, 106, 105, 108, 110, 109, 112, 114, 113, 115, 117, 116]


def test_near_sell_point_when_close_is_just_above_the_latest_bottom():
    sig = evaluate_top_bottom(_result(), _ohlcv(UP + [114]))
    assert sig.qualifies, sig.explanation
    assert sig.extra["tb_state"] == "NEAR_SELL"
    assert sig.extra["tb_side"] == "SELL"
    assert sig.extra["system_point"] == 113
    assert 0 <= sig.extra["distance_pct"] <= 1


def test_sell_triggered_on_the_bar_that_closes_below_the_bottom():
    sig = evaluate_top_bottom(_result(), _ohlcv(UP + [112]))
    assert sig.qualifies, sig.explanation
    assert sig.extra["tb_state"] == "SELL_TRIGGERED"
    assert sig.extra["system_point"] == 113
    assert sig.extra["stop_loss"] is not None
