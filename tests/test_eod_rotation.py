import numpy as np
import pandas as pd

from backend.eod import rotation


def _stock(yearly_growth: dict[int, float], volume=1e6):
    """Daily closes from 2019 to mid-2024, growing by the given % in each calendar year."""
    idx = pd.bdate_range("2019-01-01", "2024-06-28")
    close = np.empty(len(idx))
    level = 100.0
    for i, d in enumerate(idx):
        g = yearly_growth.get(d.year, 0.0) / 100.0
        level *= (1 + g) ** (1 / 260)
        close[i] = level
    return pd.DataFrame({"open": close, "high": close, "low": close, "close": close, "volume": volume}, index=idx)


def test_sector_outperforms_the_market_and_its_steady_leader_is_found():
    store = {
        # "it": strong in 2020 and 2022, with LEAD beating the sector both times
        "LEAD": _stock({2020: 80, 2021: 0, 2022: 60, 2023: 0}),
        "IT2": _stock({2020: 40, 2021: 0, 2022: 30, 2023: 0}),
        "IT3": _stock({2020: 40, 2021: 0, 2022: 30, 2023: 0}),
        # "fmcg": strong in 2021 and 2023
        "F1": _stock({2020: 0, 2021: 30, 2022: 0, 2023: 30}),
        "F2": _stock({2020: 0, 2021: 30, 2022: 0, 2023: 30}),
        "F3": _stock({2020: 0, 2021: 30, 2022: 0, 2023: 30}),
        "NIFTYBEES": _stock({2020: 10, 2021: 10, 2022: 10, 2023: 10}),
    }
    members = {s: [{"key": "it"}] for s in ("LEAD", "IT2", "IT3")} | {s: [{"key": "fmcg"}] for s in ("F1", "F2", "F3")}
    old = rotation.MIN_OUT_YEARS
    rotation.MIN_OUT_YEARS = 2
    try:
        out = rotation.build(store, members, [{"key": "it", "label": "IT"}, {"key": "fmcg", "label": "FMCG"}])
    finally:
        rotation.MIN_OUT_YEARS = old
    it = next(s for s in out["sectors"] if s["key"] == "it")
    fmcg = next(s for s in out["sectors"] if s["key"] == "fmcg")
    assert 2020 in it["outperform_years"] and 2022 in it["outperform_years"]
    assert 2021 in fmcg["outperform_years"] and 2023 in fmcg["outperform_years"]
    assert 2021 not in it["outperform_years"]
    assert it["leaders_by_year"][0]["top"][0]["symbol"] == "LEAD"
    lead = it["consistent"][0]
    assert lead["symbol"] == "LEAD" and lead["hits"] == lead["years"] >= 2
    assert out["current_year"] == 2024
