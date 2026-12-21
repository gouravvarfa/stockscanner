"""Minor GFS intraday engine (backend/live/minor_gfs.py): NSE hourly bars from 15-minute candles, bars closed from the
live price only when nothing was missed, and states that match the RSI over the full series."""
import numpy as np
import pandas as pd
import pytest

from backend.indicators.rsi import rsi
from backend.live import minor_gfs as mg


def _candles(days=("2026-12-16", "2026-12-17", "2026-12-18"), seed=5):
    idx = []
    for d in days:
        start = pd.Timestamp(f"{d} 09:15")
        idx += [start + mg.M15 * i for i in range(25)]  # 9:15 ... 15:15
    rng = np.random.default_rng(seed)
    close = 100 + np.cumsum(rng.normal(0, 0.4, len(idx)))
    return pd.DataFrame({"open": close, "high": close, "low": close, "close": close, "volume": 1.0}, index=pd.DatetimeIndex(idx))


def _rsi_of(state):
    return 100.0 if state["al"] == 0 else 100 - 100 / (1 + state["ag"] / state["al"])


def test_hour_buckets_are_nse_bars():
    assert mg.bucket_hour(pd.Timestamp("2026-12-21 09:15")) == pd.Timestamp("2026-12-21 09:15")
    assert mg.bucket_hour(pd.Timestamp("2026-12-21 10:14")) == pd.Timestamp("2026-12-21 09:15")
    assert mg.bucket_hour(pd.Timestamp("2026-12-21 10:15")) == pd.Timestamp("2026-12-21 10:15")
    assert mg.bucket_hour(pd.Timestamp("2026-12-21 15:20")) == pd.Timestamp("2026-12-21 15:15")


def test_states_match_rsi_of_15m_and_hourly_series():
    df = _candles()
    st = mg.from_candles(df, pd.Timestamp("2026-12-21 09:00"))
    assert _rsi_of(st["m15"]) == pytest.approx(float(rsi(df["close"]).iloc[-1]), abs=1e-9)
    hourly = df["close"].groupby(df.index.map(mg.bucket_hour)).last()
    assert len(hourly) == 21  # 7 NSE hourly bars a day
    assert _rsi_of(st["h1"]) == pytest.approx(float(rsi(hourly).iloc[-1]), abs=1e-9)
    assert st["last15"] == pd.Timestamp("2026-12-18 15:15") and st["lasth"] == pd.Timestamp("2026-12-18 15:15")


def test_live_prices_close_the_next_bars_like_appended_candles():
    df = _candles()
    eng = mg.MinorEngine()
    eng.states["BEL"] = mg.from_candles(df, pd.Timestamp("2026-12-21 09:15"))
    t = pd.Timestamp("2026-12-21 09:15:30")
    prices = []
    while t < pd.Timestamp("2026-12-21 10:16"):
        p = 100 + (t.minute % 7) * 0.3
        eng.on_quotes({"BEL": (p, None)}, t)
        prices.append((t, p))
        t += pd.Timedelta(seconds=10)
    st = eng.states["BEL"]
    # 9:15 ... 10:00 closed (4 bars) and the 9:15 hour closed at 10:15
    assert st["last15"] == pd.Timestamp("2026-12-21 10:00") and st["lasth"] == pd.Timestamp("2026-12-21 09:15")
    closes15 = [max((x for x in prices if mg.bucket15(x[0]) == b), key=lambda x: x[0])[1]
                for b in pd.date_range("2026-12-21 09:15", periods=4, freq="15min")]
    want = rsi(pd.concat([df["close"], pd.Series(closes15)], ignore_index=True)).iloc[-1]
    assert _rsi_of(st["m15"]) == pytest.approx(float(want), abs=1e-9)
    hourly = list(df["close"].groupby(df.index.map(mg.bucket_hour)).last()) + [closes15[-1]]
    assert _rsi_of(st["h1"]) == pytest.approx(float(rsi(pd.Series(hourly)).iloc[-1]), abs=1e-9)
    assert set(eng.payload()["BEL"]) == {"m", "h"}


def test_a_missed_bar_makes_the_stock_fetch_again():
    df = _candles()
    eng = mg.MinorEngine()
    eng.states["BEL"] = mg.from_candles(df, pd.Timestamp("2026-12-21 09:15"))
    eng.on_quotes({"BEL": (100.0, None)}, pd.Timestamp("2026-12-21 09:16"))
    eng.on_quotes({"BEL": (101.0, None)}, pd.Timestamp("2026-12-21 09:50"))  # nobody watched 9:17-9:49
    assert "BEL" not in eng.states and "BEL" in eng._stale


def test_history_with_a_gap_is_not_used():
    df = _candles()
    eng = mg.MinorEngine()
    eng.states["BEL"] = mg.from_candles(df, pd.Timestamp("2026-12-21 11:00"))
    eng.on_quotes({"BEL": (100.0, None)}, pd.Timestamp("2026-12-21 11:00"))  # 9:15 ... 10:45 are not in it
    assert "BEL" not in eng.states
