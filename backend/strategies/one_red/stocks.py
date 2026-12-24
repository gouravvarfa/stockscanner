"""One Red on stocks (owner, 19 Dec 2026): daily, 1-hour and 15-minute candles. Backtest only, long only.

Rules (owner's, adapted from the NIFTY option version):
  * Setup: one or more green candles (close > open), then ONE red candle (close < open); its high and low are kept.
    A doji (close == open) neither adds to nor breaks the green run.
  * Entry: BUY when price trades above the red high: at red high + 1 tick, or at the open if a candle opens above it.
  * Stop: the red candle's low. A second red candle closing before the entry cancels the setup; a fresh green run is
    then needed. While a trade is open new setups are ignored; one position per stock.
  * Trail (R = entry - stop): when price reaches entry + 1.5R the stop moves to entry + 1.5R, then 2R, 3R, 4R ...
    There is no target; the trade ends only when the (trailed) stop is hit. Inside a candle the stop is assumed to be
    hit before the high (worst case), so a candle's high only moves the stop for the NEXT candle.
    On the entry candle the high is certainly after the entry (price first crossed the red high), so it may trail; the
    low is not, so only a close at or below the stop counts as a stop there (or any low after a gap-up open entry).
  * Intraday (15m / 1h): each day starts fresh; no setup or entry from a candle starting at or after 15:00; an open
    trade is squared off at the open of the 15:15 candle (or the day's last close). Daily: positional.
  * Size (portfolio step): qty = floor(1% of Rs 1 crore / (entry - stop)), capped by the capital not already in
    open positions; no compounding.
  * Costs: Indian equity charges (intraday MIS for 15m / 1h, delivery for daily) plus slippage on both sides.

Optional filters (each off by default): RSI(14) band at the red candle, red close above SMA(20), minimum stop as a %
of price, max entries per day (all stocks together), intraday time zones 09:30-11:30 and 13:30-15:15 for the entry.
Historical backtest only; nothing here places an order.
"""
from __future__ import annotations

import datetime as dt
import math
from dataclasses import asdict, dataclass, field

Bar = tuple  # (ts: datetime bar start, IST naive, o, h, l, c)

TICK = 0.05
LAST_SETUP = dt.time(15, 0)
SQUARE_OFF = dt.time(15, 15)
ZONES = ((dt.time(9, 30), dt.time(11, 30)), (dt.time(13, 30), dt.time(15, 15)))
STOP, TRAIL, TIME_EXIT, DATA_END, EMA_EXIT = "STOP", "TRAIL", "15:15 EXIT", "OPEN_AT_END", "EMA10"


def ladder(n: int) -> float:
    """Trail level n (0-based): 1.5R, 2R, 3R, 4R, ..."""
    return 1.5 if n == 0 else float(n + 1)


@dataclass
class Params:
    intraday: bool = True
    capital: float = 1e7
    risk_pct: float = 1.0
    slippage_pct: float = 0.05  # per side, % of price
    rsi_band: tuple[float, float] | None = None  # filter (a), e.g. (58, 65)
    above_sma20: bool = False  # filter (b)
    min_stop_pct: float = 0.0  # filter (c): (red high - red low) / red high, in %
    max_per_day: int | None = None  # filter (d), all stocks together
    time_zones: bool = False  # filter (e), intraday only
    # extra RSI rules of any timeframe (owner, 19 Dec 2026: "kisi bhi time frame me manualy rsi add kar sake ... multi
    # time frame"): (RSI value at each candle's close, low, high); all must hold at the red candle
    rsi_gates: list = field(default_factory=list)
    min_greens: int = 1  # green candles before the red (owner, 19 Dec 2026: "one green two green wala do option")
    # the 10-star way (owner, 2026-12-24, after the 2021-2026 scanner backtest): enter only on a candle that CLOSES above
    # the red high (at that close), and exit at the next open after a close below the 10-candle EMA instead of the
    # 1.5R / 2R / 3R trail; the red low stays the hard stop
    entry_close: bool = False
    exit_ema10: bool = False


@dataclass
class Trade:
    symbol: str
    setup_time: dt.datetime
    red_high: float
    red_low: float
    entry_time: dt.datetime
    entry: float  # price before slippage
    stop0: float
    exit_time: dt.datetime | None = None
    exit: float | None = None  # price before slippage
    reason: str = ""
    levels: int = 0  # trail levels reached
    qty: int = 0
    gross: float = 0.0  # on fill prices before charges, i.e. after slippage
    slippage: float = 0.0
    charges: dict = field(default_factory=dict)
    net: float = 0.0
    r: float = 0.0  # (exit - entry) / (entry - stop0), before costs

    def as_dict(self) -> dict:
        d = asdict(self)
        for k in ("setup_time", "entry_time", "exit_time"):
            d[k] = d[k].isoformat(timespec="minutes") if d[k] else None
        for k in ("red_high", "red_low", "entry", "stop0", "exit", "gross", "slippage", "net", "r"):
            if d[k] is not None:
                d[k] = round(d[k], 2)
        d["charges"] = {k: round(v, 2) for k, v in d["charges"].items()}
        return d


