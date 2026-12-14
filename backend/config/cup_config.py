"""
Dedicated configuration for the Cup Breakout scanner (backend/strategies/cup.py,
backend/services/cup_scan_service.py, backend/providers/cup_history.py).

Deliberately SEPARATE from multi_strategy_config.py (PRD/NRD/GFS/Advanced
GFS/Value Buy) and from MONTHLY_RSI_LOOKBACK_DAYS (market_data_router.py) —
Cup Breakout needs ~10 YEARS of monthly structure, a completely different
history depth than any existing strategy, and must never influence or be
influenced by their RSI/divergence calculations.
"""
from __future__ import annotations

import os

from pydantic import BaseModel


class CupConfig(BaseModel):
    # ---- History depth --------------------------------------------------
    # ~10 years of daily candles, fetched in chunks (Angel One's ONE_DAY
    # candle endpoint was verified — read-only, 2026-09-23 — to reliably
    # return ~500 candles (~2 years) per request without truncating actual
    # history; BHEL data was confirmed available back to at least
    # 2005-01-03). CUP_CHUNK_DELAY_SECONDS keeps chunked requests from
    # tripping Angel One's rate limiter (observed live: HTTP 403 on rapid
    # back-to-back chunk requests, gone entirely once spaced out).
    history_years: int = 10
    chunk_years: float = 2.0
    chunk_delay_seconds: float = 0.0  # pacing is done by the shared token bucket in cup_history.py
    # ---- Disk cache (2026-09-24, Render OOM) ------------------------------
    # Render's instance kept exceeding its memory limit and auto-restarting
    # mid-scan even after the per-symbol disk cache fix — on Render's small
    # instance, the growing pile of per-symbol .pkl files under
    # backend/providers/cup_disk_cache.py's CACHE_DIR is itself unwanted
    # accumulation on a constrained container. Per explicit user direction
    # (2026-09-24): Cup history must NOT persist on Render at all — only a
    # local development machine should keep the on-disk cache. Defaults to
    # False whenever the RENDER env var is set (Render sets this
    # automatically in every one of its runtimes), True otherwise (local
    # dev). fetch_cup_history() in cup_history.py honors this by skipping
    # both cache reads and writes when False, always doing a fresh chunked
    # fetch and discarding the DataFrame once detect_cup() is done with it
    # (see cup_scan_service.py's explicit `del daily_ohlcv`).
    enable_disk_cache: bool = os.environ.get("RENDER") != "true"

    # ---- Cup structure ----------------------------------------------------
    min_depth_pct: float = 12.0
    max_depth_pct: float = 50.0
    # A cup must span at least this many completed monthly candles between
    # its left rim and the latest completed month — per explicit user
    # direction (2026-09-23): this is a LONG-TERM cup scanner, so a cup
    # under 5 years is never reported (longer is fine/better, no upper cap).
    # 2026-11-23: per user, 2-3 year monthly cups count too (SONACOMS, PAYTM) - minimum lowered to 24 months.
    min_cup_months: int = 24
    # 2026-11-23 (user, AXISBANK): a completed month closing above the rim and a later one closing this far below it
    # = a failed breakout, not a cup.
    failed_breakout_pullback_pct: float = 8.0
    # Recently-listed stocks (e.g. a 2021 IPO) may simply not HAVE 5 years
    # of history at all yet — per explicit user direction (2026-09-24,
    # SONACOMS example): rather than reject them outright, a stock whose
    # TOTAL available history is short uses a reduced, history-proportional
    # minimum instead of the full 60 months — still requiring most of
    # whatever history exists (never shorter than
    # short_history_min_cup_months), so this is a relaxation for limited
    # history, never a general weakening of the 5-year rule for stocks that
    # actually have 5+ years available.
    short_history_min_cup_months: int = 24
    short_history_ratio: float = 0.65
    # 2026-10-31 (Cup Level 1 spec): the 5-year minimum is strict — a cup
    # with fewer than min_cup_months completed monthly candles never
    # qualifies, so the short-history relaxation above is OFF by default.
    # Kept (not deleted) so the SONACOMS-style behavior can be re-enabled
    # with a single flag if ever wanted again.
    allow_short_history_relaxation: bool = False

    # ---- Trade levels (2026-10-31, Cup Level 1 handwritten diagram) -------
    # Every level is a % of the stock's own NECKLINE (never of the entry
    # price) — see backend/strategies/cup_levels.py, the single place these
    # are computed.
    entry_above_neckline_pct: float = 4.0
    stop_loss_below_neckline_pct: float = 2.0
    target_1_above_neckline_pct: float = 10.0
    target_2_above_neckline_pct: float = 20.0
    target_3_above_neckline_pct: float = 30.0

    # ---- Breakout classification -----------------------------------------
    near_breakout_pct: float = 10.0
    recent_breakout_months: int = 6  # 2026-12-14 (owner, MAHABANK): was 3
    # An old breakout (> recent_breakout_months) after which price ran more than this far above the level is a
    # finished move; a later return to that level is a downtrend, not a re-test (2026-11-22, DMART example).
    stale_breakout_max_run_pct: float = 25.0
    # A valid-depth structure whose price is still farther than this from
    # its own breakout level is NOT reported at all (NO_SIGNAL), not even
    # as EARLY_CUP — per explicit user direction (2026-09-23, ACC example):
    # a stock still 48% below its rim, with ~2% recovery, hasn't actually
    # started forming a cup shape yet; it's still in the decline leg. Only
    # a structure that has meaningfully turned and is within reach of its
    # own resistance counts as an actionable (even if early) cup.
    max_distance_to_breakout_pct: float = 25.0
    # An UPSIDE-only scanner (explicit user direction, 2026-09-24: "upside
    # wale cup hi chahiye... downtrend wale nahi chahiye") — a structure
    # whose cup low IS the latest completed month (no recovery candle yet:
    # the stock is still making new lows, not turning up) or whose recovery
    # is not yet meaningfully positive is still in its decline leg, not an
    # actual cup. Gated out as NO_SIGNAL, same as too-shallow/too-deep.
    min_recovery_pct: float = 5.0

    # ---- DEEP CUP (2026-09-24, SONACOMS structural investigation) --------
    # depth > max_depth_pct is normally rejected outright — a 55% crash is
    # NOT automatically a cup just because it's deep; it could just as
    # easily be a V-shaped crash-and-bounce, which is structurally NOT a
    # cup. A deep decline only qualifies (as cup_type=DEEP_CUP, never
    # STANDARD_CUP) when it ALSO has: a genuine multi-month base at the
    # bottom (not one sharp low), a recovery that has taken real time (not
    # an instant spike), and no single month's move accounting for most of
    # the whole recovery. See _classify_deep_cup() in strategies/cup.py for
    # the exact deterministic check.
    deep_cup_max_depth_pct: float = 95.0  # 2026-12-14 (owner, MAHABANK 91%): was 90  # 2026-11-23: PAYTM-style post-IPO cups (~85% deep) count, with the deep-cup time rules
    deep_cup_min_bottom_months: int = 4
    deep_cup_min_recovery_months: int = 8
    deep_cup_bottom_band_pct: float = 60.0
    deep_cup_max_single_month_share_pct: float = 40.0

    # ---- Rollover / inverted-structure rejection (2026-09-24, CROPMTON) --
    # A structure that recovered toward its left rim and then rolled over
    # and declined again (an inverted-cup / rounding-top, NOT a bullish
    # Cup) must never be reported as EARLY_CUP/NEAR_BREAKOUT just because
    # the current price still happens to sit within the normal distance
    # bands of the (never actually broken) breakout level. A pullback from
    # the right rim only counts as a genuine rollover/failure (not routine
    # volatility near the rim, which stays well under this) once it has
    # persisted at least rim_rejection_min_months_since_rim completed
    # months AND lost at least rim_rejection_min_pullback_pct off the right
    # rim AND the post-rim closes are actually trending down (not just one
    # noisy month) — see _is_failed_rollover_from_right_rim() in
    # strategies/cup.py.
    rim_rejection_min_months_since_rim: int = 2
    rim_rejection_min_pullback_pct: float = 15.0

    # ---- Pre-cup uptrend (2026-09-25, BHEL/SONACOMS continuation pattern) -
    # A Cup must be a CORRECTION inside an already-established uptrend, not
    # every large historical U-shaped recovery (e.g. a multi-year bear-
    # market bottom followed by a slow multi-year climb back up, which is
    # structurally a totally different thing even though it also "looks
    # like a cup" on a chart). For each left-rim candidate, the
    # pre_cup_trend_lookback_months completed months immediately BEFORE it
    # are examined for a genuine prior uptrend: price must have gained at
    # least pre_cup_trend_min_gain_pct off ITS OWN low within that window,
    # with a rising (not flat/declining) bias across that window. A
    # candidate with insufficient prior history to even evaluate this (the
    # left rim sits too close to the start of available data) is rejected
    # too — never assume "bullish" when it can't be confirmed. See
    # _validate_pre_cup_uptrend() in strategies/cup.py.
    # Recently-listed stocks may have fewer than pre_cup_trend_lookback_
    # months of data before their rim at all (SONACOMS: listed mid-2021,
    # rim Dec-2021 — its post-IPO rally IS its pre-cup uptrend) — whatever
    # prior history exists is used, as long as there are at least
    # pre_cup_trend_min_history_months of it.
    # 2026-10-31: OFF by default — per explicit user direction, the Cup
    # Level 1 scanner only needs the cup itself, not an uptrend before it.
    # Set True to restore the 2026-09-25 continuation-only behavior.
    require_pre_cup_uptrend: bool = False
    pre_cup_trend_lookback_months: int = 12
    pre_cup_trend_min_history_months: int = 4
    pre_cup_trend_min_gain_pct: float = 15.0

    # ---- Right rim (2026-09-24, VEDL/BHEL structural reference) ----------
    # The RIGHT rim is the highest CLOSE actually reached during the
    # recovery so far (cup_low -> now) — real price action that has tested
    # the resistance zone, not just "current price happens to be close".
    # A candidate whose best-ever recovery point never got within this much
    # of the left rim is rejected (NO_SIGNAL) even if it separately passes
    # max_distance_to_breakout_pct on the current bar alone — additive
    # strictness, never looser than the existing distance/recovery filters.
    max_rim_difference_pct: float = 20.0

    # ---- Handle (optional, informational only — see backend/strategies/cup.py)
    handle_max_months: int = 3
    handle_max_retrace_pct: float = 15.0


DEFAULT_CUP_CONFIG = CupConfig()
