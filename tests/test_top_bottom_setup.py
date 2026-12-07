import datetime as dt
from types import SimpleNamespace

import pandas as pd

from backend.strategies.top_bottom.setup import IST, evaluate_top_bottom, top_bottom_state


def _result(weekly=65.0, symbol="TEST"):
    return SimpleNamespace(symbol=symbol, data_as_of=None, daily=SimpleNamespace(rsi=55.0),
                           weekly=SimpleNamespace(rsi=weekly), monthly=SimpleNamespace(rsi=62.0))


def _ohlcv(closes, start="2026-01-01"):
    idx = pd.bdate_range(start, periods=len(closes))
    return pd.DataFrame({"open": closes, "high": closes, "low": closes, "close": closes, "volume": 1}, index=idx)


# Rise to a Top at 110, fall through the Bottom at 100 (system goes SELL), a lower Top at 98, a Bottom at 93, drift back.
BASE = [100, 102, 104, 106, 108, 110, 107, 104, 101, 100, 102, 101, 99, 96, 94, 92, 95, 98, 96, 94, 93]
# A steady rise: the system is in a BUY, its trailing stop (the SELL point) at 113.
UP = [100, 102, 101, 99, 98, 100, 103, 101, 104, 106, 105, 108, 110, 109, 112, 114, 113, 115, 117, 116]


def test_the_owners_worked_example():
    # closes 100, 104, 101, 98, 97, 99, 101: BUY SP 104 (the Top), price 2.9% below it; no signal yet (FLAT)
    closes = [100, 104, 101, 98, 97, 99, 101]
    dates = [d.to_pydatetime() for d in pd.bdate_range("2026-01-01", periods=len(closes))]
    from backend.strategies.top_bottom.swing_detection import detect_confirmed_swings
    swings = detect_confirmed_swings(dates, closes, 1, 1)
    assert [(s.kind, s.price) for s in swings] == [("TOP", 104), ("BOTTOM", 97)]
    st = top_bottom_state(dates, closes)
    assert st is not None and st["state"] == "FLAT"
    assert st["setups"]["BUY"] == 104
    sig = evaluate_top_bottom(_result(), _ohlcv(closes), side="BUY")
    assert sig.extra["system_point"] == 104 and sig.extra["distance_pct"] == 2.88
    assert "stop_loss" not in sig.extra  # signals only


def test_fresh_buy_setup_just_below_the_point():
    sig = evaluate_top_bottom(_result(), _ohlcv(BASE + [96]), side="BUY", sector="Pharma")
    assert sig.qualifies, sig.explanation
    e = sig.extra
    assert e["tb_state"] == "NEAR_BUY" and e["tb_side"] == "BUY" and e["sector"] == "Pharma"
    assert e["system_point"] == 98
    assert 0 < e["distance_pct"] <= 3 and e["days_in_state"] >= 5


def test_far_from_the_point_does_not_qualify():
    assert not evaluate_top_bottom(_result(), _ohlcv(BASE + [90])).qualifies


def test_buy_needs_weekly_rsi_above_60():
    assert not evaluate_top_bottom(_result(weekly=58.0), _ohlcv(BASE + [96])).qualifies


def test_a_point_crossed_on_a_daily_close_is_triggered_not_a_setup():
    sig = evaluate_top_bottom(_result(), _ohlcv(BASE + [97.3, 99]), side="BUY")
    assert sig.qualifies, sig.explanation
    e = sig.extra
    assert e["tb_state"] == "TRIGGERED_BUY" and e["sessions_since"] == 0
    assert e["system_point"] == 98 and e["trigger_close"] == 99 and e["move_pct"] > 0


def test_an_old_trigger_is_in_no_list():
    closes = BASE + [97.3, 99] + [100 + i for i in range(12)]  # BUY 13 sessions ago, still rising
    sig = evaluate_top_bottom(_result(), _ohlcv(closes))
    assert sig.extra["tb_state"] == "IN_BUY" and not sig.qualifies


