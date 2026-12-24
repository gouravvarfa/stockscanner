"""Nifty 50 contributors (2026-12-24): the fitted points-per-rupee factors and each stock's points."""
import numpy as np
import pandas as pd

from backend.services import nifty_contrib as nc


def test_fit_recovers_factors_and_points_add_up():
    rng = np.random.default_rng(1)
    true = {"A": 2.0, "B": 0.5, "C": 1.0}
    prices = pd.DataFrame({s: 100 + rng.normal(0, 1, 80).cumsum() for s in true})
    index = sum(prices[s] * a for s, a in true.items())
    f, err = nc.fit(prices, index)
    assert err < 1e-6 and all(abs(f[s] - a) < 1e-6 for s, a in true.items())
    prev, now = prices.iloc[-2].to_dict(), prices.iloc[-1].to_dict()
    rows = nc.contributions(f, prev, now, {"A": "Banks"})
    assert abs(sum(r["pts"] for r in rows) - (index.iloc[-1] - index.iloc[-2])) < 0.05
    assert rows[0]["pts"] >= rows[-1]["pts"] and abs(sum(r["w"] for r in rows) - 100) < 0.1


def test_saved_factors_file_has_fifty_stocks():
    nc._load_file()
    assert len(nc._state["factors"]) == 50 and nc._state["factors"]["HDFCBANK"] > 0
