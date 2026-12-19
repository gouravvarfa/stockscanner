"""One Red backtest (owner, 17 Dec 2026). BUY only, NIFTY / BANKNIFTY index points, any timeframe.

Rules (owner's):
  * Setup: 2 or more green candles in a row (close > open), then ONE red candle (close < open). A doji (close == open)
    is neither: it does not add to the green run and does not break it.
  * Entry: BUY the moment price trades above the red candle's high (at the high, or at the open of a minute / candle that
    already opened above it). Later candles may trigger it too.
  * Cancel: ONLY when another red candle closes before the entry. A dip below the red low does NOT cancel it.
  * Stop = the red candle's low; target = entry + 2 x (entry - stop).
  * Size: risk % of capital per trade; lots = floor(risk / (risk points x lot size)), capped by margin (margin % of the
    contract value per lot must fit in the capital). A trade needing less than 1 lot is skipped.

Intraday timeframes (1-60 minutes) are built from real 1-minute candles and the trade is walked minute by minute, so
the order of entry, stop and target is exact; if one minute touches both stop and target the stop is counted. No new
entry after 15:00 and an open trade is closed at 15:15; a setup not triggered by 15:00 lapses; each day starts fresh.
Daily and weekly candles carry over days; on those the bar that triggers the entry is not checked for stop / target
(its order is unknown), the next bar is (a gap through the stop exits at that bar's open).
Slippage is taken on both sides; costs are index-futures costs. Historical backtest only; nothing places an order.
"""
from __future__ import annotations

import datetime as dt
import math
from dataclasses import asdict, dataclass

Bar = tuple  # (ts: datetime (bar start, IST naive), o, h, l, c)

INTRADAY_TFS = (1, 3, 5, 10, 15, 30, 60)
TIMEFRAMES = ("1m", "3m", "5m", "10m", "15m", "30m", "1h", "1d", "1w")
SESSION_OPEN = 9 * 60 + 15
LAST_ENTRY = dt.time(15, 0)
FORCE_EXIT = dt.time(15, 15)
TARGET, STOP, TIME_EXIT, DATA_END = "TARGET", "STOP_LOSS", "15:15 EXIT", "OPEN_AT_END"


def tf_minutes(tf: str) -> int | None:
    """'3m' -> 3, '1h' -> 60, '1d' / '1w' -> None."""
    if tf not in TIMEFRAMES:
        raise ValueError(f"timeframe must be one of {TIMEFRAMES}")
    return 60 if tf == "1h" else int(tf[:-1]) if tf.endswith("m") else None


@dataclass
class Params:
    lot_size: int = 30
    capital: float = 1e7
    risk_pct: float = 1.0
    slippage: float = 2.0
    margin_pct: float = 12.0
    min_greens: int = 2
    min_red_points: float = 0.0  # optional: ignore red candles smaller than this (not an owner rule; 0 = off)
    # optional: the red candle (bar) must pass this check to become a setup - RSI rules and filters of the stock
    # backtest page (owner, 19 Dec 2026: "isme bhi one red wagera add karo same tab"); None = every red candle counts
    gate: object = None


@dataclass
class Trade:
    setup_time: dt.datetime
    red_high: float
    red_low: float
    entry_time: dt.datetime
    entry: float
    stop: float
    target: float
    lots: int
    exit_time: dt.datetime | None = None
    exit: float | None = None
    reason: str = ""
    points: float = 0.0
    gross: float = 0.0
    costs: float = 0.0
    net: float = 0.0
    net_1lot: float = 0.0

    def as_dict(self) -> dict:
        d = asdict(self)
        for k in ("setup_time", "entry_time", "exit_time"):
            d[k] = d[k].isoformat(timespec="minutes") if d[k] else None
        for k in ("red_high", "red_low", "entry", "stop", "target", "exit", "points", "gross", "costs", "net", "net_1lot"):
            if d[k] is not None:
                d[k] = round(d[k], 2)
        return d


def costs(entry: float, exit_: float, qty: int) -> float:
    """Index-futures costs: brokerage Rs 20 x 2 + GST, exchange 0.00173% + GST, STT 0.02% on the sell, stamp 0.002% buy."""
    buy, sell = entry * qty, exit_ * qty
    return 40 * 1.18 + (buy + sell) * 0.0000173 * 1.18 + sell * 0.0002 + buy * 0.00002


