"""One Red scanner from EOD data (2026-12-19): the first red candle after a big rally."""
from __future__ import annotations

import pandas as pd

from backend.eod import one_red_scan as s


def frame(rows, vol=1_000_000):
    idx = pd.bdate_range("2026-10-01", periods=len(rows))
    return pd.DataFrame([{"open": o, "high": h, "low": l, "close": c, "volume": vol} for o, h, l, c in rows], index=idx)


FLAT = [(100, 101, 99, 100.5), (100.5, 101, 99, 100)] * 15  # 30 quiet days, alternating green / red


def rally(start=100.0, n=4, step=4.0):
    out, px = [], start
    for _ in range(n):
        out.append((px, px + step + 0.5, px - 0.5, px + step))
        px += step
    return out, px


def test_first_red_after_a_big_rally_is_new_today():
    up, px = rally()
    df = frame(FLAT + up + [(px, px + 1, px - 3, px - 2)])
    row, watch = s.scan_stock("X", df, df.index[-1])
    assert watch is None
    assert row["status"] == "new" and row["greens"] == 4 and row["rally_pct"] > 15
    assert row["entry"] == round(px + 1 + 0.05, 2) and row["stop"] == px - 3


def test_waiting_triggered_and_cancelled():
    up, px = rally()
    red = (px, px + 1, px - 3, px - 2)
    inside = (px - 2, px, px - 2.5, px - 1)  # green, below the red high
    df = frame(FLAT + up + [red, inside])
    assert s.scan_stock("X", df, df.index[-1])[0]["status"] == "waiting"
    df = frame(FLAT + up + [red, (px - 1, px + 3, px - 1.5, px + 2)])  # breaks the red high today
    row = s.scan_stock("X", df, df.index[-1])[0]
    assert row["status"] == "triggered" and row["triggered_on"] == df.index[-1].date().isoformat()
    df = frame(FLAT + up + [red, (px - 2, px - 1, px - 4, px - 3.5)])  # a second red: setup gone
    assert s.scan_stock("X", df, df.index[-1])[0] is None


def test_rally_still_running_is_on_the_watch_list():
    up, _ = rally(n=5)
    df = frame(FLAT + up)
    row, watch = s.scan_stock("X", df, df.index[-1])
    assert row is None and watch["greens"] == 5 and watch["rally_pct"] > 15


def test_small_or_illiquid_moves_are_skipped():
    up, px = rally(step=0.5)  # 4 greens but only ~2.5%
    df = frame(FLAT + up + [(px, px + 0.2, px - 0.5, px - 0.3)])
    assert s.scan_stock("X", df, df.index[-1]) == (None, None)
    up, px = rally()
    df = frame(FLAT + up + [(px, px + 1, px - 3, px - 2)], vol=100)  # Rs 10k a day
    assert s.scan_stock("X", df, df.index[-1]) == (None, None)


def test_scan_marks_strong_sector_and_writes_file(tmp_path):
    up, px = rally()
    df = frame(FLAT + up + [(px, px + 1, px - 3, px - 2)])
    info = {"sectors": [{"key": "pharma", "label": "Pharma", "rsi": {"d": 70, "w": 70, "m": 70}, "status": "strong"}],
            "members": {"X": [{"key": "pharma", "label": "Pharma", "status": "strong"}]}}
    p = s.write(tmp_path, {"X": df, "Y": frame(FLAT)}, info)
    assert (tmp_path / "one_red.json").exists()
    assert p["signals"][0]["symbol"] == "X" and p["signals"][0]["strong_sector"] and p["signals"][0]["sector"] == "Pharma"
    assert p["strong_sectors"][0]["label"] == "Pharma"
