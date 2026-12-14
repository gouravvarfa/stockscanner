"""
Cup Breakout — a standalone, long-term MONTHLY pattern detector. Completely
independent of the existing strategy pipeline (System One/GFS/Advanced
GFS/PRD/NRD/Value Buy): different data depth (~10 years vs ~4.1 years),
different timeframe basis (monthly-only, never daily/weekly), different
config (backend/config/cup_config.py), and never imported by
backend/strategies/runner.py or backend/services/scan_service.py's existing
per-stock evaluation. See backend/services/cup_scan_service.py for the
separate scan pipeline that calls this module.

STRUCTURE:
  LEFT RIM (major monthly resistance / swing high)
      -> LONG DECLINE -> CUP LOW (major monthly swing low after the rim)
      -> RECOVERY toward the rim
      -> BREAKOUT ZONE / BREAKOUT

A Cup does NOT need to be finished (right rim / handle) to qualify — see
STATUS below. No lookahead: every field is derived only from COMPLETED
monthly candles (the in-progress current month is excluded by
backend/indicators/resample.py's to_monthly(), which this module reuses
unmodified) plus, for BREAKOUT_FORMING only, the raw still-forming daily
bars of the current calendar month (informational only, never used to set
BREAKOUT_CONFIRMED).
"""
from __future__ import annotations

import datetime as dt
from typing import Any

import pandas as pd

from backend.config.cup_config import CupConfig
from backend.divergence.swing import find_swing_points
from backend.indicators.resample import to_monthly
from backend.strategies.cup_levels import compute_trade_levels, status_group, targets_crossed

STATUS_EARLY_CUP = "EARLY_CUP"
STATUS_NEAR_BREAKOUT = "NEAR_BREAKOUT"
STATUS_BREAKOUT_FORMING = "BREAKOUT_FORMING"
STATUS_BREAKOUT_CONFIRMED = "BREAKOUT_CONFIRMED"
STATUS_RECENT_BREAKOUT = "RECENT_BREAKOUT"
STATUS_NO_SIGNAL = "NO_SIGNAL"
STATUS_INSUFFICIENT_HISTORY = "INSUFFICIENT_HISTORY"

# Statuses considered "qualifying" results (visible in the Cup Breakout scan
# results / partial stream) — NO_SIGNAL and INSUFFICIENT_HISTORY are not.
QUALIFYING_STATUSES = {
    STATUS_EARLY_CUP, STATUS_NEAR_BREAKOUT, STATUS_BREAKOUT_FORMING,
    STATUS_BREAKOUT_CONFIRMED, STATUS_RECENT_BREAKOUT,
}


def _months_between(a: pd.Timestamp, b: pd.Timestamp) -> int:
    return (b.year - a.year) * 12 + (b.month - a.month)


def _classify_deep_cup(
    monthly: pd.DataFrame, cup_low_idx: int, b_idx: int, cup_low_price: float, recovery_range: float, config: CupConfig,
) -> tuple[bool, str | None, int, int]:
    """
    Distinguishes a genuine DEEP (50-60% depth) rounded cup from a
    V-SHAPED crash-and-bounce (2026-09-24, SONACOMS: depth 54.8%,
    rejected by the flat 50% cap despite a real ~14-month base before its
    final breakout thrust). Three deterministic, symmetric checks — ALL
    must pass:

      1. bottom_duration_months: consecutive completed months, starting at
         the cup low, whose CLOSE stays within deep_cup_bottom_band_pct of
         the cup low price — a real base, not one isolated low candle.
      2. recovery_duration_months (cup low -> now) >=
         deep_cup_min_recovery_months — the climb itself took real time.
      3. No single month's close-to-close move exceeds
         deep_cup_max_single_month_share_pct of the ENTIRE recovery range
         (left rim - cup low) — a legitimate final breakout thrust is
         normal and allowed (SONACOMS' own last month was ~34%), but one
         month dominating the *majority* of the whole recovery is exactly
         the V-shape this is meant to exclude.

    Returns (is_deep_cup, rejection_reason, bottom_duration_months,
    recovery_duration_months) — the two duration values are always
    returned (for diagnostics) even when rejected.
    """
    band_price = cup_low_price * (1 + config.deep_cup_bottom_band_pct / 100.0)
    closes = monthly["close"]
    bottom_duration = 0
    for i in range(cup_low_idx, b_idx + 1):
        if float(closes.iloc[i]) <= band_price:
            bottom_duration += 1
        else:
            break
    # 2026-11-23: the base also includes the months just BEFORE the low that already sat in the band (PAYTM:
    # Feb-Apr 2024 at 357-386 before the May low of 297) - a rounded bottom has two sides.
    for i in range(cup_low_idx - 1, -1, -1):
        if float(closes.iloc[i]) <= band_price:
            bottom_duration += 1
        else:
            break

    recovery_duration = b_idx - cup_low_idx

    max_single_month_share = 0.0
    if recovery_range > 0:
        for i in range(cup_low_idx + 1, b_idx + 1):
            move = abs(float(closes.iloc[i]) - float(closes.iloc[i - 1]))
            max_single_month_share = max(max_single_month_share, move / recovery_range * 100.0)

    if bottom_duration < config.deep_cup_min_bottom_months:
        return False, "insufficient_bottom_duration", bottom_duration, recovery_duration
    if recovery_duration < config.deep_cup_min_recovery_months:
        return False, "recovery_too_short", bottom_duration, recovery_duration
    if max_single_month_share > config.deep_cup_max_single_month_share_pct:
        return False, "v_shaped_recovery_too_sharp", bottom_duration, recovery_duration
    return True, None, bottom_duration, recovery_duration


