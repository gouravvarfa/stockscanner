"""Live strategy preview base (backend/eod/live_base.py): stepping the saved Wilder state by one close must give the
same RSI as the scanner's rsi() over the series with that close appended - for daily, weekly and monthly."""
import numpy as np
import pandas as pd
import pytest

from backend.eod import live_base
from backend.indicators.resample import to_monthly, to_weekly
from backend.indicators.rsi import rsi


def _daily(n=900, seed=3):
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range("2023-01-02", periods=n)
    close = pd.Series(100 * np.exp(np.cumsum(rng.normal(0.0005, 0.018, n))), index=idx)
    return pd.DataFrame({"open": close, "high": close * 1.01, "low": close * 0.99, "close": close, "volume": 1e6})


def test_state_matches_rsi():
    df = _daily()
    st = live_base.wilder_state(df["close"])
    assert st["rsi"] == pytest.approx(float(rsi(df["close"]).iloc[-1]), abs=1e-9)


@pytest.mark.parametrize("bump", [0.97, 1.0, 1.035])
def test_daily_step_matches_appended_bar(bump):
    df = _daily()
    st = live_base.wilder_state(df["close"])
    live = float(df["close"].iloc[-1]) * bump
    s2 = pd.concat([df["close"], pd.Series([live], index=[df.index[-1] + pd.Timedelta(days=3)])])
    assert live_base.step(st, live) == pytest.approx(float(rsi(s2).iloc[-1]), abs=1e-9)


def test_weekly_monthly_prev_and_cur():
    """A live day inside the last (running) week steps from `prev`; a day in a new week steps from `cur`."""
    df = _daily()
    base = live_base.stock_base(df)
    live = float(df["close"].iloc[-1]) * 1.02
    for tf, fn in (("w", to_weekly), ("m", to_monthly)):
        # same period: replace the running period's close with the live price
        same = df.copy()
        same.loc[df.index[-1], "close"] = live
        want = float(rsi(fn(same, include_partial=True)["close"]).iloc[-1])
        assert live_base.step(base[tf]["prev"], live) == pytest.approx(want, abs=1e-4)
        # new period: one more bar after the whole history
        nxt = df.index[-1] + pd.Timedelta(days=40)
        more = pd.concat([df, pd.DataFrame({"open": live, "high": live, "low": live, "close": live, "volume": 1.0}, index=[nxt])])
        want2 = float(rsi(fn(more, include_partial=True)["close"]).iloc[-1])
        assert live_base.step(base[tf]["cur"], live) == pytest.approx(want2, abs=1e-4)


def test_build_lists_only_strong_and_leading(monkeypatch):
    store = {"AAA": _daily(seed=1), "BBB": _daily(seed=2), "CCC": _daily(seed=4)}
    info = {"sectors": [{"key": "bank", "label": "Bank", "status": "strong"}, {"key": "it", "label": "IT", "status": "weak"}],
            "members": {"AAA": [{"key": "bank"}], "CCC": [{"key": "it"}]}}
    weekly = {"sectors": [{"key": "fin", "label": "Financial Services", "quadrant": "Leading", "stocks": [{"symbol": "BBB"}]}]}
    out = live_base.build(store, info, weekly)
    assert set(out["stocks"]) == {"AAA", "BBB"}
    assert out["stocks"]["AAA"]["strong"] and not out["stocks"]["AAA"]["leading"]
    assert out["stocks"]["BBB"]["leading"] and out["stocks"]["BBB"]["sector"] == "Financial Services"
    assert out["rules"]["GFS"]["daily_min"] == 38.0 and out["rules"]["Advanced GFS"]["monthly_min"] == 68.0
    assert set(out["eod"]) >= {"Strategy One", "GFS", "Advanced GFS", "50 GFS", "PRD", "NRD"}


async def test_strategies_stream_sends_only_changed_prices_and_releases(monkeypatch):
    import json

    from backend.api import live
    from backend.live import market_hours

    class Svc:
        acquired, released, calls = [], [], 0

        async def acquire_many(self, s):
            Svc.acquired = list(s)

        async def release_many(self, s):
            Svc.released = list(s)

        def quotes(self, symbols=None):
            Svc.calls += 1
            return {"BEL": (300.0 if Svc.calls < 3 else 301.5, 295.0)}

    monkeypatch.setattr(live, "get_live_market_data_service", lambda: Svc())
    monkeypatch.setattr(market_hours, "market_state", lambda now=None: "MARKET_OPEN")
    monkeypatch.setattr(live, "STRATEGIES_EVERY", 0)

    async def fake_syms():
        return "2026-12-18", ["BEL", "HAL"]

    monkeypatch.setattr(live, "live_base_symbols", fake_syms)
    gen = (await live.stream_strategies()).body_iterator
    quotes = []
    async for chunk in gen:
        text = chunk if isinstance(chunk, str) else chunk.decode()
        if text.startswith("event: quotes"):
            quotes.append(json.loads(text.split("data: ", 1)[1])["q"])
            if len(quotes) == 2:
                break
    await gen.aclose()
    assert Svc.acquired == ["BEL", "HAL"]
    assert quotes == [{"BEL": 300.0}, {"BEL": 301.5}]  # the unchanged 300.0 of the second round was not resent
    assert Svc.released == ["BEL", "HAL"]
