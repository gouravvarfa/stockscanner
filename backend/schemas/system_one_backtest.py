from __future__ import annotations

import datetime as dt

from pydantic import BaseModel


class SystemOneBacktestRequest(BaseModel):
    symbol: str
    timeframe: str = "1W"  # 1H, 4H, 1D or 1W
    from_date: dt.datetime
    to_date: dt.datetime
    pyramiding: bool = False  # buy again each time the 20 MA reaches the latest buy price


class PyramidAddOut(BaseModel):
    date: dt.datetime
    price: float
    stop: float
    risk_per_share: float
    quantity: int


class SystemOneTradeOut(BaseModel):
    trade_number: int
    signal_date: dt.datetime
    entry_date: dt.datetime
    entry_price: float
    stop_loss: float
    risk_per_share: float
    risk_per_trade: float
    quantity: int
    exit_price: float | None
    exit_date: dt.datetime | None
    pnl_amount: float | None  # None for an OPEN trade — never a fabricated 0
    status: str  # "OPEN" | "CLOSED"
    exit_reason: str  # STOP_AT_MA | GAP_OPEN_BELOW_MA | STOP_HIT | GAP_OPEN_BELOW_STOP | WEEKLY_RSI_EXIT | OPEN
    holding_periods: int  # candles (weeks on 1W)
    pnl_pct: float | None
    r_multiple: float | None
    unrealized_pnl: float | None  # open trades only; not part of the realised totals
    data_flag: str
    adds: list[PyramidAddOut] = []  # pyramiding buys after the first entry
    total_quantity: int | None = None
    average_price: float | None = None


class SystemOneSkippedOut(BaseModel):
    signal_date: dt.datetime
    reason: str


class SystemOneSummaryOut(BaseModel):
    total_trades: int
    closed_trades: int
    open_trades: int
    winning_trades: int
    losing_trades: int
    net_realized_pnl: float
    win_rate: float | None
    average_win: float | None
    average_loss: float | None
    profit_factor: float | None
    best_trade: float | None
    worst_trade: float | None
    max_drawdown: float
    longest_losing_streak: int
    unrealized_pnl: float


class SystemOneYearOut(BaseModel):
    year: int
    trades: int
    wins: int
    losses: int
    gross_profit: float
    gross_loss: float
    net_pnl: float


class SystemOneEquityPointOut(BaseModel):
    date: dt.datetime
    trade_number: int
    cumulative_pnl: float


class SystemOneCandleOut(BaseModel):
    date: dt.datetime
    open: float
    high: float
    low: float
    close: float
    rsi: float | None
    ma: float | None


class SystemOneBacktestOut(BaseModel):
    backtest_id: str
    symbol: str
    trading_symbol: str
    timeframe: str
    from_date: dt.datetime
    to_date: dt.datetime
    data_available_from: dt.datetime
    data_available_to: dt.datetime
    reference_capital: float
    risk_per_trade: float
    pyramiding: bool = False
    summary: SystemOneSummaryOut
    trades: list[SystemOneTradeOut]
    candles: list[SystemOneCandleOut]
    weekly_candles: list[SystemOneCandleOut] = []  # GFS only
    monthly_candles: list[SystemOneCandleOut] = []  # GFS only
    skipped_signals: list[SystemOneSkippedOut]
    yearly: list[SystemOneYearOut]
    equity_curve: list[SystemOneEquityPointOut]
    warnings: list[str]
    note: str
    created_at: dt.datetime
