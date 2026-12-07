from __future__ import annotations

import asyncio
import concurrent.futures
import datetime as dt
import logging
from dataclasses import dataclass, field
from typing import Callable

import pandas as pd

from backend.config.multi_strategy_config import DEFAULT_MULTI_STRATEGY_CONFIG, MultiStrategyConfig
from backend.config.strategy_config import StrategyConfig
from backend.providers.angelone_provider import AngelOneProvider
from backend.providers.market_data_router import MONTHLY_RSI_LOOKBACK_DAYS, fetch_daily_ohlcv
from backend.screeners.stock_analysis import StockAnalysisResult, analyze_stock
from backend.services import universe_loader
from backend.strategies.advanced_gfs import evaluate_advanced_gfs
from backend.strategies.gfs import evaluate_gfs
from backend.strategies.gfs50 import evaluate_gfs50
from backend.strategies.nrd import evaluate_nrd
from backend.strategies.prd import evaluate_prd
from backend.strategies.strategy_one import evaluate_strategy_one
from backend.strategies.top_bottom.setup import STRATEGY as TOP_BOTTOM_KEY, evaluate_top_bottom
from backend.strategies.types import StrategySignal
from backend.strategies.value_buy import evaluate_value_buy
from backend.core.runtime import memory_guard

logger = logging.getLogger("scanner.scan_service")

# Angel One's historical-candle endpoint has no daily-call cap (unlike the
# Tapetide free tier this replaced). This is the SAME depth chart_service.py
# requests for its "1M" timeframe (MONTHLY_RSI_LOOKBACK_DAYS) — the scan's
# single daily-OHLCV fetch already covers daily/weekly/monthly, so reusing
# that shared constant here (rather than a separately-tuned number) means
# the scanner's monthly RSI can never drift from what the chart shows for
# the same stock, with no extra Angel One call.
STOCK_HISTORY_DAYS = MONTHLY_RSI_LOOKBACK_DAYS

PRD_FORMING_KEY = "PRD Forming"
NRD_FORMING_KEY = "NRD Forming"
ALL_SIGNAL_STRATEGY_NAMES = ["Strategy One", "GFS", "Advanced GFS", "50 GFS", "PRD", "NRD", "Value Buy", TOP_BOTTOM_KEY]


@dataclass
class UniverseStockEntry:
    """
    One row of the NIFTY 200 master universe (from NIFTY_200_Sector_List.xlsx)
    — one entry per symbol in that file, independent of whether that stock's
    own price/RSI analysis later succeeded. Built BEFORE any per-stock fetch
    is attempted and then enriched in place as each stock's analysis
    completes — a stock is never removed just because Angel One couldn't
    supply its data.
    """
    symbol: str
    current_price: float | None = None
    daily_rsi: float | None = None
    weekly_rsi: float | None = None
    monthly_rsi: float | None = None
    data_source: str | None = None
    status: str = "PENDING"  # "OK" | "DATA_UNAVAILABLE" | "PENDING" (should never be observed externally)
    status_reason: str | None = None


@dataclass
class ScanOutcome:
    started_at: dt.datetime
    finished_at: dt.datetime
    execution_seconds: float
    universe_requested: int  # NIFTY 200 count (Strategy One/GFS/Advanced GFS/PRD/NRD universe)
    universe_returned: int
    universe_complete: bool
    value_buy_universe_requested: int  # NIFTY 500 count (Value Buy's own, separate universe)
    value_buy_universe_returned: int
    stocks_scanned: int
    stocks_failed: int
    failed_symbols: list[str]
    all_results: list[StockAnalysisResult]
    qualifying_results: list[StockAnalysisResult]
    top10: list[StockAnalysisResult]
    top3: list[StockAnalysisResult]
    best: StockAnalysisResult | None
    # The NIFTY 200 master universe — one entry per symbol in
    # NIFTY_200_Sector_List.xlsx, regardless of whether that stock's own
    # analysis succeeded. Deliberately separate from all_results/
    # qualifying_results/top10/best (Strategy One's own ranking).
    nifty200_universe: list[UniverseStockEntry] = field(default_factory=list)
    # All six strategies' signals, keyed by strategy name. Strategy One/GFS/
    # Advanced GFS/PRD/NRD are evaluated over the NIFTY 200 universe only;
    # Value Buy is evaluated over the separate, larger NIFTY 500 universe.
    strategy_signals: dict[str, list[StrategySignal]] = field(default_factory=dict)
    data_source_summary: dict[str, int] = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)


