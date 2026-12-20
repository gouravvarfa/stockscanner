"""Market Weather (backend/eod/world.py): RSI zones, India-favour scoring, verdicts, Yahoo parsing, stale fallback."""
import json
from pathlib import Path

import httpx
import numpy as np
import pandas as pd

from backend.eod import scan, world


def _frame(n=400, drift=0.002, start="2025-01-01"):
    idx = pd.bdate_range(start, periods=n)
    c = 100 * np.cumprod(1 + drift + 0.004 * np.sin(np.arange(n)))
    return pd.DataFrame({"open": c, "high": c * 1.01, "low": c * 0.99, "close": c, "volume": 0.0}, index=idx)


def test_zone_and_favour():
    assert world.zone(65) == "strong" and world.zone(35) == "weak" and world.zone(50) == "neutral" and world.zone(None) is None
    assert world.favour(65, False) == 1 and world.favour(35, False) == -1 and world.favour(50, False) == 0
    # inverse markets (dollar, yield, crude, USD/INR, VIX): strong is bad for India
    assert world.favour(78, True) == -1 and world.favour(30, True) == 1


def test_verdict_gap():
    assert world.verdict([1, 1, 1, 0], 3) == "Risk-on"
    assert world.verdict([-1, -1, -1, 1], 2) == "Risk-off"
    assert world.verdict([1, 1, -1], 3) == "Neutral"


def test_measure_rising_market_is_strong():
    m = world.measure(_frame())
    assert m["rsi"]["w"] > 60 and m["rsi"]["d"] is not None and m["r1w"] > 0
    assert set(m) >= {"close", "as_of", "r1d", "r1w", "r1m", "rsi", "rsi_w_prev"}


def _yahoo_payload(n=60):
    ts = [int(pd.Timestamp("2026-10-01").timestamp()) + i * 86400 for i in range(n)]
    closes = [100 + i for i in range(n)]
    closes[3] = None
    return {"chart": {"result": [{"meta": {"gmtoffset": 19800}, "timestamp": ts,
                                  "indicators": {"quote": [{"open": closes, "high": closes, "low": closes, "close": closes,
                                                            "volume": [None] * n}]}}]}}


def test_yahoo_daily_parses_and_skips_gaps_and_weekends():
    client = httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(200, json=_yahoo_payload())))
    df = world.yahoo_daily(client, "^GSPC")
    assert df is not None and (df.index.dayofweek < 5).all()
    assert df["close"].notna().all() and df["volume"].eq(0).all()


def test_yahoo_failure_returns_none():
    client = httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(429)))
    assert world.yahoo_daily(client, "^GSPC") is None


def test_build_keeps_previous_values_when_download_fails(tmp_path: Path, monkeypatch):
    out = tmp_path / "out"
    out.mkdir()
    prev = {"world": {"rows": [{"key": "SPX", "close": 1.0, "as_of": "2026-12-01", "r1d": 0, "r1w": 0, "r1m": 0,
                                "rsi": {"d": 70, "w": 70, "m": 70}, "rsi_w_prev": 65}]}}
    (out / "market.json").write_text(json.dumps(prev), encoding="utf-8")
    import backend.eod.weekly as weekly
    monkeypatch.setattr(weekly, "load_index_ohlc", lambda root, names: {"Nifty 50": _frame(), "Nifty Pharma": _frame()})
    client = httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(500)))
    p = world.build(out, tmp_path, {"AAA": _frame()}, client=client)
    spx = [r for r in p["world"]["rows"] if r["key"] == "SPX"]
    assert spx and spx[0]["stale"] and spx[0]["favour"] == 1
    assert len(p["world"]["rows"]) == 1  # markets never seen before are left out, not invented
    assert [r["key"] for r in p["india"]["rows"]] == ["NIFTY"]
    assert p["sectors"]["rows"][0]["key"] == "pharma" and (out / "candles" / "@S_PHARMA.json").exists()
    assert (out / "candles" / "@NIFTY.json").exists()


def test_stock_candle_cleanup_keeps_market_files(tmp_path: Path):
    d = tmp_path / "candles"
    d.mkdir()
    (d / "@SPX.json").write_text("{}")
    (d / "OLDSTOCK.json").write_text("{}")
    scan.write_candles(tmp_path, {"AAA": _frame()}, {"AAA"})
    assert (d / "@SPX.json").exists() and not (d / "OLDSTOCK.json").exists() and (d / "AAA.json").exists()


def _cross_up_frame():
    # a long slide (RSI low), then strong up days: the daily RSI crosses above 60 on the last session
    c = np.array(list(np.linspace(200, 100, 190)) + [103, 106, 109, 112])  # RSI 58.5 -> 66.2 on the last day
    idx = pd.bdate_range("2026-01-01", periods=len(c))
    return pd.DataFrame({"open": c, "high": c * 1.01, "low": c * 0.99, "close": c, "volume": 1e7}, index=idx)


