"""MCX commodities on the chart API (2026-12-24): one continuous front-month series."""
import asyncio
import datetime as dt

import pandas as pd

from backend.providers import angelone_scrip_master as scrip_master
from backend.services import chart_service


def _bars(start, n, px):
    idx = pd.date_range(start, periods=n, freq="D")
    return pd.DataFrame({"open": px, "high": px + 1, "low": px - 1, "close": px, "volume": 10.0}, index=idx)


class FakeAngel:
    def __init__(self):
        self.calls = []

    async def get_intraday_ohlc(self, exch, token, interval, days, include_partial=False):
        self.calls.append((exch, token, interval))
        return {"near": _bars("2026-01-01", 10, 100.0), "far": _bars("2026-01-01", 20, 200.0)}[token]


def test_front_month_wins_until_it_expires(monkeypatch):
    async def contracts(name):
        assert name == "GOLD"
        return [("near", dt.datetime(2026, 1, 5)), ("far", dt.datetime(2026, 3, 5))]

    monkeypatch.setattr(scrip_master, "mcx_commodity_contracts", contracts)
    fake = FakeAngel()
    df = asyncio.run(chart_service.get_candles(fake, "MCX:GOLD", "1D"))
    assert all(c[0] == "MCX" for c in fake.calls)
    assert list(df.loc[:"2026-01-05", "close"]) == [100.0] * 5  # the near contract up to its expiry
    assert list(df.loc["2026-01-06":, "close"]) == [200.0] * 15  # then the next one
    wk = asyncio.run(chart_service.get_candles(fake, "MCX:GOLD", "1W"))
    assert len(wk) >= 3 and wk["high"].max() == 201.0