# A slow/hung stock must be isolated, not stall the whole scan: bounds one
# stock's whole Angel One fetch (resolve + candle call incl. its own retries).
PER_STOCK_FETCH_TIMEOUT_SECONDS = 75.0
# 2026-11-22: a live strong-sector scan still lost 6 of 56 stocks (KOTAKBANK among them) to Angel One's rate limit
# (HTTP 403) after the client's own 3 quick attempts. A stock refused that way is tried up to 3 more times, 2 / 4 / 8 s
# apart (the Weekly Sectors fetch does the same and misses none). Any other failure is still final at once.
RATE_LIMIT_RETRIES = 3
RATE_LIMIT_RETRY_BASE_S = 2.0


def _rate_limited(exc: Exception) -> bool:
    return "HTTP 403" in str(exc)
# Angel One's candle endpoint throttles bursts (HTTP 403 non-JSON) — 4 in
# flight was the tested-safe level for a SINGLE job. CPU analysis runs
# OUTSIDE this limit.
DEFAULT_MAX_CONCURRENT_FETCHES = 4
# Per-JOB fetch concurrency once multiple devices can each run their own
# a_group job at the same time (2026-09-22). A single SHARED semaphore was
# tried first and live-tested with two real concurrent scans — it starved
# the second job at 0% for minutes, because asyncio.Semaphore is a plain
# FIFO queue: the first job's ~615 waiters were already queued ahead of the
# second job's, so released permits kept going back to job 1 almost
# exclusively. Each job now gets its OWN dedicated semaphore at this
# smaller size instead, so two concurrent jobs' combined worst case
# (2 x DEFAULT_MAX_CONCURRENT_PER_JOB_FETCHES = 4) still matches the
# originally tested-safe total for the common case of 1-2 devices scanning
# at once, and — critically — neither job can ever fully block the other.
DEFAULT_MAX_CONCURRENT_PER_JOB_FETCHES = 2

# The CPU thread pool IS still shared across every concurrently running job
# — unlike the fetch semaphore, a stuck/starved CPU task isn't the failure
# mode that was observed (CPU work is millisecond-scale per stock, not
# network-latency-scale), so sharing it purely for its ORIGINAL purpose
# (bounding total worker-thread/memory growth across concurrent jobs — the
# kind of unbounded-per-job growth that caused this project's earlier OOM
# crashes) is still safe.
_shared_cpu_pool: concurrent.futures.ThreadPoolExecutor | None = None


def _get_shared_cpu_pool(limit: int) -> concurrent.futures.ThreadPoolExecutor:
    global _shared_cpu_pool
    if _shared_cpu_pool is None:
        _shared_cpu_pool = concurrent.futures.ThreadPoolExecutor(max_workers=limit)
    return _shared_cpu_pool


async def _fetch_and_analyze(
    angelone_provider: AngelOneProvider,
    symbol: str,
    config: StrategyConfig,
    stock_history_days: int,
) -> tuple[StockAnalysisResult | None, pd.DataFrame | None, str | None]:
    """Returns (analysis_result_or_None, daily_ohlcv, error_reason_or_None)."""
    for attempt in range(RATE_LIMIT_RETRIES + 1):
        try:
            ohlcv = await asyncio.wait_for(
                fetch_daily_ohlcv(angelone_provider, symbol, stock_history_days),
                timeout=PER_STOCK_FETCH_TIMEOUT_SECONDS,
            )
            break
        except asyncio.TimeoutError:
            return None, None, f"Timed out after {PER_STOCK_FETCH_TIMEOUT_SECONDS:.0f}s fetching market data"
        except Exception as exc:  # noqa: BLE001 — one bad symbol must never crash the whole scan
            if attempt < RATE_LIMIT_RETRIES and _rate_limited(exc):
                await asyncio.sleep(RATE_LIMIT_RETRY_BASE_S * 2 ** attempt)
                continue
            return None, None, str(exc)

    # CPU-bound (indicators + divergence detection): run in a worker thread
    # so the event loop keeps serving API polls and other stocks' fetches.
    result = await asyncio.to_thread(analyze_stock, symbol, ohlcv, config)
    if result is None:
        return None, ohlcv, "Insufficient historical data (fewer than 60 daily bars)"
    return result, ohlcv, None