def _validate_pre_cup_uptrend(
    monthly: pd.DataFrame, left_rim_idx: int, config: CupConfig,
) -> tuple[bool, pd.Timestamp | None, float | None]:
    """
    2026-09-25 (BHEL/SONACOMS continuation-pattern reference): a Cup must
    be a CORRECTION inside an ALREADY-established uptrend — the left rim
    is the high that uptrend reached before pausing to form the cup — not
    just any large historical U-shaped recovery (a multi-year bear-market
    bottom followed by a slow recovery can also look cup-shaped on a
    chart, but it is structurally the opposite: there was no uptrend to
    continue in the first place).

    Examines up to pre_cup_trend_lookback_months completed months
    immediately BEFORE the left rim (fewer if the stock was listed more
    recently than that):

      1. At least pre_cup_trend_min_history_months of prior history must
         exist to evaluate this at all (a rim too close to the start of
         the data is rejected — never assume "bullish" when it can't be
         confirmed).
      2. The left rim must be >= pre_cup_trend_min_gain_pct above the
         LOWEST low in that window — a meaningful prior advance, not a
         flat/sideways market.
      3. That window's closes must have a genuine RISING bias (average of
         its second half > average of its first half) — distinguishes a
         real uptrend leading into the rim from a single spike off a
         lower base.

    Returns (is_uptrend, trend_start_date, trend_start_price) — the start
    date/price are always returned when computable (for diagnostics), even
    when rejected.
    """
    start_idx = max(0, left_rim_idx - config.pre_cup_trend_lookback_months)
    if left_rim_idx - start_idx < config.pre_cup_trend_min_history_months:
        return False, None, None
    window_low = monthly["low"].iloc[start_idx:left_rim_idx]
    if window_low.empty:
        return False, None, None
    low_offset = int(window_low.values.argmin())
    trend_start_idx = start_idx + low_offset
    trend_start_price = float(window_low.iloc[low_offset])
    trend_start_date = monthly.index[trend_start_idx]
    if trend_start_price <= 0:
        return False, trend_start_date, trend_start_price

    left_rim_price = float(monthly["high"].iloc[left_rim_idx])
    gain_pct = (left_rim_price - trend_start_price) / trend_start_price * 100.0
    if gain_pct < config.pre_cup_trend_min_gain_pct:
        return False, trend_start_date, trend_start_price

    closes = monthly["close"].iloc[start_idx:left_rim_idx]
    if len(closes) >= 4:
        mid = len(closes) // 2
        if float(closes.iloc[mid:].mean()) <= float(closes.iloc[:mid].mean()):
            return False, trend_start_date, trend_start_price

    return True, trend_start_date, trend_start_price


