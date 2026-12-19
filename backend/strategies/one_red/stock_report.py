"""One Red on stocks: the full report (owner, 19 Dec 2026) for 15-minute, 1-hour and daily candles.

Every timeframe is tested without a filter, with each filter alone and with all of them, on Rs 1 crore at 1% risk.
Per test: trades, win %, average R, gross, charges, net, max drawdown, months positive, the first half against the
second half of the period, the charges by type, and the best and worst stocks.
"""
from __future__ import annotations

import datetime as dt

from backend.strategies.one_red import stocks as s

MIN_STOP_PCT = {"15m": 0.4, "1h": 0.6, "1d": 2.0}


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


def hourly(bars15: list[s.Bar]) -> list[s.Bar]:
    """15-minute candles -> 1-hour candles anchored at 09:15 (09:15, 10:15 ... 14:15, 15:15)."""
    groups: dict[tuple[dt.date, int], list[s.Bar]] = {}
    for b in bars15:
        mins = b[0].hour * 60 + b[0].minute - (9 * 60 + 15)
        if mins >= 0:
            groups.setdefault((b[0].date(), mins // 60), []).append(b)
    out = []
    for (d, k), g in sorted(groups.items()):
        start = dt.datetime.combine(d, dt.time(9, 15)) + dt.timedelta(hours=k)
        out.append((start, g[0][1], max(x[2] for x in g), min(x[3] for x in g), g[-1][4]))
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
