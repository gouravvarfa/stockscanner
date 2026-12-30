import pandas as pd
import pytest

from backend.services.top_bottom_backtest_service import heikin_ashi_candles


def test_heikin_ashi_values():
    df = pd.DataFrame({"open": [10, 12], "high": [14, 15], "low": [9, 11], "close": [12, 13], "volume": [1, 1]},
                      index=pd.to_datetime(["2026-01-01", "2026-01-02"]))
    ha = heikin_ashi_candles(df)
    assert ha["close"].tolist() == [11.25, 12.75]
    assert ha["open"].tolist() == [11.0, pytest.approx((11.0 + 11.25) / 2)]
    assert ha["high"].tolist() == [14, 15] and ha["low"].tolist() == [9, 11]
    assert df["close"].tolist() == [12, 13]  # the input is not changed
