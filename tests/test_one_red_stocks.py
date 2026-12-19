"""One Red on stocks (2026-12-19): setup, entry, cancel, trail ladder, intraday square-off, sizing, costs."""
from __future__ import annotations

import datetime as dt

from backend.strategies.one_red import stock_report as r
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


def test_stock_run_api_tests_every_timeframe(monkeypatch):
    import asyncio

    from backend.api import one_red as api
    from backend.providers.angelone_scrip_master import ScripMatch

    day = [["2026-03-02T%s:00+05:30" % t, o, h, l, c, 0] for t, o, h, l, c in [
        ("09:15", 100, 102, 99, 101), ("09:30", 101, 103, 100, 100.5), ("09:45", 100.5, 104, 100.4, 103.8),
        ("10:00", 104, 108, 103.9, 107.9), ("10:15", 107.9, 108.1, 107, 107.2)]]
    asked = []

    class Prov:
        async def resolve_equity(self, s):
            return ScripMatch(token="1", trading_symbol=f"{s}-EQ", exch_seg="NSE")

        async def get_session(self):
            return object()

    async def candles(session, exch, token, interval, a, b):
        asked.append(interval)
        return day if interval == "FIFTEEN_MINUTE" else []

    monkeypatch.setattr(api.provider_factory, "get_angelone_provider", lambda: Prov())
    monkeypatch.setattr(api.angelone_client, "get_candle_data", candles)
    monkeypatch.setattr(api, "CHUNK_DELAY_SECONDS", 0)
    api._stock_cache.clear()
    req = api.StockRunRequest(symbol="ABC", from_date=dt.date(2026, 3, 1), to_date=dt.date(2026, 3, 3))
    api._jobs["t1"] = {"id": "t1", "state": "running"}
    asyncio.run(api._run_stock("t1", req))
    assert api._jobs["t1"]["state"] == "done", api._jobs["t1"]
    assert set(asked) == {"FIVE_MINUTE", "FIFTEEN_MINUTE", "ONE_DAY"}
    table = asyncio.run(api.get_stock_result("t1"))
    assert [r["timeframe"] for r in table["runs"]] == ["5m", "15m", "30m", "1h", "1d", "1w"]
    assert "error" in table["runs"][0] and "candles" not in table["runs"][1]
    r = asyncio.run(api.get_stock_timeframe("t1", "15m"))
    assert r["summary"]["trades"] == 1 and r["trades"][0]["reason"] == "TRAIL"
    assert len(r["candles"]) == 5 and r["candles"][0][:5] == ["2026-03-02T09:15", 100, 102, 99, 101]
    assert asyncio.run(api.get_stock_timeframe("t1", "30m"))["bars"] == 3

    # an RSI rule that can never hold (no RSI on 5 candles) leaves no trade
    req.rsi_rules = [api.RsiRule(timeframe="1w", low=60, high=100)]
    api._jobs["t2"] = {"id": "t2", "state": "running"}
    asyncio.run(api._run_stock("t2", req))
    assert asyncio.run(api.get_stock_timeframe("t2", "15m"))["summary"]["trades"] == 0


def test_rsi_of_another_timeframe_is_live_at_each_close():
    # 40 weeks of daily candles rising, then the RSI of the same timeframe must equal rsi14 on its own closes
    days = [dt.datetime(2026, 1, 5, 9, 15) + dt.timedelta(days=i) for i in range(280)]
    daily = [(d, 100 + i * 0.5 + (i % 3), 101 + i * 0.5 + (i % 3), 99 + i * 0.5, 100.5 + i * 0.5 + (i % 4) - 1.5) for i, d in enumerate(days)]
    same = r.rsi_at(daily, "1d", daily, "1d")
    own = s.rsi14([b[4] for b in daily])
    assert all(a is None or abs(a - b) < 1e-9 for a, b in zip(same, own)) and same[20] is not None
    weekly = r.group_days(daily, "1w")
    w = r.rsi_at(daily, "1d", weekly, "1w")
    # on the last day of each week the live weekly RSI is that weekly candle's own RSI; before that it moves with price
    wr = s.rsi14([b[4] for b in weekly])
    ends = [i for i in range(len(daily)) if i == len(daily) - 1 or daily[i][0].isocalendar()[1] != daily[i + 1][0].isocalendar()[1]]
    assert len(ends) == len(weekly)
    for k in range(16, len(weekly)):
        assert abs(w[ends[k]] - wr[k]) < 1e-9
    assert w[ends[16] + 1] != w[ends[16] + 2]
    assert len(r.group_days(daily, "1M")) == 10


def test_30_minute_candles_are_anchored_at_0915():
    b15 = [(dt.datetime(2026, 3, 2, 9, 15) + dt.timedelta(minutes=15 * i), 1, 2, 0.5, 1.5) for i in range(25)]
    h = r.resample(b15, 30)
    assert [b[0].strftime("%H:%M") for b in h][:2] == ["09:15", "09:45"] and h[-1][0].strftime("%H:%M") == "15:15"