# ---- indicators -------------------------------------------------------------------------------------------------

def rsi14(closes: list[float]) -> list[float | None]:
    """Wilder RSI(14)."""
    out: list[float | None] = [None] * len(closes)
    if len(closes) < 15:
        return out
    gains = losses = 0.0
    for i in range(1, 15):
        ch = closes[i] - closes[i - 1]
        gains += max(ch, 0); losses += max(-ch, 0)
    ag, al = gains / 14, losses / 14
    out[14] = 100.0 if al == 0 else 100 - 100 / (1 + ag / al)
    for i in range(15, len(closes)):
        ch = closes[i] - closes[i - 1]
        ag = (ag * 13 + max(ch, 0)) / 14
        al = (al * 13 + max(-ch, 0)) / 14
        out[i] = 100.0 if al == 0 else 100 - 100 / (1 + ag / al)
    return out


def ema10(closes: list[float]) -> list[float]:
    out, e = [], None
    for c in closes:
        e = c if e is None else c * 2 / 11 + e * 9 / 11
        out.append(e)
    return out


def sma(closes: list[float], n: int = 20) -> list[float | None]:
    out: list[float | None] = [None] * len(closes)
    s = 0.0
    for i, c in enumerate(closes):
        s += c
        if i >= n:
            s -= closes[i - n]
        if i >= n - 1:
            out[i] = s / n
    return out


# ---- one stock --------------------------------------------------------------------------------------------------

def _color(o: float, c: float) -> int:
    return 1 if c > o else -1 if c < o else 0


def _in_zone(t: dt.time) -> bool:
    return any(a <= t <= b for a, b in ZONES)


def _close(t: Trade, ts: dt.datetime, price: float, reason: str) -> Trade:
    t.exit_time, t.exit, t.reason = ts, price, reason
    t.r = (price - t.entry) / (t.entry - t.stop0)
    return t


def _trail(t: Trade, high: float, stop: float) -> float:
    risk = t.entry - t.stop0
    while high >= t.entry + ladder(t.levels) * risk:
        stop = t.entry + ladder(t.levels) * risk
        t.levels += 1
    return stop


def run_stock(symbol: str, bars: list[Bar], p: Params) -> list[Trade]:
    """All trades of one stock (no size yet; see portfolio())."""
    closes = [b[4] for b in bars]
    rsi = rsi14(closes) if p.rsi_band else None
    ma = sma(closes) if p.above_sma20 else None
    ema = ema10(closes) if p.exit_ema10 else None
    ema_exit = False  # a close below the EMA: exit at the next candle's open
    trades: list[Trade] = []
    greens, setup, trade, stop = 0, None, None, 0.0
    day = None
    for i, (ts, o, h, l, c) in enumerate(bars):
        if p.intraday and ts.date() != day:
            day, greens, setup = ts.date(), 0, None
            if trade:  # data gap: the 15:15 candle was missing; close at the previous candle's close
                trades.append(_close(trade, bars[i - 1][0], bars[i - 1][4], TIME_EXIT)); trade = None
        col = _color(o, c)
        if trade:
            if p.intraday and ts.time() >= SQUARE_OFF:
                trades.append(_close(trade, ts, o, TIME_EXIT)); trade = None
            elif ema_exit:
                trades.append(_close(trade, ts, o, EMA_EXIT)); trade = None
            elif l <= stop:
                trades.append(_close(trade, ts, min(o, stop), TRAIL if trade.levels else STOP)); trade = None
            elif p.exit_ema10:
                ema_exit = c < ema[i]
            else:
                stop = _trail(trade, h, stop)
            continue  # setups are ignored while a trade is open (and on the candle it closes)
        if setup:
            s_ts, hi, lo = setup
            if p.intraday and ts.time() >= LAST_SETUP:
                setup = None
            elif (c > hi) if p.entry_close else (h > hi):
                setup = None
                gap = o > hi
                entry = c if p.entry_close else o if gap else hi + TICK
                if p.intraday and p.time_zones and not _in_zone(ts.time()):
                    greens = 0
                    continue
                trade, stop = Trade(symbol, s_ts, hi, lo, ts, entry, lo), lo
                ema_exit = False
                if p.entry_close:  # bought at this close: nothing of this candle comes after the entry
                    ema_exit = p.exit_ema10 and c < ema[i]
                elif (gap and l <= stop) or c <= stop:
                    trades.append(_close(trade, ts, stop, STOP)); trade = None
                elif p.exit_ema10:
                    ema_exit = c < ema[i]
                else:
                    stop = _trail(trade, h, stop)
                greens = 0
                continue
            elif col < 0:
                setup, greens = None, 0  # cancelled: wait for a fresh green run
                continue
            else:
                continue
        if col > 0:
            greens += 1
        elif col < 0:
            ok = greens >= p.min_greens and (not p.intraday or ts.time() < LAST_SETUP)
            if ok and p.rsi_band:
                v = rsi[i]
                ok = v is not None and p.rsi_band[0] <= v <= p.rsi_band[1]
            for vals, lo, hi in p.rsi_gates if ok else ():
                v = vals[i]
                if v is None or not lo <= v <= hi:
                    ok = False
                    break
            if ok and p.above_sma20:
                ok = ma[i] is not None and c > ma[i]
            if ok and p.min_stop_pct:
                ok = (h - l) / h * 100 >= p.min_stop_pct
            if ok:
                setup = (ts, h, l)
            greens = 0
    if trade and bars:
        last = bars[-1]
        trades.append(_close(trade, last[0], last[4], TIME_EXIT if p.intraday else DATA_END))
    return trades


