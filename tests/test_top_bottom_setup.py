from types import SimpleNamespace

import pandas as pd

from backend.strategies.top_bottom.setup import evaluate_top_bottom


def _result(weekly=65.0, symbol="TEST"):
    return SimpleNamespace(symbol=symbol, data_as_of=None, daily=SimpleNamespace(rsi=55.0),
                           weekly=SimpleNamespace(rsi=weekly), monthly=SimpleNamespace(rsi=62.0))


def _ohlcv(closes):
    idx = pd.bdate_range("2026-01-01", periods=len(closes))
    return pd.DataFrame({"open": closes, "high": closes, "low": closes, "close": closes, "volume": 1}, index=idx)


# Rise to a Top at 110, fall through the Bottom at 100 (system goes SELL), a lower Top at 98, a Bottom at 94, drift back.
BASE = [100, 102, 104, 106, 108, 110, 107, 104, 101, 100, 102, 101, 99, 96, 94, 92, 95, 98, 96, 94, 93]
# A steady rise: the system is in a BUY.
UP = [100, 102, 101, 99, 98, 100, 103, 101, 104, 106, 105, 108, 110, 109, 112, 114, 113, 115, 117, 116]


def test_fresh_setup_just_below_the_latest_top():
    sig = evaluate_top_bottom(_result(), _ohlcv(BASE + [96]))
    assert sig.qualifies, sig.explanation
    assert sig.extra["tb_state"] == "NEAR_BUY"
    assert sig.extra["system_point"] == 98
    assert 0 < sig.extra["distance_pct"] <= 3
    assert sig.extra["stop_loss"] is not None and sig.extra["stop_loss"] < 98
    assert sig.extra["risk_pct"] > 0


def test_more_than_3_percent_below_does_not_qualify():
    assert not evaluate_top_bottom(_result(), _ohlcv(BASE + [90])).qualifies


def test_weekly_rsi_must_be_above_60():
    assert not evaluate_top_bottom(_result(weekly=58.0), _ohlcv(BASE + [96])).qualifies


def test_a_point_already_crossed_is_not_fresh():
    sig = evaluate_top_bottom(_result(), _ohlcv(BASE + [97.3, 99]))
    assert not sig.qualifies
    assert sig.extra["tb_state"] == "IN_BUY"


def test_a_running_buy_is_not_a_setup():
    sig = evaluate_top_bottom(_result(), _ohlcv(UP + [114]))
    assert not sig.qualifies
    assert sig.extra["tb_state"] == "IN_BUY"
