"""One Red on stocks: the full report (owner, 19 Dec 2026) for 15-minute, 1-hour and daily candles.

Every timeframe is tested without a filter, with each filter alone and with all of them, on Rs 1 crore at 1% risk.
Per test: trades, win %, average R, gross, charges, net, max drawdown, months positive, the first half against the
second half of the period, the charges by type, and the best and worst stocks.
"""
from __future__ import annotations

import datetime as dt

from backend.strategies.one_red import stocks as s

MIN_STOP_PCT = {"5m": 0.3, "15m": 0.4, "30m": 0.5, "1h": 0.6, "1d": 2.0, "1w": 4.0}


FILTERS = ("rsi", "sma", "minstop", "max3", "zones")


def filter_opts(tf: str) -> dict[str, tuple[str, dict]]:
    """Each filter alone: key -> (label, Params fields). (e) is intraday only."""
    out = {
        "rsi": ("(a) RSI(14) 58-65 at the red candle", {"rsi_band": (58.0, 65.0)}),
        "sma": ("(b) Red candle above the 20 SMA", {"above_sma20": True}),
        "minstop": (f"(c) Stop at least {MIN_STOP_PCT[tf]}% of price", {"min_stop_pct": MIN_STOP_PCT[tf]}),
        "max3": ("(d) Max 3 trades a day", {"max_per_day": 3}),
    }
    if tf != "1d":
        out["zones"] = ("(e) Entries 09:30-11:30 and 13:30-15:15", {"time_zones": True})
    return out


def variants(tf: str) -> list[tuple[str, str, dict]]:
    """Every combination of the filters (owner, 19 Dec 2026: "filter alag alag option par aaye"): 32 intraday, 16 daily.
    Key = the chosen filters joined by '+' in FILTERS order, or 'none'."""
    f = filter_opts(tf)
    keys = [k for k in FILTERS if k in f]
    out = []
    for mask in range(1 << len(keys)):
        chosen = [k for i, k in enumerate(keys) if mask >> i & 1]
        opts: dict = {}
        for k in chosen:
            opts.update(f[k][1])
        label = " + ".join(f[k][0].split(") ")[0] + ")" for k in chosen) if len(chosen) > 1 else f[chosen[0]][0] if chosen else "No filter"
        out.append(("+".join(chosen) or "none", label, opts))
    return out