def _find_cup_structure(monthly: pd.DataFrame, config: CupConfig) -> tuple[dict[str, Any] | None, str | None]:
    """
    A real long-term chart can have MULTIPLE sequential cups (e.g. BHEL:
    a huge older cup, then a second, more recent one formed on its right
    side — per explicit user direction, 2026-09-23, the scanner must
    recognize the CURRENT/most relevant one, not always the single oldest
    or tallest rim). Every genuine swing-high candidate (a real local peak
    — backend/divergence/swing.py's existing fractal pivot detector, same
    one PRD/NRD use, 2 bars either side — not just any bar, so a smooth
    decline/recovery never gets an arbitrary mid-slope point picked as a
    "rim") is evaluated, each still required to leave >= `min_cup_months`
    (5 years, per config) of room before the latest completed bar. Among
    all that produce a valid depth [min_depth_pct, max_depth_pct], the one
    whose current price is CLOSEST to its own breakout level wins — that is
    what "uptrend cup" means here: the most actionable, most-recently-
    relevant structure, not necessarily the biggest one on the chart.
    """
    n = len(monthly)
    b_idx = n - 1  # latest completed monthly bar
    highs = monthly["high"]
    lows = monthly["low"]
    latest_close = float(monthly["close"].iloc[b_idx])

    # Recently-listed stocks may not HAVE min_cup_months of total history at
    # all (SONACOMS live example, 2026-09-24: ~5.25y total listed history,
    # so the strict 60-month room requirement left ~zero valid candidate
    # window even though a real multi-year structure is visible on the
    # chart). When total history is already short, require a
    # history-proportional room instead — still most of what's available,
    # never below short_history_min_cup_months, and NEVER larger than
    # min_cup_months, so a stock with genuinely 5+ years available is
    # completely unaffected by this.
    effective_min_cup_months = config.min_cup_months
    if config.allow_short_history_relaxation:
        effective_min_cup_months = min(
            config.min_cup_months,
            max(config.short_history_min_cup_months, int(n * config.short_history_ratio)),
        )

    swing_highs = [p.index for p in find_swing_points(monthly["high"], monthly["low"], 2) if p.kind == "high"]
    # 2026-11-23 (user, PAYTM): a listing-month top is a real rim too, but a 2-bar swing needs two months BEFORE it, so
    # the first two months could never qualify. Add them when they are the highest high of the first few months.
    for i in (0, 1):
        if i < n and i not in swing_highs and float(monthly["high"].iloc[i]) >= float(monthly["high"].iloc[: i + 3].max()):
            swing_highs.insert(0, i)
    swing_highs = sorted(set(swing_highs))
    candidate_idxs = [i for i in swing_highs if i <= b_idx - effective_min_cup_months]
    if not candidate_idxs:
        return None, None

    best: dict[str, Any] | None = None
    best_distance = None
    last_rejection_reason: str | None = None
    for left_rim_idx in candidate_idxs:
        left_rim_price = float(highs.iloc[left_rim_idx])
        if left_rim_price <= 0:
            continue
        after = lows.iloc[left_rim_idx + 1 :]
        if after.empty:
            continue
        cup_low_idx = left_rim_idx + 1 + int(after.values.argmin())
        cup_low_price = float(lows.iloc[cup_low_idx])
        # DOMINANCE (2026-09-24, live ASIANPAINT false positive): the left
        # rim must actually BE the peak the decline falls from — if a HIGHER
        # high occurs anywhere between it and the cup low, this candidate is
        # just an earlier, lesser pivot that price later exceeded before
        # ever really declining; the genuine rim is that later, higher
        # point (which is itself already a separate swing-high candidate in
        # this same loop). Without this, a small/early local high with a
        # shallow-looking "cup" underneath it could out-rank the real,
        # larger structure purely for being numerically closer to today's
        # price — exactly what produced ASIANPAINT's false positive
        # (rim picked at 2021's ~2873 while price had actually rallied to
        # ~3600 in 2022 before the real decline even started).
        between = highs.iloc[left_rim_idx + 1 : cup_low_idx]
        if not between.empty and float(between.max()) > left_rim_price:
            continue
        depth_pct = (left_rim_price - cup_low_price) / left_rim_price * 100.0
        recovery_range = left_rim_price - cup_low_price
        cup_type = "STANDARD_CUP"
        bottom_duration_months = None
        recovery_duration_months = None
        if config.min_depth_pct <= depth_pct <= config.max_depth_pct:
            cup_type = "STANDARD_CUP"
        elif config.max_depth_pct < depth_pct <= config.deep_cup_max_depth_pct:
            is_deep_cup, reason, bottom_duration_months, recovery_duration_months = _classify_deep_cup(
                monthly, cup_low_idx, b_idx, cup_low_price, recovery_range, config,
            )
            if not is_deep_cup:
                last_rejection_reason = reason
                continue
            cup_type = "DEEP_CUP"
        else:
            last_rejection_reason = "depth_out_of_range"
            continue
        # Upside-only (see min_recovery_pct docstring): the cup low can't be
        # the current bar itself (still making new lows, no recovery leg has
        # even started) and the recovery so far must be genuinely positive —
        # otherwise this is still a downtrend, not a cup that has turned up.
        recovery_pct = (latest_close - cup_low_price) / recovery_range * 100.0 if recovery_range > 0 else 0.0
        if cup_low_idx == b_idx or recovery_pct < config.min_recovery_pct:
            last_rejection_reason = "insufficient_recovery"
            continue
        # Finished move (2026-11-22, DMART): price already broke this rim long ago and ran far above it - this
        # rim is history, not resistance; a later, higher rim (its own candidate in this loop) is the real one.
        closes_after = monthly["close"].iloc[cup_low_idx + 1 : b_idx + 1]
        broke = closes_after[closes_after > left_rim_price]
        if not broke.empty:
            k = monthly.index.get_loc(broke.index[0])
            if b_idx - k > config.recent_breakout_months and float(highs.iloc[k : b_idx + 1].max()) > left_rim_price * (
                1 + config.stale_breakout_max_run_pct / 100.0
            ):
                last_rejection_reason = "stale_breakout_already_ran_far_above"
                continue
        # Continuation-only (2026-09-25): the cup must be a correction
        # inside an existing uptrend — see _validate_pre_cup_uptrend.
        # 2026-10-31: only enforced when require_pre_cup_uptrend is on (off
        # by default — the Cup Level 1 spec needs just the cup itself).
        trend_start_date, trend_start_price = None, None
        if config.require_pre_cup_uptrend:
            is_uptrend, trend_start_date, trend_start_price = _validate_pre_cup_uptrend(monthly, left_rim_idx, config)
            if not is_uptrend:
                last_rejection_reason = "no_established_uptrend_before_cup"
                continue
        distance = abs((left_rim_price - latest_close) / left_rim_price * 100.0)
        if best_distance is None or distance < best_distance:
            best_distance = distance
            best = {
                "left_rim_idx": left_rim_idx, "left_rim_date": monthly.index[left_rim_idx], "left_rim_price": left_rim_price,
                "cup_low_idx": cup_low_idx, "cup_low_date": monthly.index[cup_low_idx], "cup_low_price": cup_low_price,
                "depth_pct": depth_pct, "cup_type": cup_type,
                "bottom_duration_months": bottom_duration_months, "recovery_duration_months": recovery_duration_months,
                "trend_start_date": trend_start_date, "trend_start_price": trend_start_price,
            }
    return best, (None if best is not None else last_rejection_reason)