def _evaluate_all_strategies(
    result: StockAnalysisResult, ohlcv: pd.DataFrame, multi_strategy_config: MultiStrategyConfig, include_value_buy: bool,
    top_bottom: dict | None = None, top_bottom_only: bool = False,
) -> list[tuple[str, StrategySignal]]:
    """All strategy evaluations for one stock, from the SAME already-fetched
    data (fetch once -> every strategy reuses it). Runs in a worker thread.
    `top_bottom` = {"side": "BUY"/"SELL"/None, "sector": label} for this stock; `top_bottom_only` = a weak-sector stock,
    scanned only for the Top Bottom SELL setups (2026-12-07), never for the Setup Scanner's lists."""
    # Top Bottom runs only on the stocks given a context (the scan gives one to F&O stocks only, owner 2026-12-07:
    # "future stocks ke hi aaye usme")
    tb_signal = (evaluate_top_bottom(result, ohlcv, side=top_bottom.get("side"), sector=top_bottom.get("sector"))
                 if top_bottom is not None else None)
    evaluated = ([(TOP_BOTTOM_KEY, tb_signal)] if tb_signal is not None else []) if top_bottom_only else [
        ("Strategy One", evaluate_strategy_one(result)),
        ("GFS", evaluate_gfs(result, multi_strategy_config.gfs)),
        ("Advanced GFS", evaluate_advanced_gfs(result, multi_strategy_config.advanced_gfs)),
        ("50 GFS", evaluate_gfs50(result, multi_strategy_config.gfs50)),
        ("PRD", evaluate_prd(result, ohlcv, multi_strategy_config.prd)),
        ("NRD", evaluate_nrd(result, ohlcv, multi_strategy_config.nrd)),
    ]
    if tb_signal is not None and not top_bottom_only:
        evaluated.append((TOP_BOTTOM_KEY, tb_signal))
    if include_value_buy and not top_bottom_only:
        evaluated.append(("Value Buy", evaluate_value_buy(result, ohlcv, multi_strategy_config.value_buy)))
    qualifying = []
    for name, signal in evaluated:
        if name == "PRD" and not signal.qualifies and signal.extra.get("status") == "PRD_FORMING":
            # Developing (not confirmed) Positive Reversal: reported under its
            # OWN key so it is visible but never counted as a confirmed PRD.
            signal.extra["current_price"] = result.current_price
            signal.extra["data_source"] = "ANGEL_ONE"
            qualifying.append((PRD_FORMING_KEY, signal))
        if name == "NRD" and not signal.qualifies and signal.extra.get("status") == "NRD_FORMING":
            # Developing (not confirmed) Negative Reversal: reported under its
            # OWN key so it is visible but never counted as a confirmed NRD.
            signal.extra["current_price"] = result.current_price
            signal.extra["data_source"] = "ANGEL_ONE"
            qualifying.append((NRD_FORMING_KEY, signal))
        if signal.qualifies:
            signal.extra["current_price"] = result.current_price
            signal.extra["data_source"] = "ANGEL_ONE"
            qualifying.append((name, signal))
    return qualifying