def test_stock_run_api_takes_nifty_and_banknifty(monkeypatch):
    import asyncio

    from backend.api import one_red as api

    tokens = []

    class Prov:
        async def resolve_equity(self, s):
            raise AssertionError("an index is not an equity")

        async def get_session(self):
            return object()

    async def candles(session, exch, token, interval, a, b):
        tokens.append(token)
        return []

    monkeypatch.setattr(api.provider_factory, "get_angelone_provider", lambda: Prov())
    monkeypatch.setattr(api.angelone_client, "get_candle_data", candles)
    monkeypatch.setattr(api, "CHUNK_DELAY_SECONDS", 0)
    api._stock_cache.clear()
    req = api.StockRunRequest(symbol="BANKNIFTY", from_date=dt.date(2026, 3, 1), to_date=dt.date(2026, 3, 3), timeframes=["15m"])
    api._jobs["i1"] = {"id": "i1", "state": "running"}
    asyncio.run(api._run_stock("i1", req))
    assert api._jobs["i1"]["state"] == "done" and set(tokens) == {"99926009"}


def test_index_rules_match_the_index_engine(monkeypatch):
    """Nifty / Bank Nifty with "index" rules give exactly the index engine's trades (owner, 19 Dec 2026)."""
    import asyncio
    import random

    from backend.api import one_red as api
    from backend.strategies.one_red import engine

    rnd = random.Random(7)
    rows, px = [], 50000.0
    for day in (2, 3, 4, 5, 6):
        t = dt.datetime(2026, 3, day, 9, 15)
        while t.time() <= dt.time(15, 29):
            o = px
            px += rnd.uniform(-40, 42)
            rows.append([t.strftime("%Y-%m-%dT%H:%M:00+05:30"), o, max(o, px) + rnd.uniform(0, 8), min(o, px) - rnd.uniform(0, 8), px, 0])
            t += dt.timedelta(minutes=1)

    class Prov:
        async def get_session(self):
            return object()

    async def candles(session, exch, token, interval, a, b):
        return [r for r in rows if a[:10] <= r[0][:10] <= b[:10]] if interval == "ONE_MINUTE" else []

    async def lot(symbol):
        return 30

    monkeypatch.setattr(api.provider_factory, "get_angelone_provider", lambda: Prov())
    monkeypatch.setattr(api.angelone_client, "get_candle_data", candles)
    monkeypatch.setattr(api, "CHUNK_DELAY_SECONDS", 0)
    monkeypatch.setattr(api, "_lot_size", lot)
    api._stock_cache.clear()
    req = api.StockRunRequest(symbol="BANKNIFTY", from_date=dt.date(2026, 3, 2), to_date=dt.date(2026, 3, 6), timeframes=["30m"], rules="index")
    api._jobs["ix"] = {"id": "ix", "state": "running"}
    asyncio.run(api._run_stock("ix", req))
    assert api._jobs["ix"]["state"] == "done", api._jobs["ix"]
    got = asyncio.run(api.get_stock_timeframe("ix", "30m"))
    mins = api.to_bars(rows, dt.date(2026, 3, 2), dt.date(2026, 3, 6))
    want, _ = engine.run("30m", mins, engine.Params(lot_size=30, slippage=2.0))
    assert want and got["summary"]["trades"] == len(want)
    assert got["summary"]["net"] == round(sum(t.net for t in want))
    assert got["rules"] == "index" and got["lot_size"] == 30
    assert all(t["entry_time"][14:16] in ("15", "45") for t in got["trades"])  # sits on a 30-minute candle


def test_two_greens_option_needs_two_greens_before_the_red():
    one = bars([(100, 101, 99.5, 100.8), (100.8, 101, 100, 100.2), (100.2, 103, 100.1, 102.9)])  # 1 green, red, break
    assert len(s.run_stock("X", one, s.Params())) == 1
    assert s.run_stock("X", one, s.Params(min_greens=2)) == []
    two = bars([(99, 100, 98.8, 99.9), (100, 101, 99.5, 100.8), (100.8, 101, 100, 100.2), (100.2, 103, 100.1, 102.9)])
    assert len(s.run_stock("X", two, s.Params(min_greens=2))) == 1


def test_three_greens_option():
    two = bars([(99, 100, 98.8, 99.9), (100, 101, 99.5, 100.8), (100.8, 101, 100, 100.2), (100.2, 103, 100.1, 102.9)])
    assert s.run_stock("X", two, s.Params(min_greens=3)) == []
    three = bars([(98, 99, 97.8, 98.9), (99, 100, 98.8, 99.9), (100, 101, 99.5, 100.8), (100.8, 101, 100, 100.2), (100.2, 103, 100.1, 102.9)])
    assert len(s.run_stock("X", three, s.Params(min_greens=3))) == 1