def test_stock_signals_buy_needs_india_and_sector_and_grades():
    df = _cross_up_frame()
    members = {"AAA": [{"key": "pharma"}], "BBB": [{"key": "metal"}]}
    secs = {"pharma": ("Pharma", 70.0), "metal": ("Metal", 35.0)}
    out = world.stock_signals({"AAA": df, "BBB": df}, members, secs, "Risk-off", "Risk-on")
    assert [r["symbol"] for r in out["buy"]] == ["AAA"] and out["blocked"] == 1  # BBB's sector is weak
    a = out["buy"][0]
    assert a["grade"] == "B" and a["score"] == 1 and a["stop"] <= a["close"] and a["sector"] == "Pharma"
    assert world.stock_signals({"AAA": df}, members, secs, "Neutral", "Risk-off")["buy"] == []  # India Risk-off: no buy


def test_sector_members_ranks_by_relative_strength_and_counts_alignment():
    def liquid(drift):
        f = _frame(n=700, drift=drift)
        f["volume"] = 5e6  # well above the turnover floor
        return f
    nifty = _frame(n=700, drift=0.001)
    store = {"FAST": liquid(0.004), "SLOW": liquid(-0.001), "THIN": _frame(n=700, drift=0.004)}
    members = {"FAST": [{"key": "pharma"}], "SLOW": [{"key": "pharma"}], "THIN": [{"key": "pharma"}], "GONE": [{"key": "pharma"}]}
    out = world.sector_members(store, members, ["pharma", "metal"], nifty)
    assert [r["symbol"] for r in out["pharma"]] == ["FAST", "SLOW"]  # illiquid THIN and missing GONE left out
    fast, slow = out["pharma"]
    assert fast["rs"] > 0 > slow["rs"]
    assert 0 <= slow["align"] <= fast["align"] <= 3 and set(fast["rsi"]) == {"d", "w", "m"}
    assert out["metal"] == []


def test_funnel_history_reads_each_week_and_flags_a_flip():
    n = 700
    idx = pd.bdate_range("2024-01-01", periods=n)
    up = pd.DataFrame({"open": 0.0, "high": 0.0, "low": 0.0, "close": 100 * np.cumprod(np.full(n, 1.004)), "volume": 5e6}, index=idx)
    # a steady rise, then two hard falls: daily RSI 100 -> ~46 -> ~24, so it crosses below 40 on the last day only
    c = 100 * np.cumprod(np.r_[np.full(n - 2, 1.002), [0.97, 0.95]])
    flip = pd.DataFrame({"open": c, "high": c, "low": c, "close": c, "volume": 5e6}, index=idx)
    for f in (up, flip):
        f["high"], f["low"], f["open"] = f["close"] * 1.01, f["close"] * 0.99, f["close"]
    h = world.funnel_history({"SPX": (up, False)}, {"NIFTY": (up, False)}, [up] * 4, {"A": flip}, idx[-80:])
    assert len(h["weeks"]) == world.HISTORY_WEEKS
    assert h["now"]["date"] == idx[-1].date().isoformat() and h["prev"]["date"] == idx[-2].date().isoformat()
    assert h["now"]["sectors"] == "good" and h["now"]["downs"] == 1
    assert h["prev"]["stocks"] == "mixed" and h["now"]["stocks"] == "bad"
    assert h["flips"] == [{"level": "stocks", "from": "mixed", "to": "bad"}]


def test_leaders_rank_by_return_and_check_rsi_and_range():
    def liquid(drift, n=700):
        f = _frame(n=n, drift=drift)
        f["volume"] = 5e6
        return f
    store = {f"S{i}": liquid(-0.002 + i * 0.0005) for i in range(10)}
    out = world.leaders(store, {"S9": "Pharma"})
    assert out["universe"] == 10 and out["ratings"]["S9"] == 99 and out["ratings"]["S0"] == 1
    top = out["rows"][0]
    assert top["symbol"] == "S9" and top["sector"] == "Pharma" and top["passed"] == 6 and top["stage"] == 2
    assert all(r["passed"] >= 5 for r in out["rows"]) and out["leaders"] >= 1
    only = world.leaders(store, {"S9": "Pharma"}, only={"S9"})
    assert [r["symbol"] for r in only["rows"]] == ["S9"] and only["ratings"]["S0"] == 1 and only["universe"] == 10
    assert world.rsi_stage(65, 70) == 2 and world.rsi_stage(45, 65) == 3 and world.rsi_stage(35, 45) == 4 and world.rsi_stage(50, 50) == 1
