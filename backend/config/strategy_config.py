"""
Strategy configuration for the NIFTY 200 scanner.

All thresholds and weights are deliberately editable here rather than
hardcoded inline in the screener/scoring engine (spec section 30).
"""
from __future__ import annotations

from pydantic import BaseModel, Field


class StockRSIConfig(BaseModel):
    weekly_min: float = 60.0
    weekly_max: float = 65.0
    monthly_min: float = 65.0
    # Daily RSI is a confirmation factor only, not a hard filter (spec section 8).
    daily_confirmation_enabled: bool = False
    daily_min: float = 0.0
    daily_max: float = 100.0


class DivergenceConfig(BaseModel):
    swing_lookback: int = 5
    min_price_difference_pct: float = 0.5
    min_rsi_difference: float = 2.0
    confirmation_candles: int = 2
    # If True, ANY confirmed bearish divergence (daily/weekly/monthly) disqualifies the stock.
    strict_mode: bool = False


class FibonacciConfig(BaseModel):
    levels: list[float] = Field(default_factory=lambda: [0.236, 0.382, 0.5, 0.618, 0.786])
    preferred_zones: list[float] = Field(default_factory=lambda: [0.382, 0.5, 0.618])
    zone_tolerance_pct: float = 1.5
    swing_lookback_bars: int = 90


class TrendConfig(BaseModel):
    ema_fast: int = 20
    ema_medium: int = 50
    ema_slow: int = 200
    adx_period: int = 14
    adx_healthy_min: float = 20.0
    volume_avg_period: int = 20
    volume_ratio_min: float = 1.0


class ScoringWeights(BaseModel):
    # Sector-based components (sector_outperformance, sector_rsi) were
    # removed along with the rest of the sector system — the scanner now
    # runs entirely on stock-level Angel One data, no sector index at all.
    # compute_score() (backend/ranking/scorer.py) normalizes by the
    # configured weight total, so removing them simply redistributes their
    # share across the remaining components rather than leaving a scoring
    # gap.
    stock_rsi: float = 20.0
    divergence: float = 15.0
    fibonacci: float = 10.0
    trend: float = 5.0
    volume: float = 5.0
    macd_adx: float = 5.0

    def total(self) -> float:
        return self.stock_rsi + self.divergence + self.fibonacci + self.trend + self.volume + self.macd_adx


class ClassificationThresholds(BaseModel):
    strong_setup_min: float = 90.0
    good_setup_min: float = 80.0
    moderate_setup_min: float = 70.0


class StrategyConfig(BaseModel):
    stock_rsi: StockRSIConfig = Field(default_factory=StockRSIConfig)
    divergence: DivergenceConfig = Field(default_factory=DivergenceConfig)
    fibonacci: FibonacciConfig = Field(default_factory=FibonacciConfig)
    trend: TrendConfig = Field(default_factory=TrendConfig)
    weights: ScoringWeights = Field(default_factory=ScoringWeights)
    classification: ClassificationThresholds = Field(default_factory=ClassificationThresholds)


DEFAULT_STRATEGY_CONFIG = StrategyConfig()


class SystemOneBacktestConfig(BaseModel):
    """System One trade backtest (backend/strategies/system_one_backtest.py).

    Deliberately NOT a field of StrategyConfig: that model is the live scan
    config exposed through the config API, and this backtest must not change
    what the scan or any other strategy sees.
    """

    # RSI, 20 MA, entry and exit all run on the SAME candle series — whichever
    # timeframe the user picks (1H / 4H / 1D / 1W, default weekly).
    rsi_period: int = 14
    rsi_entry_level: float = 60.0  # buy when RSI freshly crosses ABOVE this
    ma_period: int = 20  # simple moving average; also the exit/stop reference
    reference_capital: float = 1_000_000.0  # Rs. 10 lakh
    risk_per_trade_pct: float = 1.0  # percent of reference_capital risked per trade
    # Pyramiding (2026-12-08, owner): while a trade is open, buy again (1% risk) each time the 20 MA has risen up to the
    # latest buy price - that buy is then at no risk. All parts exit together at the trailing MA stop. Off = one buy.
    pyramiding: bool = False

    @property
    def risk_per_trade(self) -> float:
        return self.reference_capital * self.risk_per_trade_pct / 100.0


