"""The 10-star way of the stock One Red backtest (2026-12-24): entry on a close above the red high, exit after a close
below the 10-candle EMA; and the fresh-trend grade of the scanner."""
import datetime as dt

from backend.eod import one_red_scan as scan
from backend.strategies.one_red import stocks


def _bars(rows):
    d0 = dt.datetime(2026, 1, 1)
    return [(d0 + dt.timedelta(days=i), *r) for i, r in enumerate(rows)]


def test_entry_on_close_and_ema_exit():
    flat = [(100, 101, 99, 100)] * 15
    rows = flat + [(100, 103, 99.5, 102.5), (102.5, 106, 102, 105.5),  # two greens
                   (105.5, 106, 103, 104),  # red: high 106, low 103
                   (104, 107, 103.5, 105.8),  # trades above 106 but closes below: no entry on a close
                   (105.8, 109, 105.5, 108.5),  # closes above 106: entry at 108.5
                   (108.5, 112, 108, 111.5), (111.5, 112, 104.5, 105)]  # close below the EMA -> exit next open
    rows += [(104.8, 105, 104, 104.5)]
    p = stocks.Params(intraday=False, entry_close=True, exit_ema10=True)
    t, = stocks.run_stock("X", _bars(rows), p)
    assert t.entry == 108.5 and t.entry_time.day == 20
    assert t.reason == stocks.EMA_EXIT and t.exit == 104.8
    # the old way enters on the touch at 106.05
    old, = stocks.run_stock("X", _bars(rows), stocks.Params(intraday=False))
    assert old.entry == 106.05


def test_fresh_trend_grade():
    row = {"grade": "trend"}
    scan.fresh(row, 18.0, 1.6, 100.0)
    assert row["grade"] == "10" and row["adx"] == 18.0
    row = {"grade": "ath"}
    scan.fresh(row, 26.0, 2.0, 100.0)
    assert row["grade"] == "ath"


def test_adx_range():
    h = [100 + i for i in range(60)]
    l = [98 + i for i in range(60)]
    c = [99 + i for i in range(60)]
    a = scan.adx14(h, l, c)
    assert a[-1] is not None and 90 < a[-1] <= 100  # a steady climb is a strong trend