def _handle_details(monthly: pd.DataFrame, breakout_idx: int, breakout_price: float, config: CupConfig) -> dict[str, Any]:
    """
    Optional/informational only — never gates EARLY_CUP/NEAR_BREAKOUT/
    BREAKOUT_FORMING/BREAKOUT_CONFIRMED (see module docstring). A "handle" is
    a shallow pullback (<= handle_max_retrace_pct off the breakout close)
    within handle_max_months of the breakout, not yet a failed breakout.
    """
    empty = {"status": "NOT_FORMED", "start_date": None, "end_date": None, "low_price": None}
    n = len(monthly)
    since = monthly.iloc[breakout_idx + 1 : n]
    if since.empty or breakout_price <= 0:
        return empty
    min_close = float(since["close"].min())
    pullback_pct = max(0.0, (breakout_price - min_close) / breakout_price * 100.0)
    if pullback_pct <= 0 or pullback_pct > config.handle_max_retrace_pct:
        return empty  # no pullback at all, or too deep to be a shallow handle
    still_developing = len(since) <= config.handle_max_months and float(since["close"].iloc[-1]) < float(since["close"].max())
    return {
        "status": "FORMING" if still_developing else "FORMED",
        "start_date": monthly.index[breakout_idx + 1].isoformat(),
        "end_date": monthly.index[n - 1].isoformat(),
        "low_price": round(float(monthly["low"].iloc[breakout_idx + 1 : n].min()), 2),
    }


def _right_rim(monthly: pd.DataFrame, cup_low_idx: int, b_idx: int) -> tuple[int, float]:
    """
    The RIGHT rim: the highest CLOSE actually reached during the recovery so
    far (cup_low -> latest completed bar, inclusive) — real price action
    that has tested the resistance zone, distinct from "current price
    happens to be close" (see CupConfig.max_rim_difference_pct docstring).
    """
    window = monthly["close"].iloc[cup_low_idx + 1 : b_idx + 1]
    if window.empty:
        return b_idx, float(monthly["close"].iloc[b_idx])
    local_idx = int(window.to_numpy().argmax())
    idx = cup_low_idx + 1 + local_idx
    return idx, float(window.iloc[local_idx])


def _is_failed_rollover_from_right_rim(
    monthly: pd.DataFrame, right_rim_idx: int, b_idx: int, right_rim_price: float, latest_close: float, config: CupConfig,
) -> bool:
    """
    2026-09-24 (CROPMTON false positive): a structure that recovered toward
    its rim and then rolled over — an INVERTED cup / rounding-top, not a
    bullish Cup — must be rejected even though it never technically broke
    out (so the stale-breakout check above never fires) and even though
    current price may still sit within the normal distance bands of the
    breakout level. Three checks, ALL must hold (deliberately conservative
    so routine one-month noise near the rim, and genuinely still-rising
    structures like SONACOMS/VEDL/BHEL where the right rim IS the latest
    bar or close to it, are never affected):

      1. The right rim happened at least rim_rejection_min_months_since_rim
         completed months ago — a single recent pullback month is normal
         volatility, not a rollover.
      2. Price has lost at least rim_rejection_min_pullback_pct off that
         rim — a shallow dip is not a failure.
      3. The closes SINCE the rim are actually trending down (last <
         midpoint < first of that segment), not just one noisy low month.
    """
    months_since_rim = b_idx - right_rim_idx
    if months_since_rim < config.rim_rejection_min_months_since_rim or right_rim_price <= 0:
        return False
    pullback_pct = (right_rim_price - latest_close) / right_rim_price * 100.0
    if pullback_pct < config.rim_rejection_min_pullback_pct:
        return False
    post_rim = monthly["close"].iloc[right_rim_idx : b_idx + 1]
    if len(post_rim) < 3:
        return False
    mid_idx = len(post_rim) // 2
    return float(post_rim.iloc[-1]) < float(post_rim.iloc[mid_idx]) < float(post_rim.iloc[0])