DEFAULT_SYSTEM_ONE_BACKTEST_CONFIG = SystemOneBacktestConfig()


class GFSBacktestConfig(SystemOneBacktestConfig):
    """GFS trade backtest (backend/strategies/gfs_backtest.py). Deliberately
    separate from GFSConfig (the live screener's 38-45 band): changing these
    never affects the scan. Runs on DAILY candles; risk sizing is inherited from
    the System One backtest, the stop is the staged GFS stop described in gfs_backtest.py."""

    monthly_rsi_min: float = 60.0  # monthly RSI must be ABOVE this
    weekly_rsi_min: float = 60.0  # weekly RSI must be ABOVE this
    daily_rsi_min: float = 38.0  # daily RSI "near 40": inclusive band
    daily_rsi_max: float = 45.0
    daily_min_exclusive: bool = False  # the GFS band is inclusive at 38
    # Stop loss (see gfs_backtest.py): initial stop, breakeven, trailing, setup-break exit.
    initial_stop_candles: int = 5  # initial stop = lowest low of the last N candles, entry candle included
    breakeven_r: float = 1.0  # once a close is this many R above entry, the stop moves up to the entry price
    trail_candles: int = 5  # (2026-11-15: was 3) trail only while the last N candles each made a higher low; stop -> oldest of them
    weekly_rsi_exit_below: float = 60.0  # exit at the close when the completed weekly RSI is below this
    # Entry (2026-11-13): instead of buying the next candle's close, wait for a GREEN reversal candle (close above
    # open, which includes every bullish key reversal) on a day the setup holds, then enter only when a later candle
    # trades ABOVE that green candle's high - filled at that high (or at the open if it gaps above it).
    reversal_breakout_entry: bool = True
    trigger_wait_candles: int = 5  # how long to wait for the green candle, and then for the break of its high
    # (2026-11-15) The green candle must still be near the support: its daily RSI may not be above this. GFS 50
    # (band 38-45 + a small bounce), 50 GFS 59 (inside its band); None = no limit (Advanced GFS).
    trigger_rsi_max: float | None = 50.0


DEFAULT_GFS_BACKTEST_CONFIG = GFSBacktestConfig()


class AdvancedGFSBacktestConfig(GFSBacktestConfig):
    """Advanced GFS backtest: monthly, weekly AND daily RSI must all be ABOVE 60
    (no upper limit on daily) instead of the GFS 38-45 daily band. Separate
    from AdvancedGFSConfig (the live screener's 59-65 / 65 / 68 thresholds)."""

    daily_rsi_min: float = 60.0
    daily_rsi_max: float = 100.0
    daily_min_exclusive: bool = True  # "above 60" means strictly greater
    trigger_rsi_max: float | None = None  # RSI is already above 60 here: no limit on the green candle


DEFAULT_ADVANCED_GFS_BACKTEST_CONFIG = AdvancedGFSBacktestConfig()


class Gfs50BacktestConfig(GFSBacktestConfig):
    """50 GFS backtest: monthly and weekly RSI above 60 (same staged stop/exit as GFS) and the
    daily RSI inside the 50-59 band. A stock that takes support anywhere in that band fires a
    signal on the first candle it is inside it (inclusive at both ends, like the GFS band)."""

    daily_rsi_min: float = 50.0
    daily_rsi_max: float = 59.0
    daily_min_exclusive: bool = False  # 50 and 59 themselves are inside the band
    trigger_rsi_max: float | None = 59.0  # the green candle itself must still be inside the 50-59 band


DEFAULT_GFS50_BACKTEST_CONFIG = Gfs50BacktestConfig()