def resample(bars: list[s.Bar], minutes: int) -> list[s.Bar]:
    """Intraday candles -> `minutes` candles anchored at 09:15 (e.g. 30: 09:15, 09:45 ... 15:15)."""
    groups: dict[tuple[dt.date, int], list[s.Bar]] = {}
    for b in bars:
        mins = b[0].hour * 60 + b[0].minute - (9 * 60 + 15)
        if mins >= 0:
            groups.setdefault((b[0].date(), mins // minutes), []).append(b)
    out = []
    for (d, k), g in sorted(groups.items()):
        start = dt.datetime.combine(d, dt.time(9, 15)) + dt.timedelta(minutes=k * minutes)
        out.append((start, g[0][1], max(x[2] for x in g), min(x[3] for x in g), g[-1][4]))
    return out


def hourly(bars15: list[s.Bar]) -> list[s.Bar]:
    """15-minute candles -> 1-hour candles anchored at 09:15 (09:15, 10:15 ... 14:15, 15:15)."""
    return resample(bars15, 60)


# ---- timeframes ----------------------------------------------------------------------------------------------------

TF_MINUTES = {"5m": 5, "15m": 15, "30m": 30, "1h": 60}
TF_LABEL = {"5m": "5 minute", "15m": "15 minute", "30m": "30 minute", "1h": "1 hour", "1d": "Daily", "1w": "Weekly", "1M": "Monthly"}


def period_key(tf: str, ts: dt.datetime):
    """Which candle of timeframe `tf` the moment `ts` falls in."""
    if tf in TF_MINUTES:
        return ts.date(), (ts.hour * 60 + ts.minute - (9 * 60 + 15)) // TF_MINUTES[tf]
    if tf == "1d":
        return ts.date()
    if tf == "1w":
        return tuple(ts.isocalendar())[:2]
    return ts.year, ts.month  # 1M


def group_days(daily: list[s.Bar], tf: str) -> list[s.Bar]:
    """Daily candles -> weekly ('1w') or monthly ('1M') candles, stamped with their first day."""
    groups: dict = {}
    for b in daily:
        groups.setdefault(period_key(tf, b[0]), []).append(b)
    return [(g[0][0], g[0][1], max(x[2] for x in g), min(x[3] for x in g), g[-1][4]) for _, g in sorted(groups.items())]


def last_moment(tf: str, ts: dt.datetime) -> dt.datetime:
    """The last minute of the candle that starts at `ts` (its close is the price at that moment)."""
    if tf in TF_MINUTES:
        return ts + dt.timedelta(minutes=TF_MINUTES[tf] - 1)
    return ts.replace(hour=15, minute=29)  # daily / weekly / monthly candles: the day's close


def rsi_at(bars: list[s.Bar], tf: str, other: list[s.Bar], other_tf: str) -> list[float | None]:
    """RSI(14) of timeframe `other_tf`, as it stood at the close of each candle of `bars` (timeframe `tf`).

    The other timeframe's candle that is still forming uses this candle's close as its close, so a weekly RSI on a
    15-minute chart is the live weekly RSI at that moment - no look-ahead. Candles of the other timeframe before the
    current one are complete. None until 15 earlier candles exist, or where `other` has no data.
    """
    closes = [b[4] for b in other]
    index = {period_key(other_tf, b[0]): i for i, b in enumerate(other)}
    ag: list[float | None] = [None] * len(closes)
    al: list[float | None] = [None] * len(closes)
    if len(closes) >= 15:
        g = sum(max(closes[i] - closes[i - 1], 0) for i in range(1, 15)) / 14
        lo = sum(max(closes[i - 1] - closes[i], 0) for i in range(1, 15)) / 14
        ag[14], al[14] = g, lo
        for i in range(15, len(closes)):
            ch = closes[i] - closes[i - 1]
            g, lo = (g * 13 + max(ch, 0)) / 14, (lo * 13 + max(-ch, 0)) / 14
            ag[i], al[i] = g, lo
    out: list[float | None] = []
    for b in bars:
        k = index.get(period_key(other_tf, last_moment(tf, b[0])))
        if k is None or k < 15 or ag[k - 1] is None:
            out.append(None)
            continue
        ch = b[4] - closes[k - 1]
        g = (ag[k - 1] * 13 + max(ch, 0)) / 14
        lo = (al[k - 1] * 13 + max(-ch, 0)) / 14
        out.append(100.0 if lo == 0 else 100 - 100 / (1 + g / lo))
    return out


def adjust_splits(bars: list[s.Bar], limit: float = 0.25) -> list[s.Bar]:
    """Raw intraday candles: an overnight jump of more than 25% is taken as a split / bonus, and every earlier candle
    is scaled to the new price level (the strategy never holds overnight, but RSI and the 20 SMA span days)."""
    out = list(bars)
    for i in range(len(out) - 1, 0, -1):
        prev, cur = out[i - 1], out[i]
        if cur[0].date() != prev[0].date() and prev[4] > 0:
            f = cur[1] / prev[4]
            if abs(f - 1) > limit:
                out[:i] = [(b[0], b[1] * f, b[2] * f, b[3] * f, b[4] * f) for b in out[:i]]
    return out


def run_variant(data: dict[str, list[s.Bar]], tf: str, opts: dict) -> dict:
    p = s.Params(intraday=tf != "1d", **opts)
    raw: list[s.Trade] = []
    for sym, bars in data.items():
        raw += s.run_stock(sym, bars, p)
    taken, skipped = s.portfolio(raw, p)
    first = min(b[0][0] for b in data.values() if b)
    last = max(b[-1][0] for b in data.values() if b)
    mid = first + (last - first) / 2
    halves = []
    for name, part in (("First half", [t for t in taken if t.entry_time < mid]),
                       ("Second half", [t for t in taken if t.entry_time >= mid])):
        sm = s.summarize(part)
        halves.append({"half": name, **{k: sm[k] for k in ("trades", "win_rate", "avg_r", "net", "max_drawdown")}})
    stocks = s.by_stock(taken)
    return {
        **s.summarize(taken),
        "skipped": skipped,
        "signals": len(raw),
        "halves": halves,
        "split_date": mid.date().isoformat(),
        "best": stocks[:5],
        "worst": list(reversed(stocks[-5:])) if len(stocks) > 5 else [],
        "stocks": stocks,  # every stock (owner: "sare stocks par me check kar saku")
    }


def build(data_by_tf: dict[str, dict[str, list[s.Bar]]], universe_note: str) -> dict:
    out = {"generated_at": dt.datetime.now().isoformat(timespec="seconds"), "universe": universe_note,
           "capital": 1e7, "risk_pct": 1.0, "slippage_pct": s.Params().slippage_pct, "timeframes": []}
    for tf, data in data_by_tf.items():
        first = min(b[0][0] for b in data.values() if b)
        last = max(b[-1][0] for b in data.values() if b)
        rows = []
        for key, label, opts in variants(tf):
            rows.append({"key": key, "label": label, **run_variant(data, tf, opts)})
        out["timeframes"].append({"timeframe": tf, "from": first.date().isoformat(), "to": last.date().isoformat(),
                                  "stocks": len(data), "variants": rows,
                                  "filters": [{"key": k, "label": lbl} for k, (lbl, _) in filter_opts(tf).items()]})
    return out