def detect_cup(
    daily_ohlcv: pd.DataFrame,
    config: CupConfig,
    now: dt.datetime | None = None,
) -> dict[str, Any]:
    """
    Pure function: daily OHLCV (DatetimeIndex, open/high/low/close/volume) in
    -> a fully-populated Cup result dict out. `now` is injectable for tests
    (defaults to the real current time) — used only to identify which daily
    bars belong to the still-in-progress current calendar month for the
    informational BREAKOUT_FORMING check; every other field comes only from
    completed monthly candles.

    Wraps the structure/status detection below and then attaches, for every
    qualifying result, the neckline, entry/stop-loss/targets (all from
    backend/strategies/cup_levels.py — the single calculation point) and the
    3-way status_group.
    """
    result = _detect_cup_structure_and_status(daily_ohlcv, config, now)
    neckline = result.get("potential_breakout_level")
    if result["status"] in QUALIFYING_STATUSES and neckline and _rim_broken_then_failed(daily_ohlcv, result, neckline, config, now):
        # 2026-11-23 (user, AXISBANK): a cup whose rim was already broken once and then given back is not a cup any
        # more (it is a failed breakout / a big handle) - not reported.
        result.update({"status": "NO_SIGNAL", "invalidation_reason": "rim_already_broken_and_failed",
                       "rejection_reason": "rim_already_broken_and_failed"})
        return result
    if result["status"] in QUALIFYING_STATUSES and neckline:
        levels = compute_trade_levels(neckline, config)
        current_price = float(daily_ohlcv["close"].iloc[-1])
        result.update({
            "neckline": neckline,
            "cup_start_date": result["left_rim_date"],
            "current_price": current_price,
            "status_group": status_group(result["status"]),
            "targets_crossed": targets_crossed(current_price, levels),
            **levels,
        })
    return result


def _rim_broken_then_failed(daily_ohlcv: pd.DataFrame, result: dict[str, Any], rim: float, config: CupConfig,
                            now: dt.datetime | None) -> bool:
    """True when, after the cup low, a completed month already CLOSED above the rim and a later completed month closed
    more than failed_breakout_pullback_pct below it (AXISBANK: Feb-2026 close 1384 above the 1340 rim, then 1217 in
    Oct-2026)."""
    low_date = result.get("cup_low_date")
    if not low_date:
        return False
    now = now or dt.datetime.now()
    closes = daily_ohlcv["close"].resample("ME").last().dropna()
    closes = closes[closes.index < pd.Timestamp(now.year, now.month, 1)]  # completed months only
    closes = closes[closes.index > pd.Timestamp(low_date)]
    above = closes[closes > rim]
    if above.empty:
        return False
    after = closes[closes.index > above.index[0]]
    failed = after[after < rim * (1 - config.failed_breakout_pullback_pct / 100.0)]
    if failed.empty:
        return False
    # 2026-12-14 (MAHABANK): closed above the rim again after the failure = a re-breakout, not a failed cup - but only
    # when the first break is recent (<= recent_breakout_months completed months ago, as in detection).
    first_break_age = int((closes.index > above.index[0]).sum())
    if first_break_age > config.recent_breakout_months:
        return True
    return not bool((closes[closes.index > failed.index[-1]] > rim).any())


