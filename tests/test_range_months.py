"""Range Analysis across the market: backend/eod/range_months.py (2027-01-01)."""
import pandas as pd

from backend.eod import range_months


def _daily(months: dict[str, tuple[float, float, float, float]], volume: float = 1e6) -> pd.DataFrame:
    """months: 'YYYY-MM' -> (open, high, low, close); 15 sessions each, one price per session (open, high, low, then
    the close for the rest)."""
    rows = []
    for ym, (o, h, l, c) in months.items():
        for i, d in enumerate(pd.bdate_range(f"{ym}-01", periods=15)):
            p = [o, h, l][i] if i < 3 else c
            rows.append((d, p, p, p, p, volume))
    return pd.DataFrame(rows, columns=["date", "open", "high", "low", "close", "volume"]).set_index("date")


def test_monthly_moves_uses_the_sheet_formula():
    df = _daily({"2024-01": (100, 130, 100, 120), "2024-02": (120, 125, 90, 100)})
    mo = range_months.monthly_moves(df)
    jan, feb = mo.iloc[0], mo.iloc[1]
    assert bool(jan.up) and round(jan.pct, 2) == 30.0          # up month: (130-100)/100
    assert not bool(feb.up) and round(feb.pct, 2) == 28.0     # down month: (125-90)/125
    assert round(feb.chg, 2) == round((100 / 120 - 1) * 100, 2)


def test_build_encodes_months_current_and_tags(monkeypatch):
    monkeypatch.setattr(range_months, "equity_symbols", lambda: frozenset())
    big = 1e7  # 1e7 shares x Rs 100+ = well over Rs 5 crore a day
    liquid = _daily({"2024-01": (100, 130, 100, 120), "2024-02": (120, 125, 90, 100), "2024-03": (100, 110, 100, 105)}, big)
    thin = _daily({"2024-01": (100, 130, 100, 120), "2024-02": (120, 125, 90, 100), "2024-03": (100, 110, 100, 105)}, 10)
    info = {"sectors": [{"key": "pharma", "label": "Pharma", "status": "strong"}],
            "members": {"AAA": [{"key": "pharma", "label": "Pharma", "status": "strong"}]}}
    weekly = {"sectors": [{"key": "auto", "label": "Auto", "quadrant": "Leading", "stocks": [{"symbol": "AAA"}]}]}
    out = range_months.build({"AAA": liquid, "THIN": thin}, info, weekly)
    assert [s["s"] for s in out["stocks"]] == ["AAA"]  # the illiquid stock is left out
    s = out["stocks"][0]
    assert out["current"] == {"year": 2024, "month": 3}
    assert s["f"] == 202401
    assert s["p"] == [30.0, -28.0]          # the month in progress is not in p
    assert s["c"][0] is None and s["c"][1] == -16.7
    assert s["cur"]["pct"] == 10.0 and s["cur"]["up"] is True and s["cur"]["days"] == 15
    assert s["st"] == "Pharma" and s["ld"] == "Auto"
    assert out["strong_sectors"] == ["Pharma"] and out["leading_sectors"] == ["Auto"]
