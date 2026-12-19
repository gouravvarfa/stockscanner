"""One Red on stocks (2026-12-19): setup, entry, cancel, trail ladder, intraday square-off, sizing, costs."""
from __future__ import annotations

import datetime as dt

from backend.strategies.one_red import stocks as s

D = dt.datetime(2026, 3, 2, 9, 15)


def bars(rows, step=15, start=D):
    return [(start + dt.timedelta(minutes=step * i), *r) for i, r in enumerate(rows)]


def test_green_then_red_then_break_of_red_high_enters_and_stops_at_red_low():
    b = bars([(100, 102, 99, 101), (101, 103, 100, 100.5), (100.5, 104, 100.4, 103), (103, 103.5, 99, 99.5)])
    [t] = s.run_stock("X", b, s.Params())
    assert (t.entry, t.stop0) == (103.05, 100)
    assert t.reason == s.STOP and t.exit == 100


def test_gap_above_red_high_fills_at_the_open():
    b = bars([(100, 102, 99, 101), (101, 103, 100, 100.5), (104, 105, 103.5, 104.5), (104.5, 104.6, 99, 99.2)])
    [t] = s.run_stock("X", b, s.Params())
    assert t.entry == 104


def test_second_red_before_entry_cancels():
    b = bars([(100, 102, 99, 101), (101, 103, 100, 100.5), (100.5, 101, 99.5, 100), (100, 103.5, 99.8, 101)])
    assert s.run_stock("X", b, s.Params()) == []


def test_trail_ladder_moves_the_stop_and_exits_on_it():
    # entry 103.05, stop 100 -> R 3.05; high 108 passes 1.5R (107.625): stop -> 107.625; next candle falls to it
    b = bars([(100, 102, 99, 101), (101, 103, 100, 100.5), (102, 104, 101.5, 103.8), (104, 108, 103.9, 107.9),
              (107.9, 108.1, 107, 107.2)])
    [t] = s.run_stock("X", b, s.Params())
    assert t.reason == s.TRAIL and t.levels == 1
    assert round(t.exit, 3) == 107.625 and round(t.r, 2) == 1.5


def test_intraday_squares_off_at_1515():
    rows = [(100, 102, 99, 101), (101, 103, 100, 100.5), (100.5, 104, 100.4, 103.5)] + [(103.5, 104, 103, 103.6)] * 21
    b = bars(rows)  # 24 candles: 09:15 .. 15:00, then the 15:15 candle below
    b.append((dt.datetime(2026, 3, 2, 15, 15), 103.7, 104, 103, 103.5))
    [t] = s.run_stock("X", b, s.Params())
    assert t.reason == s.TIME_EXIT and t.exit == 103.7


def test_daily_keeps_the_trade_open_to_the_end():
    b = bars([(100, 102, 99, 101), (101, 103, 100, 100.5), (100.5, 104, 100.4, 103.5), (103.5, 104, 103, 103.6)], step=1440)
    [t] = s.run_stock("X", b, s.Params(intraday=False))
    assert t.reason == s.DATA_END


def test_size_is_one_percent_risk_capped_by_free_capital():
    t = s.Trade("X", D, 103, 100, D, 103.05, 100.0, exit_time=D + dt.timedelta(hours=1), exit=106.1)
    [taken], _ = s.portfolio([t], s.Params(slippage_pct=0))
    assert taken.qty == 32786  # floor(1,00,000 / 3.05)
    big = s.Trade("Y", D, 1000, 999, D, 1000.05, 999.0, exit_time=D + dt.timedelta(hours=1), exit=1001)
    [taken], _ = s.portfolio([big], s.Params(slippage_pct=0))
    assert taken.qty == 9999  # 1 crore / 1000.05, not 1,00,000 / 1.05


def test_charges_intraday_vs_delivery():
    i = s.charges(1e6, 1e6, True)
    d = s.charges(1e6, 1e6, False)
    assert i["brokerage"] == 40 and round(i["stt"]) == 250
    assert d["brokerage"] == 0 and round(d["stt"]) == 2000 and d["dp"] > 0


def test_rsi_filter_blocks_setups_outside_the_band():
    b = bars([(100, 102, 99, 101), (101, 103, 100, 100.5), (100.5, 104, 100.4, 103)])
    assert s.run_stock("X", b, s.Params(rsi_band=(58, 65))) == []  # too few candles for RSI -> no setup


def test_hourly_candles_are_anchored_at_0915():
    from backend.strategies.one_red import stock_report as r
    b15 = bars([(100 + i, 101 + i, 99 + i, 100.5 + i) for i in range(25)])  # 09:15 .. 15:15
    h = r.hourly(b15)
    assert [x[0].strftime("%H:%M") for x in h] == ["09:15", "10:15", "11:15", "12:15", "13:15", "14:15", "15:15"]
    assert h[0][1:] == (100, 104, 99, 103.5)


def test_overnight_split_is_scaled_back():
    from backend.strategies.one_red import stock_report as r
    b = [(dt.datetime(2026, 3, 2, 15, 15), 1000, 1002, 998, 1000), (dt.datetime(2026, 3, 3, 9, 15), 500, 502, 499, 501)]
    a = r.adjust_splits(b)
    assert a[0][4] == 500 and a[1] == b[1]


def test_every_filter_combination_is_tested():
    from backend.strategies.one_red import stock_report as r
    assert len(r.variants("15m")) == 32 and len(r.variants("1d")) == 16
    keys = [k for k, _, _ in r.variants("1h")]
    assert keys[0] == "none" and "rsi+sma+minstop+max3+zones" in keys


def test_stock_run_api_downloads_tests_and_returns_trades(monkeypatch):
    import asyncio

    from backend.api import one_red as api
    from backend.providers.angelone_scrip_master import ScripMatch

    day = [["2026-03-02T%s:00+05:30" % t, o, h, l, c, 0] for t, o, h, l, c in [
        ("09:15", 100, 102, 99, 101), ("09:30", 101, 103, 100, 100.5), ("09:45", 100.5, 104, 100.4, 103.8),
        ("10:00", 104, 108, 103.9, 107.9), ("10:15", 107.9, 108.1, 107, 107.2)]]

    class Prov:
        async def resolve_equity(self, s):
            return ScripMatch(token="1", trading_symbol=f"{s}-EQ", exch_seg="NSE")

        async def get_session(self):
            return object()

    async def candles(session, exch, token, interval, a, b):
        return day

    monkeypatch.setattr(api.provider_factory, "get_angelone_provider", lambda: Prov())
    monkeypatch.setattr(api.angelone_client, "get_candle_data", candles)
    api._stock_cache.clear()
    req = api.StockRunRequest(symbol="ABC", timeframe="15m", from_date=dt.date(2026, 3, 1), to_date=dt.date(2026, 3, 3))
    api._jobs["t1"] = {"id": "t1", "state": "running"}
    asyncio.run(api._run_stock("t1", req))
    assert api._jobs["t1"]["state"] == "done", api._jobs["t1"]
    r = api._stock_results["t1"]
    assert r["summary"]["trades"] == 1 and r["trades"][0]["reason"] == "TRAIL"
    assert len(r["candles"]) == 5 and r["candles"][0][:5] == ["2026-03-02T09:15", 100, 102, 99, 101]