def size(entry: float, stop: float, p: Params) -> int:
    risk_pts = entry - stop
    if risk_pts <= 0:
        return 0
    by_risk = math.floor(p.capital * p.risk_pct / 100 / (risk_pts * p.lot_size))
    by_margin = math.floor(p.capital / (p.margin_pct / 100 * entry * p.lot_size)) if p.margin_pct > 0 else by_risk
    return max(0, min(by_risk, by_margin))


def _close(t: Trade, when: dt.datetime, price: float, reason: str, p: Params) -> Trade:
    t.exit_time, t.exit, t.reason = when, price - p.slippage, reason
    t.points = t.exit - t.entry
    qty = t.lots * p.lot_size
    t.gross = t.points * qty
    t.costs = costs(t.entry, t.exit, qty)
    t.net = t.gross - t.costs
    t.net_1lot = t.points * p.lot_size - costs(t.entry, t.exit, p.lot_size)
    return t


def _color(o: float, c: float) -> int:
    return 1 if c > o else -1 if c < o else 0


def _agg(mins: list[Bar], start: dt.datetime) -> Bar:
    return (start, mins[0][1], max(m[2] for m in mins), min(m[3] for m in mins), mins[-1][4])


def buckets(day_mins: list[Bar], tf: int) -> list[tuple[Bar, list[Bar]]]:
    """One day's 1-minute candles -> [(tf candle, its minutes)], candles anchored at 09:15."""
    groups: dict[int, list[Bar]] = {}
    for m in day_mins:
        idx = (m[0].hour * 60 + m[0].minute - SESSION_OPEN) // tf
        if idx >= 0:
            groups.setdefault(idx, []).append(m)
    out = []
    for idx in sorted(groups):
        start_min = SESSION_OPEN + idx * tf
        start = dt.datetime.combine(groups[idx][0][0].date(), dt.time(start_min // 60, start_min % 60))
        out.append((_agg(groups[idx], start), groups[idx]))
    return out


def run_intraday(minutes: list[Bar], tf: int, p: Params) -> tuple[list[Trade], int]:
    """Walk 1-minute candles grouped into `tf`-minute candles. Returns (trades, setups skipped for size < 1 lot)."""
    trades: list[Trade] = []
    skipped = 0
    by_day: dict[dt.date, list[Bar]] = {}
    for m in minutes:
        by_day.setdefault(m[0].date(), []).append(m)
    for day in sorted(by_day):
        mins = by_day[day]
        greens, setup, trade = 0, None, None
        for bar, inside in buckets(mins, tf):
            if trade:
                for m in inside:
                    if m[0].time() >= FORCE_EXIT:
                        trade = _close(trade, m[0], m[1], TIME_EXIT, p); break
                    if m[3] <= trade.stop:
                        trade = _close(trade, m[0], min(m[1], trade.stop), STOP, p); break
                    if m[2] >= trade.target:
                        trade = _close(trade, m[0], max(m[1], trade.target), TARGET, p); break
                if trade.exit is not None:
                    trades.append(trade); trade = None
            elif setup:
                s_time, hi, lo = setup
                for i, m in enumerate(inside):
                    if m[0].time() > LAST_ENTRY:
                        setup = None; break
                    if m[2] > hi:
                        entry = max(hi, m[1]) + p.slippage
                        lots = size(entry, lo, p)
                        setup = None
                        if lots < 1:
                            skipped += 1; break
                        risk = entry - lo
                        trade = Trade(s_time, hi, lo, m[0], entry, lo, entry + 2 * risk, lots)
                        # the entry minute itself: only a close below the stop is certain to be after the entry
                        if m[4] <= lo:
                            trade = _close(trade, m[0], m[4], STOP, p)
                        else:
                            for m2 in inside[i + 1:]:
                                if m2[0].time() >= FORCE_EXIT:
                                    trade = _close(trade, m2[0], m2[1], TIME_EXIT, p); break
                                if m2[3] <= trade.stop:
                                    trade = _close(trade, m2[0], min(m2[1], trade.stop), STOP, p); break
                                if m2[2] >= trade.target:
                                    trade = _close(trade, m2[0], max(m2[1], trade.target), TARGET, p); break
                        if trade.exit is not None:
                            trades.append(trade); trade = None
                        break
                if setup and _color(bar[1], bar[4]) < 0:
                    setup = None  # another red closed before the entry: cancelled (it may start a new setup below)
            col = _color(bar[1], bar[4])
            if trade is None and setup is None:
                if col > 0:
                    greens += 1
                elif col < 0:
                    if (greens >= p.min_greens and bar[0].time() < LAST_ENTRY and bar[2] - bar[3] >= p.min_red_points
                            and (p.gate is None or p.gate(bar))):
                        setup = (bar[0], bar[2], bar[3])
                    greens = 0
            elif col < 0:
                greens = 0
        if trade:  # data ended inside the session (should not happen with full days)
            last = mins[-1]
            trades.append(_close(trade, last[0], last[4], TIME_EXIT, p))
    return trades, skipped


def weekly(daily: list[Bar]) -> list[Bar]:
    """Daily candles -> weekly (ISO week), each starting at its first trading day."""
    weeks: dict[tuple[int, int], list[Bar]] = {}
    for b in daily:
        weeks.setdefault(tuple(b[0].isocalendar()[:2]), []).append(b)
    return [_agg(w, w[0][0]) for _, w in sorted(weeks.items())]


def run_bars(bars: list[Bar], p: Params) -> tuple[list[Trade], int]:
    """Daily / weekly candles: positions carry over; no time-of-day rules."""
    trades: list[Trade] = []
    skipped = 0
    greens, setup, trade = 0, None, None
    for bar in bars:
        ts, o, h, l, c = bar
        if trade:
            if l <= trade.stop:
                trade = _close(trade, ts, min(o, trade.stop), STOP, p)
            elif h >= trade.target:
                trade = _close(trade, ts, max(o, trade.target), TARGET, p)
            if trade.exit is not None:
                trades.append(trade); trade = None
        elif setup:
            s_time, hi, lo = setup
            if h > hi:
                entry = max(hi, o) + p.slippage
                lots = size(entry, lo, p)
                setup = None
                if lots < 1:
                    skipped += 1
                else:
                    trade = Trade(s_time, hi, lo, ts, entry, lo, entry + 2 * (entry - lo), lots)
            elif _color(o, c) < 0:
                setup = None
        col = _color(o, c)
        if trade is None and setup is None:
            if col > 0:
                greens += 1
            elif col < 0:
                if greens >= p.min_greens and h - l >= p.min_red_points and (p.gate is None or p.gate(bar)):
                    setup = (ts, h, l)
                greens = 0
        elif col < 0:
            greens = 0
    if trade and bars:
        trades.append(_close(trade, bars[-1][0], bars[-1][4], DATA_END, p))
    return trades, skipped


def summarize(trades: list[Trade]) -> dict:
    n = len(trades)
    wins = sum(1 for t in trades if t.net > 0)
    eq = peak = dd = 0.0
    pts = ppeak = pdd = 0.0
    for t in trades:
        eq += t.net; peak = max(peak, eq); dd = max(dd, peak - eq)
        pts += t.points; ppeak = max(ppeak, pts); pdd = max(pdd, ppeak - pts)
    return {
        "trades": n, "wins": wins, "losses": n - wins,
        "win_rate": round(wins / n * 100, 1) if n else None,
        "targets": sum(1 for t in trades if t.reason == TARGET),
        "stops": sum(1 for t in trades if t.reason == STOP),
        "time_exits": sum(1 for t in trades if t.reason in (TIME_EXIT, DATA_END)),
        "points": round(sum(t.points for t in trades), 1),
        "avg_points": round(sum(t.points for t in trades) / n, 1) if n else None,
        "gross": round(sum(t.gross for t in trades)),
        "costs": round(sum(t.costs for t in trades)),
        "net": round(sum(t.net for t in trades)),
        "net_1lot": round(sum(t.net_1lot for t in trades)),
        "max_drawdown": round(dd),
        "max_drawdown_points": round(pdd, 1),
        "avg_lots": round(sum(t.lots for t in trades) / n, 1) if n else None,
    }


def by_year(trades: list[Trade]) -> list[dict]:
    years: dict[int, list[Trade]] = {}
    for t in trades:
        years.setdefault(t.entry_time.year, []).append(t)
    out = []
    for y in sorted(years):
        s = summarize(years[y])
        out.append({"year": y, **{k: s[k] for k in ("trades", "win_rate", "points", "net", "net_1lot", "max_drawdown")}})
    return out


def run(tf: str, data: list[Bar], p: Params) -> tuple[list[Trade], int]:
    """`data` = 1-minute candles for intraday timeframes, daily candles for 1d / 1w."""
    mins = tf_minutes(tf)
    if mins is not None:
        return run_intraday(data, mins, p)
    return run_bars(weekly(data) if tf == "1w" else data, p)
