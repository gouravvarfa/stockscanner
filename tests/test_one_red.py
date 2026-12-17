"""One Red backtest engine (owner's rules, 17 Dec 2026)."""
import datetime as dt

from backend.strategies.one_red import engine
from backend.strategies.one_red.engine import Params

D = dt.date(2026, 12, 11)
P = Params(lot_size=30, slippage=0.0, margin_pct=0.0)


def minute(h, m, o, hi, lo, c):
    return (dt.datetime.combine(D, dt.time(h, m)), o, hi, lo, c)


def candles(spec, start=(9, 15)):
    """spec: list of (o, h, l, c) 1-minute candles from 09:15 on (tf=1 keeps them as candles)."""
    out, t = [], dt.datetime.combine(D, dt.time(*start))
    for o, h, l, c in spec:
        out.append((t, o, h, l, c))
        t += dt.timedelta(minutes=1)
    return out


G1, G2 = (100, 106, 99, 105), (105, 111, 104, 110)
RED = (110, 112, 100, 104)  # high 112, low 100


def test_setup_entry_and_target():
    bars = candles([G1, G2, RED, (104, 113, 103, 112), (112, 137, 111, 136)])
    trades, _ = engine.run_intraday(bars, 1, P)
    assert len(trades) == 1
    t = trades[0]
    assert (t.entry, t.stop, t.target) == (112, 100, 136)
    assert t.reason == engine.TARGET and t.points == 24


def test_needs_two_greens():
    bars = candles([G1, RED, (104, 113, 103, 112)])
    assert engine.run_intraday(bars, 1, P)[0] == []
    assert len(engine.run_intraday(bars, 1, Params(lot_size=30, slippage=0, margin_pct=0, min_greens=1))[0]) == 1


def test_second_red_cancels_but_dip_below_low_does_not():
    # a green candle dipping below the red low keeps the setup alive
    dip = candles([G1, G2, RED, (104, 106, 95, 105), (105, 113, 104, 112)])
    assert len(engine.run_intraday(dip, 1, P)[0]) == 1
    # another red closing before the break cancels it
    cancel = candles([G1, G2, RED, (104, 106, 101, 102), (102, 113, 101, 112)])
    assert engine.run_intraday(cancel, 1, P)[0] == []


def test_doji_is_neither():
    bars = candles([G1, (105, 106, 104, 105), G2, RED, (104, 113, 103, 112)])
    assert len(engine.run_intraday(bars, 1, P)[0]) == 1


def test_gap_open_above_high_enters_at_open_and_stop_wins_ties():
    bars = candles([G1, G2, RED, (115, 116, 114, 115), (115, 200, 90, 120)])
    t = engine.run_intraday(bars, 1, P)[0][0]
    assert t.entry == 115 and t.reason == engine.STOP and t.exit == 100


def test_no_entry_after_1500_and_exit_at_1515():
    late = candles([G1, G2, RED, (104, 106, 103, 105), (105, 113, 104, 112)], start=(14, 58))
    assert engine.run_intraday(late, 1, P)[0] == []
    bars = candles([G1, G2, RED, (104, 113, 103, 112)], start=(14, 55))
    bars += [(dt.datetime.combine(D, dt.time(15, 15)), 112, 113, 111, 112)]
    t = engine.run_intraday(bars, 1, P)[0][0]
    assert t.reason == engine.TIME_EXIT and t.exit_time.time() == dt.time(15, 15)


def test_three_minute_candles_from_minutes():
    m = [minute(9, 15 + i, *x) for i, x in enumerate([(100, 101, 99, 100.5), (100.5, 102, 100, 101), (101, 103, 100.5, 102)])]
    (bar, inside), = engine.buckets(m, 3)
    assert bar[1:] == (100, 103, 99, 102) and len(inside) == 3


def test_sizing_risk_and_margin_cap():
    p = Params(lot_size=30, capital=1e7, risk_pct=1.0, margin_pct=12.0)
    assert engine.size(50_000, 49_900, p) == 33                 # 1 lakh / (100 x 30)
    assert engine.size(50_000, 49_995, p) == 55                 # risk says 666, margin caps at 1cr / (12% x 50000 x 30)
    assert engine.size(100, 101, p) == 0


def test_daily_and_weekly():
    days = [dt.datetime(2026, 12, d, 9, 15) for d in (1, 2, 3, 4, 7, 8, 9)]
    spec = [G1, G2, RED, (104, 113, 103, 112), (112, 140, 111, 139), G1, G2]
    bars = [(t, *x) for t, x in zip(days, spec)]
    trades, _ = engine.run("1d", bars, P)
    assert len(trades) == 1 and trades[0].reason == engine.TARGET and trades[0].exit_time.day == 7
    assert len(engine.weekly(bars)) == 2
    s = engine.summarize(trades)
    assert s["trades"] == 1 and s["win_rate"] == 100.0
