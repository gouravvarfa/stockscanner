"""Futures Charts (2026-12-28): stock / index futures as one front-month series, on the chart API and the live feed."""
import asyncio
import datetime as dt

import pandas as pd

from backend.live.market_data_service import MarketDataService
from backend.providers import angelone_scrip_master as scrip_master
from backend.providers.angelone_scrip_master import FutureContract
from backend.services import chart_service
from tests.test_live_market_data_service import FakeAngelOneProvider, FakeTransport


def _fc(name, expiry, token, commodity=False):
    return FutureContract(underlying=name, trading_symbol=f"{name}{expiry}FUT", token=token, exch_seg="NFO",
                          expiry=expiry, is_index=False, lot_size=500, commodity=commodity)


def _search(rows):
    async def search(query, limit=25):
        return [r for r in rows if r.underlying.startswith(query.upper())][:limit]
    return search


def test_contracts_of_exactly_one_stock_and_its_front_month(monkeypatch):
    rows = [_fc("RELIANCE", "2027-02-25", "c"), _fc("RELIANCE", "2026-12-29", "a"), _fc("RELIANCE", "2027-01-27", "b"),
            _fc("RELIANCEPP", "2026-12-29", "x")]
    monkeypatch.setattr(scrip_master, "search_futures", _search(rows))
    got = asyncio.run(scrip_master.future_contracts("reliance"))
    assert [c.token for c in got] == ["a", "b", "c"]  # nearest first, RELIANCEPP left out
    assert asyncio.run(scrip_master.front_future("RELIANCE", dt.date(2026, 12, 29))).token == "a"  # live on its expiry day
    assert asyncio.run(scrip_master.front_future("RELIANCE", dt.date(2026, 12, 30))).token == "b"  # then the next month


class FakeAngel:
    def __init__(self):
        self.calls = []

    async def get_intraday_ohlc(self, exch, token, interval, days, include_partial=False):
        self.calls.append((exch, token, interval))
        idx = pd.date_range("2026-12-01 09:15", periods=8, freq="15min")
        px = {"near": 1200.0, "far": 1210.0}[token]
        return pd.DataFrame({"open": px, "high": px + 2, "low": px - 2, "close": px, "volume": 100.0}, index=idx)


def test_chart_api_serves_the_live_front_month(monkeypatch):
    far_ahead = (pd.Timestamp.now() + pd.Timedelta(days=30)).date().isoformat()
    later = (pd.Timestamp.now() + pd.Timedelta(days=60)).date().isoformat()

    async def contracts(name):
        assert name == "RELIANCE"
        return [_fc("RELIANCE", far_ahead, "near"), _fc("RELIANCE", later, "far")]

    monkeypatch.setattr(scrip_master, "future_contracts", contracts)
    fake = FakeAngel()
    df = asyncio.run(chart_service.get_candles(fake, "FUT:RELIANCE", "15m"))
    assert fake.calls == [("NFO", "near", "FIFTEEN_MINUTE")]  # the live front month covers up to now: one call
    assert len(df) == 8 and set(df["close"]) == {1200.0}
    assert set(df["volume"]) == {100.0 * 500}  # lots -> shares (lot 500), like the live feed


async def test_live_feed_subscribes_the_front_month_contract(monkeypatch):
    async def front(name, today=None):
        assert name == "RELIANCE"
        return _fc("RELIANCE", "2026-12-29", "5001")

    monkeypatch.setattr(scrip_master, "front_future", front)
    transport = FakeTransport()
    service = MarketDataService(FakeAngelOneProvider({}), transport=transport)
    await service.subscriptions.acquire("FUT:RELIANCE")
    await asyncio.sleep(0.05)
    assert (2, ["5001"]) in transport.subscribe_calls  # NFO
    await service.stop()
