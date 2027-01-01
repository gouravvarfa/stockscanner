"""Bull Market page: backend/eod/bull_market.py (2027-01-01)."""
import json

import pandas as pd

from backend.eod import bull_market as bm


def _monthly(values, start="2000-01"):
    return pd.Series(values, index=pd.period_range(start, periods=len(values), freq="M"), dtype=float)


def test_three_checks():
    up = _monthly([100 + i * 2 for i in range(40)])  # a steady climb: new high, above the average, RSI 100
    c = bm.three_checks(up)
    assert c["checks"] == {"ath": True, "ma": True, "rsi": True} and c["score"] == 3
    down = _monthly([200 - i for i in range(40)])
    d = bm.three_checks(down)
    assert d["score"] == 0 and d["ath_gap"] < 0
    json.dumps(c)  # plain numbers only


def test_phase_pullback_stays_inside_and_end_is_dated_back():
    # flat, a long rise (RSI > 60), a shallow dip (RSI between 50 and 60), a second rise, then a fall (RSI < 50)
    flat = [100.0 + (i % 2) for i in range(20)]
    rise = [flat[-1] * 1.03 ** (i + 1) for i in range(15)]
    dip = [rise[-1] * 0.95 ** (i + 1) for i in range(3)]  # RSI ends the dip near 58
    rise2 = [dip[-1] * 1.03 ** (i + 1) for i in range(10)]
    fall = [rise2[-1] * 0.95 ** (i + 1) for i in range(12)]
    ser = _monthly(flat + rise + dip + rise2 + fall)
    rsi = bm.rsi_series(list(ser.to_numpy(float)))
    phases = bm.detect_phases(ser)
    assert len(phases) == 1
    p = phases[0]
    assert not p["running"] and p["return_pct"] > 15 and p["months"] >= 12
    i_start = list(ser.index.astype(str)).index(p["start"])
    i_end = list(ser.index.astype(str)).index(p["end"])
    assert rsi[i_start] > 60 and (rsi[i_start - 1] or 0) <= 60
    assert rsi[i_end] < 60 and rsi[i_end - 1] >= 60       # the month RSI last fell below 60
    assert min(r for r in rsi[i_end:] if r is not None) < 50
    assert p["pullbacks"] >= 1


def test_running_phase_is_kept_and_flagged():
    flat = [100.0 + (i % 2) for i in range(20)]
    rise = [flat[-1] * 1.02 ** (i + 1) for i in range(4)]
    phases = bm.detect_phases(_monthly(flat + rise))
    assert phases and phases[-1]["running"] and phases[-1]["big"] is False and phases[-1]["end"] is None