async def run_full_scan(
    angelone_provider: AngelOneProvider,
    config: StrategyConfig,
    stock_history_days: int = STOCK_HISTORY_DAYS,
    # Angel One's historical-candle endpoint enforces a strict per-second
    # rate limit (see the Expiry Level 1 pacing fix) — a large burst of
    # concurrent requests risks intermittent "HTTP 403 non-JSON response"
    # throttling, not a real data problem. This is THIS JOB's own fetch
    # concurrency (see DEFAULT_MAX_CONCURRENT_PER_JOB_FETCHES above) — every
    # concurrently running job gets its own, so one job can never starve
    # another's.
    max_concurrent_stock_calls: int = DEFAULT_MAX_CONCURRENT_PER_JOB_FETCHES,
    multi_strategy_config: MultiStrategyConfig | None = None,
    on_progress: Callable[[str, bool, str | None], None] | None = None,
    on_result: Callable[[str, list[tuple[str, StrategySignal]]], None] | None = None,
    symbols: list[str] | None = None,
    value_buy_symbols: list[str] | None = None,
    top_bottom: dict[str, dict] | None = None,
    top_bottom_only_symbols: set[str] | None = None,
) -> ScanOutcome:
    """
    `on_progress(symbol, success, error)` — optional, called once per symbol
    as it finishes (the A Group / "process_nifty200" pass, where the real
    Angel One work happens; Value Buy is evaluated inline in that same pass
    — see `_evaluate_all_strategies` — so the Value Buy pass below does no
    additional work for any symbol in this project's real universe).
    Defaults to None so every existing direct caller/test is unaffected.

    `on_result(symbol, qualifying_signals)` — optional, called the moment a
    stock finishes (all six strategies already evaluated from its single
    fetch), so callers can surface results progressively instead of waiting
    for the whole universe.

    `symbols` (2026-11-22): the stocks every strategy runs on; None = the A Group universe. The Dashboard passes the
    stocks of today's STRONG sectors. `top_bottom` (2026-12-07): per stock {"side", "sector"} for the Top Bottom setups;
    `top_bottom_only_symbols`: stocks (the weak sectors' own) evaluated ONLY for Top Bottom and kept out of the
    results, the ranking and the universe table. `value_buy_symbols`: the stocks Value Buy runs on; None = the same as
    `symbols`, [] = no Value Buy at all (the Dashboard), and with `symbols=[]` a Value Buy-only scan (the Value Buy
    page), where each stock is fetched once and only Value Buy is evaluated.
    """
    multi_strategy_config = multi_strategy_config or DEFAULT_MULTI_STRATEGY_CONFIG
    started_at = dt.datetime.utcnow()
    errors: list[str] = []
    failed_symbols: list[str] = []
    data_source_summary: dict[str, int] = {}

    # Every strategy — Value Buy included — now runs over the single BSE
    # "A Group" universe. Value Buy keeps its own symbol list variable (and
    # its own pass) so the two can diverge again without reshaping the scan,
    # but today they are the same list, so Value Buy is evaluated inline in
    # process_nifty200 for every symbol and this second pass does no work.
    nifty200_symbols = list(symbols) if symbols is not None else universe_loader.load_a_group_universe()
    nifty500_symbols = list(value_buy_symbols) if value_buy_symbols is not None else nifty200_symbols
    logger.info("Scan universe: %d symbols (all strategies), %d for Value Buy", len(nifty200_symbols), len(nifty500_symbols))

    tb_map = top_bottom or {}
    tb_only_set = set(top_bottom_only_symbols or ())
    universe_by_symbol: dict[str, UniverseStockEntry] = {s: UniverseStockEntry(symbol=s) for s in nifty200_symbols}
    nifty200_set = set(nifty200_symbols)

    # This job's OWN fetch semaphore — see DEFAULT_MAX_CONCURRENT_PER_JOB_FETCHES
    # above for why this isn't shared across jobs. The CPU pool IS still
    # shared (bounded thread/memory growth across concurrent jobs).
    semaphore = asyncio.Semaphore(max_concurrent_stock_calls)
    cpu_pool = _get_shared_cpu_pool(DEFAULT_MAX_CONCURRENT_FETCHES)
    loop = asyncio.get_running_loop()
    all_results: list[StockAnalysisResult] = []
    strategy_signals: dict[str, list[StrategySignal]] = {
        name: [] for name in [*ALL_SIGNAL_STRATEGY_NAMES, PRD_FORMING_KEY, NRD_FORMING_KEY]
    }

    value_buy_set = set(nifty500_symbols)

    value_buy_done: set[str] = set()

    async def _fetch_and_analyze_unlimited(symbol: str):
        return await _fetch_and_analyze(angelone_provider, symbol, config, stock_history_days)

    async def process_nifty200(symbol: str) -> None:
        entry = universe_by_symbol[symbol]
        async with semaphore:  # limits only the Angel One fetch, not the CPU work
            await memory_guard(f"A Group scan before {symbol}")
            result, ohlcv, error_reason = await _fetch_and_analyze_unlimited(symbol)
        tb_only = symbol in tb_only_set
        if result is not None and ohlcv is not None:
            if not tb_only:
                all_results.append(result)
            entry.current_price = result.current_price
            entry.daily_rsi = result.daily.rsi
            entry.weekly_rsi = result.weekly.rsi
            entry.monthly_rsi = result.monthly.rsi
            entry.data_source = "ANGEL_ONE"
            entry.status = "OK"
            data_source_summary["ANGEL_ONE"] = data_source_summary.get("ANGEL_ONE", 0) + 1

            qualifying = await loop.run_in_executor(
                cpu_pool, _evaluate_all_strategies, result, ohlcv, multi_strategy_config, symbol in value_buy_set,
                tb_map.get(symbol), tb_only,
            )
            for name, signal in qualifying:
                strategy_signals[name].append(signal)
            if symbol in value_buy_set:
                value_buy_done.add(symbol)
            if on_result is not None:
                on_result(symbol, qualifying)
            if on_progress is not None:
                on_progress(symbol, True, None)
        else:
            failed_symbols.append(symbol)
            errors.append(f"{symbol}: {error_reason}")
            entry.status = "DATA_UNAVAILABLE"
            entry.status_reason = error_reason
            if on_progress is not None:
                on_progress(symbol, False, error_reason)

    async def process_value_buy(symbol: str) -> None:
        # Only symbols that were NOT part of the main pass. A symbol that
        # failed in the main pass is never re-fetched (that duplicate fetch
        # + its retry/backoff was what made the scan crawl after "615/615").
        if symbol in value_buy_done or symbol in nifty200_set:
            return
        async with semaphore:
            await memory_guard(f"Value Buy scan before {symbol}")
            result, ohlcv, error_reason = await _fetch_and_analyze(angelone_provider, symbol, config, stock_history_days)
        if result is None or ohlcv is None:
            failed_symbols.append(symbol)
            errors.append(f"{symbol}: {error_reason}")
            if on_progress is not None:
                on_progress(symbol, False, error_reason)
            return
        data_source_summary["ANGEL_ONE"] = data_source_summary.get("ANGEL_ONE", 0) + 1
        signal = await loop.run_in_executor(cpu_pool, evaluate_value_buy, result, ohlcv, multi_strategy_config.value_buy)
        if signal.qualifies:
            signal.extra["current_price"] = result.current_price
            signal.extra["data_source"] = "ANGEL_ONE"
            strategy_signals["Value Buy"].append(signal)
            if on_result is not None:
                on_result(symbol, [("Value Buy", signal)])
        if on_progress is not None:
            on_progress(symbol, True, None)

    # cpu_pool is the SHARED pool (other concurrently running jobs may still
    # be using it) — never shut it down here, only this job's own work waits.
    await asyncio.gather(*(process_nifty200(s) for s in nifty200_symbols))
    await asyncio.gather(*(process_value_buy(s) for s in nifty500_symbols))

    qualifying_results = [
        r for r in all_results
        if r.meets_weekly_rsi_band and r.meets_monthly_rsi_min and not r.disqualified_by_divergence
    ]
    qualifying_results.sort(key=lambda r: r.score.total_score, reverse=True)

    top10 = qualifying_results[:10]
    top3 = qualifying_results[:3]
    best = qualifying_results[0] if qualifying_results else None

    finished_at = dt.datetime.utcnow()

    return ScanOutcome(
        started_at=started_at,
        finished_at=finished_at,
        execution_seconds=(finished_at - started_at).total_seconds(),
        universe_requested=len(nifty200_symbols),
        universe_returned=len(nifty200_symbols),
        universe_complete=True,
        value_buy_universe_requested=len(nifty500_symbols),
        value_buy_universe_returned=len(nifty500_symbols),
        stocks_scanned=len(nifty200_symbols) + len([s for s in nifty500_symbols if s not in nifty200_set]),
        stocks_failed=len(failed_symbols),
        failed_symbols=failed_symbols,
        all_results=all_results,
        qualifying_results=qualifying_results,
        top10=top10,
        top3=top3,
        best=best,
        nifty200_universe=[e for s, e in universe_by_symbol.items() if s not in tb_only_set],
        strategy_signals=strategy_signals,
        data_source_summary=data_source_summary,
        errors=errors,
    )
