"""backend/eod/numerology.py: the same numbers as the Numerology page (frontend numerology.ts)."""
import datetime as dt

import numpy as np
import pandas as pd

from backend.eod.numerology import _single, group_stats, personal, universal


def test_single_reduces_like_digit_sums():
    assert [_single(n) for n in (1, 9, 10, 18, 27, 2026, 1990)] == [1, 9, 1, 9, 9, 1, 1]


def test_universal_and_personal_match_the_page():
    idx = pd.DatetimeIndex([dt.date(2026, 12, 16)])
    uy, um, ud = universal(idx)
    assert (uy[0], um[0], ud[0]) == (1, 4, 2)  # page test: universalDay(16 Dec 2026) = 2
    py, pm, pd_ = personal(14, 12, idx)  # born 14 Dec
    assert (py[0], pm[0], pd_[0]) == (9, 3, 1)  # page test: PY 9, PM 3, PD 1


def test_group_stats_shape():
    ret = np.array([1.0, -1.0, 2.0, 0.5])
    keys = np.array([1, 1, 2, 3])
    rows = group_stats(ret, keys, 1.5)
    assert len(rows) == 9 and rows[0]["days"] == 2 and rows[0]["up"] == 50.0 and rows[3]["days"] == 0