# ---- costs and the portfolio ------------------------------------------------------------------------------------

def charges(buy: float, sell: float, intraday: bool) -> dict:
    """Indian equity charges in rupees for one round trip (buy value, sell value). Discount-broker rates, Dec 2026."""
    turnover = buy + sell
    if intraday:
        brokerage = min(20.0, buy * 0.0003) + min(20.0, sell * 0.0003)
        stt = sell * 0.00025
        stamp = buy * 0.00003
        dp = 0.0
    else:
        brokerage = 0.0
        stt = turnover * 0.001
        stamp = buy * 0.00015
        dp = 15.34  # depository charge on the sell
    exchange = turnover * 0.0000297
    sebi = turnover * 0.000001
    gst = (brokerage + exchange + sebi + dp) * 0.18
    return {"brokerage": brokerage, "stt": stt, "exchange": exchange, "sebi": sebi, "stamp": stamp, "dp": dp, "gst": gst}


def portfolio(trades: list[Trade], p: Params) -> tuple[list[Trade], dict]:
    """Size every trade in time order on one pot of capital; returns (taken trades, skip counts)."""
    s = p.slippage_pct / 100
    risk_rs = p.capital * p.risk_pct / 100
    taken: list[Trade] = []
    open_pos: list[tuple[dt.datetime, float]] = []
    per_day: dict[dt.date, int] = {}
    skipped = {"capital": 0, "max_per_day": 0}
    for t in sorted(trades, key=lambda t: (t.entry_time, t.symbol)):
        if p.max_per_day and per_day.get(t.entry_time.date(), 0) >= p.max_per_day:
            skipped["max_per_day"] += 1
            continue
        open_pos = [(x, v) for x, v in open_pos if x > t.entry_time]
        fill_in = t.entry * (1 + s)
        avail = p.capital - sum(v for _, v in open_pos)
        qty = min(math.floor(risk_rs / (fill_in - t.stop0)), math.floor(max(avail, 0) / fill_in))
        if qty < 1:
            skipped["capital"] += 1
            continue
        fill_out = t.exit * (1 - s)
        t.qty = qty
        t.gross = (fill_out - fill_in) * qty
        t.slippage = (t.entry * s + t.exit * s) * qty
        t.charges = charges(fill_in * qty, fill_out * qty, p.intraday)
        t.net = t.gross - sum(t.charges.values())
        open_pos.append((t.exit_time, fill_in * qty))
        per_day[t.entry_time.date()] = per_day.get(t.entry_time.date(), 0) + 1
        taken.append(t)
    return taken, skipped


def summarize(trades: list[Trade]) -> dict:
    n = len(trades)
    eq = peak = dd = 0.0
    for t in sorted(trades, key=lambda t: t.exit_time):
        eq += t.net; peak = max(peak, eq); dd = max(dd, peak - eq)
    months: dict[str, float] = {}
    for t in trades:
        k = t.exit_time.strftime("%Y-%m")
        months[k] = months.get(k, 0.0) + t.net
    ch: dict[str, float] = {}
    for t in trades:
        for k, v in t.charges.items():
            ch[k] = ch.get(k, 0.0) + v
    total_charges = sum(ch.values())
    wins = sum(1 for t in trades if t.net > 0)
    return {
        "trades": n,
        "win_rate": round(wins / n * 100, 1) if n else None,
        "avg_r": round(sum(t.r for t in trades) / n, 2) if n else None,
        "trail_exits": sum(1 for t in trades if t.levels),
        # gross = price move at the ideal prices (before slippage and charges)
        "gross": round(sum(t.gross + t.slippage for t in trades)),
        "slippage": round(sum(t.slippage for t in trades)),
        "charges": round(total_charges),
        "charges_by_type": {k: round(v) for k, v in ch.items()},
        "net": round(sum(t.net for t in trades)),
        "max_drawdown": round(dd),
        "months_positive": sum(1 for v in months.values() if v > 0),
        "months": len(months),
    }


def by_stock(trades: list[Trade]) -> list[dict]:
    per: dict[str, list[Trade]] = {}
    for t in trades:
        per.setdefault(t.symbol, []).append(t)
    rows = [{"symbol": s, "trades": len(ts), "win_rate": round(sum(1 for t in ts if t.net > 0) / len(ts) * 100, 1),
             "net": round(sum(t.net for t in ts))} for s, ts in per.items()]
    return sorted(rows, key=lambda r: -r["net"])
