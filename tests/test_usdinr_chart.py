"""USD/INR chart (2026-12-18): the front-month CDS USD/INR future is resolved from Angel One's scrip master."""
from __future__ import annotations

import asyncio
import datetime as dt

import pandas as pd

from backend.providers import angelone_scrip_master as sm
from backend.services import chart_service

ROWS = [
    {"exch_seg": "CDS", "name": "USDINR", "symbol": "USDINR26DECFUT", "token": "1255", "expiry": "29DEC2026", "instrumenttype": "FUTCUR"},
    {"exch_seg": "CDS", "name": "USDINR", "symbol": "USDINR27JANFUT", "token": "1061", "expiry": "27JAN2027", "instrumenttype": "FUTCUR"},
    {"exch_seg": "CDS", "name": "USDINR", "symbol": "USDINR26D24FUT", "token": "9", "expiry": "24DEC2026", "instrumenttype": "FUTCUR"},
    {"exch_seg": "CDS", "name": "USDINR", "symbol": "USDINR26DEC92CE", "token": "8", "expiry": "29DEC2026", "instrumenttype": "OPTCUR"},
    {"exch_seg": "CDS", "name": "EURINR", "symbol": "EURINR26DECFUT", "token": "7", "expiry": "29DEC2026", "instrumenttype": "FUTCUR"},
]


def test_only_monthly_usdinr_futures_are_kept():
    kept = [r["symbol"] for r in ROWS if sm._is_relevant(r)]
    assert kept == ["USDINR26DECFUT", "USDINR27JANFUT"]


def _resolve(monkeypatch, today):
    async def rows():
        return [r for r in ROWS if sm._is_relevant(r)]
    monkeypatch.setattr(sm, "_fetch_scrip_master", rows)
    return asyncio.run(sm.resolve_currency_future("USDINR", today))


def test_front_month_is_picked(monkeypatch):
    m = _resolve(monkeypatch, dt.date(2026, 12, 18))
    assert (m.trading_symbol, m.token, m.exch_seg) == ("USDINR26DECFUT", "1255", "CDS")


def test_rolls_to_next_month_in_the_last_days(monkeypatch):
    assert _resolve(monkeypatch, dt.date(2026, 12, 28)).trading_symbol == "USDINR27JANFUT"
    assert _resolve(monkeypatch, dt.date(2027, 2, 1)) is None


def test_chart_uses_the_currency_future(monkeypatch):
    calls = []

    class Fake:
        async def resolve_currency_future(self, name):
            return sm.ScripMatch(token="1255", trading_symbol="USDINR26DECFUT", exch_seg="CDS")

        async def resolve_equity(self, symbol):
            raise AssertionError("USDINR is not an equity")

        async def get_intraday_ohlc(self, exch_seg, token, interval, days, include_partial=False):
            calls.append((exch_seg, token, interval))
            return pd.DataFrame({"open": [92.3], "high": [92.6], "low": [92.2], "close": [92.5], "volume": [1.0]},
                                index=pd.to_datetime(["2026-12-18"]))

    df = asyncio.run(chart_service.get_candles(Fake(), "USDINR", "1D"))
    assert calls == [("CDS", "1255", "ONE_DAY")]
    assert df["close"].iloc[-1] == 92.5