def test_pnb_like_back_in_sell_after_a_big_buy_is_a_buy_setup():
    # PNB 2026: BUY from early Nov, a big rise, the trailing stop hit on 25 Nov (SELL), a lower Top 150.14 on 1 Dec;
    # 4 Dec close 149.10 is 0.69% below it - a BUY setup, not an old trigger
    closes = [123.06, 126.1, 126.55, 132.17, 138.48, 141.79, 142.81, 144.59, 150.0, 149.57, 154.85, 155.33, 149.75,
              148.61, 147.5, 146.5, 149.5, 150.14, 149.83, 145.7, 149.1]
    sig = evaluate_top_bottom(_result(weekly=71.0), _ohlcv([125, 121, 120.97, 122.42] + closes), side="BUY")
    assert sig.qualifies, sig.explanation
    assert sig.extra["tb_state"] == "NEAR_BUY" and sig.extra["system_point"] == 150.14
    assert sig.extra["distance_pct"] == 0.69 and sig.extra["days_in_state"] == 7


def test_sell_setup_just_above_the_point():
    sig = evaluate_top_bottom(_result(weekly=35.0), _ohlcv(UP + [114]), side="SELL", sector="Metal")
    assert sig.qualifies, sig.explanation
    e = sig.extra
    assert e["tb_state"] == "NEAR_SELL" and e["system_point"] == 113
    assert 0 < e["distance_pct"] <= 3


def test_sell_needs_weekly_rsi_below_40():
    assert not evaluate_top_bottom(_result(weekly=45.0), _ohlcv(UP + [114])).qualifies


def test_the_sector_side_decides():
    # a strong-sector stock is scanned for BUY setups only
    assert not evaluate_top_bottom(_result(weekly=35.0), _ohlcv(UP + [114]), side="BUY").qualifies
    assert not evaluate_top_bottom(_result(), _ohlcv(BASE + [96]), side="SELL").qualifies


def test_not_fresh_after_a_whipsaw():
    # the system flipped to BUY only 2 sessions ago: not fresh, even near the SELL point
    sig = evaluate_top_bottom(_result(weekly=35.0), _ohlcv(BASE + [97.3, 99, 97]))
    assert sig.extra["days_in_state"] < 5
    assert not sig.qualifies


def test_todays_unfinished_candle_is_crossing_now_not_a_signal():
    df = _ohlcv(BASE + [96, 99])  # the last bar is "today", live price 99 above the BUY point 98
    today = pd.Timestamp(df.index[-1]).date()
    noon = dt.datetime.combine(today, dt.time(12, 0), tzinfo=IST)
    sig = evaluate_top_bottom(_result(), df, now=noon)
    assert sig.qualifies, sig.explanation
    assert sig.extra["tb_state"] == "CROSSING_BUY" and sig.extra["crossing"]
    assert sig.extra["live_price"] == 99 and sig.extra["last_close"] == 96 and sig.extra["distance_pct"] < 0
    # after the close the same bar is final: the BUY is confirmed, so it moves to Triggered
    evening = dt.datetime.combine(today, dt.time(16, 0), tzinfo=IST)
    assert evaluate_top_bottom(_result(), df, now=evening).extra["tb_state"] == "TRIGGERED_BUY"


def test_top_bottom_runs_only_on_stocks_given_a_context():
    # the scan gives a Top Bottom context to F&O stocks only; a stock without one gets no Top Bottom signal
    from backend.services import scan_service
    from backend.services.config_store import get_current_multi_strategy_config
    res = SimpleNamespace(**vars(_result()), current_price=96.0)
    df = _ohlcv(BASE + [96])
    cfg = get_current_multi_strategy_config()
    only = scan_service._evaluate_all_strategies(res, df, cfg, False, {"side": "BUY", "sector": "Bank"}, True)
    assert [n for n, _ in only] == ["Top Bottom"] and only[0][1].extra["sector"] == "Bank"
    assert scan_service._evaluate_all_strategies(res, df, cfg, False, None, True) == []