def _detect_cup_structure_and_status(
    daily_ohlcv: pd.DataFrame,
    config: CupConfig,
    now: dt.datetime | None = None,
) -> dict[str, Any]:
    now = now or dt.datetime.now()
    result: dict[str, Any] = {
        "status": STATUS_INSUFFICIENT_HISTORY,
        "left_rim_date": None, "left_rim_price": None,
        "cup_low_date": None, "cup_low_price": None,
        "cup_bottom_date": None, "cup_bottom_price": None,  # alias of cup_low_* (spec naming)
        "right_rim_date": None, "right_rim_price": None,
        "rim_difference_percent": None,
        "cup_depth_percent": None,
        "cup_age_months": None, "cup_age_years": None,
        "candidate_age_months": None,  # alias of cup_age_months (spec naming)
        "recovery_percent": None,
        "recovery_from_bottom_percent": None,  # alias of recovery_percent (spec naming)
        "potential_breakout_level": None,
        "breakout_level": None,  # alias of potential_breakout_level (spec naming)
        "latest_monthly_close": None,
        "distance_to_breakout_percent": None,
        "current_distance_to_breakout_percent": None,  # alias (spec naming)
        "breakout_date": None, "breakout_price": None, "breakout_percent": None,
        "breakout_volume": None, "average_monthly_volume": None, "volume_ratio": None,
        "handle_status": "NOT_FORMED",
        "handle_start_date": None, "handle_end_date": None, "handle_low_price": None,
        "history_years_available": None,
        "invalidation_reason": "insufficient_history",
        "cup_type": None, "bottom_duration_months": None, "recovery_duration_months": None,
        "rejection_reason": "insufficient_history",  # alias of invalidation_reason (spec naming)
        "trend_before_cup": None, "trend_start_date": None, "trend_start_price": None,
        "cup_duration_months": None,  # alias of cup_age_months (spec naming)
        "handle_present": False,
    }

    if daily_ohlcv is None or daily_ohlcv.empty:
        return result

    monthly = to_monthly(daily_ohlcv)
    n = len(monthly)
    if n:
        span_days = (daily_ohlcv.index.max() - daily_ohlcv.index.min()).days
        result["history_years_available"] = round(span_days / 365.25, 2)

    if n < max(6, config.min_cup_months + 1):
        return result  # INSUFFICIENT_HISTORY — not enough completed monthly bars to even attempt a cup

    b_idx = n - 1
    latest_close = float(monthly["close"].iloc[b_idx])
    result["latest_monthly_close"] = latest_close

    structure, structure_rejection_reason = _find_cup_structure(monthly, config)
    if structure is None:
        result["status"] = STATUS_NO_SIGNAL
        result["invalidation_reason"] = structure_rejection_reason or "no_valid_cup_structure_found"
        result["rejection_reason"] = result["invalidation_reason"]
        return result

    left_rim_price = structure["left_rim_price"]
    cup_low_price = structure["cup_low_price"]
    cup_low_idx = structure["cup_low_idx"]
    left_rim_idx = structure["left_rim_idx"]
    breakout_level = left_rim_price  # the validated resistance IS the left rim — no arbitrary percentage

    recovery_range = left_rim_price - cup_low_price
    recovery_pct = ((latest_close - cup_low_price) / recovery_range * 100.0) if recovery_range > 0 else 0.0

    right_rim_idx, right_rim_price = _right_rim(monthly, cup_low_idx, b_idx)
    rim_difference_pct = (left_rim_price - right_rim_price) / left_rim_price * 100.0 if left_rim_price > 0 else 0.0

    cup_age_months = b_idx - left_rim_idx
    result.update({
        "left_rim_date": structure["left_rim_date"].isoformat(),
        "left_rim_price": left_rim_price,
        "cup_low_date": structure["cup_low_date"].isoformat(),
        "cup_low_price": cup_low_price,
        "cup_bottom_date": structure["cup_low_date"].isoformat(),
        "cup_bottom_price": cup_low_price,
        "right_rim_date": monthly.index[right_rim_idx].isoformat(),
        "right_rim_price": round(right_rim_price, 2),
        "rim_difference_percent": round(rim_difference_pct, 2),
        "cup_depth_percent": round(structure["depth_pct"], 2),
        "cup_age_months": cup_age_months,
        "cup_age_years": round(cup_age_months / 12.0, 2),
        "candidate_age_months": cup_age_months,
        "recovery_percent": round(recovery_pct, 2),
        "recovery_from_bottom_percent": round(recovery_pct, 2),
        "potential_breakout_level": breakout_level,
        "breakout_level": breakout_level,
        "invalidation_reason": None,
        "rejection_reason": None,
        "cup_type": structure["cup_type"],
        "bottom_duration_months": structure["bottom_duration_months"],
        "recovery_duration_months": b_idx - cup_low_idx if structure["recovery_duration_months"] is None else structure["recovery_duration_months"],
        "trend_before_cup": "UPTREND" if structure["trend_start_date"] is not None else None,
        "trend_start_date": structure["trend_start_date"].isoformat() if structure["trend_start_date"] is not None else None,
        "trend_start_price": structure["trend_start_price"],
        "cup_duration_months": cup_age_months,
    })

    distance_pct = (breakout_level - latest_close) / breakout_level * 100.0
    result["distance_to_breakout_percent"] = round(distance_pct, 2)
    result["current_distance_to_breakout_percent"] = round(distance_pct, 2)

    # First COMPLETED month, after the cup low, whose close crossed above the
    # breakout level — never uses the in-progress current month.
    closes_after_low = monthly["close"].iloc[cup_low_idx + 1 :]
    breakout_idx: int | None = None
    for offset, close in enumerate(closes_after_low):
        if close > breakout_level:
            breakout_idx = cup_low_idx + 1 + offset
            break
    # 2026-12-14 (owner, MAHABANK): a breakout that failed (a later month closed more than failed_breakout_pullback_pct
    # below the rim) and was then CLOSED above the rim again is a fresh breakout - the months in between were the
    # handle. The breakout counts from the latest re-break (Jun-2026 close 91.44 above 86.83, Jul 79.33, Nov 98.90).
    # Only when the FIRST break is itself recent (<= recent_breakout_months): a break long ago that then ran up and
    # fell back (ICICIBANK Jun-2025 break, Apr-2026 dip, Jun-2026 retake) is an uptrend, not a cup.
    if breakout_idx is not None and b_idx - breakout_idx <= config.recent_breakout_months:
        failed_below = breakout_level * (1 - config.failed_breakout_pullback_pct / 100.0)
        closes_all = monthly["close"]
        j = breakout_idx + 1
        while j <= b_idx:
            if float(closes_all.iloc[j]) < failed_below:
                k = next((x for x in range(j + 1, b_idx + 1) if float(closes_all.iloc[x]) > breakout_level), None)
                if k is None:
                    break  # failed and never re-broken: detect_cup reports it as a failed breakout
                breakout_idx = k
                j = k + 1
                continue
            j += 1

    # Today's still-forming month, used both by the stale-breakout "live
    # relapse" guard just below and by the BREAKOUT_FORMING check further
    # down — computed once, informational only (never used to set
    # BREAKOUT_CONFIRMED; see module docstring / no-lookahead).
    current_month_daily = daily_ohlcv[
        (daily_ohlcv.index.year == now.year) & (daily_ohlcv.index.month == now.month)
    ]
    live_price = float(current_month_daily["close"].iloc[-1]) if not current_month_daily.empty else latest_close

    if breakout_idx is not None:
        months_since = b_idx - breakout_idx
        breakout_price = float(monthly["close"].iloc[breakout_idx])
        breakout_pct = (breakout_price - breakout_level) / breakout_level * 100.0
        avg_vol = float(monthly["volume"].iloc[max(0, breakout_idx - 12) : breakout_idx].mean()) if breakout_idx > 0 else None
        breakout_vol = float(monthly["volume"].iloc[breakout_idx]) if "volume" in monthly.columns else None
        result.update({
            "breakout_date": monthly.index[breakout_idx].isoformat(),
            "breakout_price": breakout_price,
            "breakout_percent": round(breakout_pct, 2),
            "breakout_volume": breakout_vol,
            "average_monthly_volume": avg_vol,
            "volume_ratio": round(breakout_vol / avg_vol, 2) if avg_vol else None,
        })
        handle = _handle_details(monthly, breakout_idx, breakout_price, config)
        result.update({
            "handle_status": handle["status"],
            "handle_start_date": handle["start_date"],
            "handle_end_date": handle["end_date"],
            "handle_low_price": handle["low_price"],
            "handle_present": handle["status"] != "NOT_FORMED",
        })

        if months_since == 0:
            result["status"] = STATUS_BREAKOUT_CONFIRMED
            return result
        # 2026-12-14 (owner): RECENT_BREAKOUT only while price is still ABOVE the level - the last completed month
        # and today's price. Fallen back below = a re-test, judged by the NEAR_BREAKOUT/EARLY_CUP checks below.
        if 0 < months_since <= config.recent_breakout_months:
            if latest_close > breakout_level and live_price > breakout_level:
                result["status"] = STATUS_RECENT_BREAKOUT
                return result
        # A recent break that is back below the level falls through to the re-test checks below.
        if months_since > config.recent_breakout_months:
            # A stale (>recent_breakout_months old) breakout. If price is still
            # ABOVE that old level, this setup already played out long ago —
            # the old rim is no longer meaningful resistance, so it must NOT be
            # reported as EARLY_CUP/NEAR_BREAKOUT against it (real bug, found
            # live on ACE 2026-09-23: a breakout from ~4 years ago with price
            # since running 4x past it was showing "EARLY_CUP" with a nonsense
            # -308% distance/965% recovery, because the code kept evaluating
            # everything below against the original, long-since-irrelevant
            # left rim). Only a genuine PULLBACK — price back at/below the old
            # level, actually re-testing it — is still actionable, so THAT case
            # alone is allowed to fall through to the NEAR_BREAKOUT/EARLY_CUP
            # checks below.
            # A stale breakout that ran far above the level afterwards (DMART, 2026-11-22: broke its Mar-2021 rim of
            # 3330 in Jun 2021, ran to 5900, then spent five years falling back) is a finished move, not a re-test -
            # whatever price does near that old level now is a downtrend, never "cup forming".
            post_breakout_high = float(monthly["high"].iloc[breakout_idx : b_idx + 1].max())
            if post_breakout_high > breakout_level * (1 + config.stale_breakout_max_run_pct / 100.0):
                result["status"] = STATUS_NO_SIGNAL
                result["invalidation_reason"] = "stale_breakout_already_ran_far_above"
                result["rejection_reason"] = result["invalidation_reason"]
                return result
            if latest_close > breakout_level:
                result["status"] = STATUS_NO_SIGNAL
                result["invalidation_reason"] = "stale_breakout_price_already_moved_away"
                result["rejection_reason"] = result["invalidation_reason"]
                return result

            # The completed-month pullback above is genuine, but a stale breakout
            # whose LIVE (still-forming) price has already surged back out well
            # beyond the old level isn't a fresh re-test either — it's the same
            # already-played-out move noisily resurfacing. Reuses near_breakout_pct
            # (no new config threshold) as "how far past the level still counts
            # as a tight, legitimate re-test".
            live_relapse_pct = (live_price - breakout_level) / breakout_level * 100.0
            if live_relapse_pct > config.near_breakout_pct:
                result["status"] = STATUS_NO_SIGNAL
                result["invalidation_reason"] = "stale_breakout_price_already_moved_away"
                result["rejection_reason"] = result["invalidation_reason"]
                return result

    # BREAKOUT_FORMING: today's still-forming month is already testing/above
    # the level, but no COMPLETED month has confirmed it yet. Informational
    # only — never sets BREAKOUT_CONFIRMED (see module docstring / no-lookahead).
    # Live finding, 2026-10-10 (AFFLE): breakout_level 1511.00, the latest
    # COMPLETED month closed exactly AT the level (0% distance), but the
    # still-forming current month had already traded up to 1930.60 (+27.8%)
    # — reported as BREAKOUT_FORMING as if it were a fresh, tight,
    # about-to-confirm breakout, when the move had actually already run far
    # away without any completed-candle confirmation. Only call it FORMING
    # while the live price is still within a reasonable (near_breakout_pct)
    # reach of the level; a bigger unconfirmed run is not an actionable
    # fresh candidate (same "don't show an already-broken-away cup as fresh"
    # rule as the stale-breakout relapse check above).
    if not current_month_daily.empty:
        live_high = float(current_month_daily["high"].max())
        if live_high >= breakout_level and latest_close <= breakout_level:
            live_overrun_pct = (live_price - breakout_level) / breakout_level * 100.0
            if live_overrun_pct <= config.near_breakout_pct:
                result["status"] = STATUS_BREAKOUT_FORMING
                return result
            result["status"] = STATUS_NO_SIGNAL
            result["invalidation_reason"] = "live_price_already_far_past_breakout"
            result["rejection_reason"] = result["invalidation_reason"]
            return result

    # Inverted cup / rounding-top: recovered toward the rim then rolled over
    # and is now falling materially, never having actually broken out (see
    # _is_failed_rollover_from_right_rim's docstring — CROPMTON, 2026-09-24).
    if _is_failed_rollover_from_right_rim(monthly, right_rim_idx, b_idx, right_rim_price, latest_close, config):
        result["status"] = STATUS_NO_SIGNAL
        result["invalidation_reason"] = "inverted_or_failed_cup_structure"
        result["rejection_reason"] = result["invalidation_reason"]
        return result

    # Right rim never actually got close to the left rim (see
    # CupConfig.max_rim_difference_pct docstring) — additive strictness on
    # top of (never a replacement for) the distance/recovery filters below.
    if rim_difference_pct > config.max_rim_difference_pct:
        result["status"] = STATUS_NO_SIGNAL
        result["invalidation_reason"] = "rim_mismatch_too_large"
        result["rejection_reason"] = result["invalidation_reason"]
        return result

    if latest_close < breakout_level and distance_pct <= config.near_breakout_pct:
        result["status"] = STATUS_NEAR_BREAKOUT
        return result

    # Still too far from its own resistance to count as an actionable cup
    # yet (still mostly in the decline leg, not a recovering "cup" shape) —
    # see max_distance_to_breakout_pct's docstring in cup_config.py.
    if distance_pct > config.max_distance_to_breakout_pct:
        result["status"] = STATUS_NO_SIGNAL
        result["invalidation_reason"] = "too_far_from_breakout_level"
        result["rejection_reason"] = result["invalidation_reason"]
        return result

    result["status"] = STATUS_EARLY_CUP
    return result


MIN_RIM_VS_HIGH = 0.70


def near_high(daily_ohlcv: pd.DataFrame, cup: dict[str, Any]) -> bool:
    """2026-12-05 (user: no cups forming down at the bottom): the breakout level must be at least 70% of the stock's
    highest price in the history scanned - a small cup after a long fall (e.g. 700 -> 150) is left out."""
    level = cup.get("breakout_level") or cup.get("potential_breakout_level")
    if not level or daily_ohlcv.empty:
        return True
    return float(level) >= MIN_RIM_VS_HIGH * float(daily_ohlcv["high"].max())
