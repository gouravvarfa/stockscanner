"""One Red scanner from end-of-day data (owner, 19 Dec 2026: "scanner me one red lao jaise ki bhot acha badi rally chal
rahi ho or fir one red aaye ... jaise abhi sunpharma hai ... pollymed ... wockpharma").

Every NSE stock, daily candles (NSE bhavcopy, split / bonus adjusted):

  * Rally = the green candles in a row just before a candle (a doji neither counts nor breaks the run), how many, and
    how far price went: from the lowest low of the run to its highest high.
  * One Red = the first red candle after such a rally. Entry above its high (+ 5 paise), stop at its low - the same
    One Red rules as the backtest. The setup stays listed while it waits: until a later candle trades above the red
    high (then "Triggered" on that day) or another red closes first (then it is dropped).
  * Watch = a rally still running (today green), no red yet - it moves to One Red the day a red candle comes.

Only liquid stocks: average traded value of the last 20 days at least MIN_TURNOVER and price at least MIN_PRICE. The
file keeps every rally of MIN_GREENS greens and MIN_MOVE % or more; the page filters for a bigger rally.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
from pathlib import Path

import pandas as pd

logger = logging.getLogger(__name__)

MIN_GREENS = 3
MIN_MOVE = 6.0  # % from the run's lowest low to its highest high
MIN_TURNOVER = 5e7  # Rs 5 crore a day (20-day average)
MIN_PRICE = 20.0
LOOKBACK = 6
# Support One Red (owner, 2026-12-23, with Polycab daily of Nov 2024): after a short bounce of 2+ greens and 3 %+, a red
# candle at RSI 40 support (RSI 38-46) sitting on the 20-day average (low within 1 % above it or below, close no more
# than 3 % under it) counts too - the start of a new up-move rather than a pause in an old one.
SUPPORT_GREENS = 2
SUPPORT_MOVE = 3.0  # a red candle up to this many sessions old can still be waiting for its entry
TICK = 0.05


def _rsi14(closes: list[float]) -> list[float | None]:
    out: list[float | None] = [None] * len(closes)
    if len(closes) < 15:
        return out
    g = sum(max(closes[i] - closes[i - 1], 0) for i in range(1, 15)) / 14
    lo = sum(max(closes[i - 1] - closes[i], 0) for i in range(1, 15)) / 14
    out[14] = 100.0 if lo == 0 else 100 - 100 / (1 + g / lo)
    for i in range(15, len(closes)):
        ch = closes[i] - closes[i - 1]
        g, lo = (g * 13 + max(ch, 0)) / 14, (lo * 13 + max(-ch, 0)) / 14
        out[i] = 100.0 if lo == 0 else 100 - 100 / (1 + g / lo)
    return out


def rally_before(o: list[float], h: list[float], l: list[float], c: list[float], i: int) -> tuple[int, int, float]:
    """The green run that ends just before candle i: (greens, index of its first candle, move %). Dojis are skipped."""
    greens, j, start = 0, i - 1, i
    while j >= 0 and c[j] >= o[j]:
        if c[j] > o[j]:
            greens += 1
        start = j
        j -= 1
    if greens == 0:
        return 0, i, 0.0
    low = min(l[start:i])
    high = max(h[start:i])
    return greens, start, (high / low - 1) * 100 if low > 0 else 0.0


def find_red(o: list[float], h: list[float], l: list[float], c: list[float], dates: list[str], rsi: list[float | None],
             min_move: float, lookback: int, support=None) -> dict | None:
    """The live One Red setup on these candles (new / waiting / triggered on the last candle), or None."""
    one_red = None
    n = len(c)
    for k in range(n - 1, max(n - 1 - lookback, 15), -1):
        if not c[k] < o[k]:
            continue
        greens, start, move = rally_before(o, h, l, c, k)
        # a support One Red (owner, 2026-12-23, Polycab Nov 2024: "ese best e ane chahiye") needs only a short bounce
        sup = support is not None and greens >= SUPPORT_GREENS and move >= SUPPORT_MOVE and support(k)
        if not sup and (greens < MIN_GREENS or move < min_move):
            break  # the most recent red decides: an older one is cancelled by it
        status, trig = ("new" if k == n - 1 else "waiting"), None
        for j in range(k + 1, n):
            if h[j] > h[k]:
                trig = j
                break
            if c[j] < o[j]:
                status = "cancelled"
                break
        if status == "cancelled" or (trig is not None and trig != n - 1):
            break  # dropped, or its entry came on an earlier day
        if trig is not None:
            status = "triggered"
        entry, stop = h[k] + TICK, l[k]
        one_red = {"status": status, "red_date": dates[k], "sessions_ago": n - 1 - k,
                   "red": [round(o[k], 2), round(h[k], 2), round(l[k], 2), round(c[k], 2)],
                   "entry": round(entry, 2), "stop": round(stop, 2), "risk_pct": round((entry - stop) / entry * 100, 2),
                   "greens": greens, "rally_from": dates[start], "rally_pct": round(move, 1),
                   "rsi_at_red": None if rsi[k] is None else round(rsi[k], 1),
                   "triggered_on": dates[trig] if trig is not None else None, "support": sup}
        break

    return one_red


def adx14(h: list[float], l: list[float], c: list[float]) -> list[float | None]:
    """Wilder ADX(14)."""
    n = len(c)
    out: list[float | None] = [None] * n
    if n < 30:
        return out
    tr = pdm = ndm = 0.0
    dxs: list[float] = []
    adx = None
    for i in range(1, n):
        t = max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1]))
        up, dn = h[i] - h[i - 1], l[i - 1] - l[i]
        p_, m_ = (up if up > dn and up > 0 else 0.0), (dn if dn > up and dn > 0 else 0.0)
        if i <= 14:
            tr, pdm, ndm = tr + t, pdm + p_, ndm + m_
            if i < 14:
                continue
        else:
            tr, pdm, ndm = tr - tr / 14 + t, pdm - pdm / 14 + p_, ndm - ndm / 14 + m_
        pdi, ndi = (100 * pdm / tr, 100 * ndm / tr) if tr else (0.0, 0.0)
        dx = 100 * abs(pdi - ndi) / (pdi + ndi) if pdi + ndi else 0.0
        if adx is None:
            dxs.append(dx)
            if len(dxs) == 14:
                adx = sum(dxs) / 14
        else:
            adx = (adx * 13 + dx) / 14
        out[i] = adx
    return out


# 10 stars (owner, 2026-12-24, after the backtest of 2021-2026: "isko 10 * me karna or pichle 10 star wale se hata dena"):
# a fresh trend - ADX(14) under 20 at the red candle and the rally's volume at least 1.5x the 20 sessions before it.
# Best traded with an entry on a CLOSE above the red high and an exit on a close below the 10-day EMA (+0.33 R a
# trade over 719 trades, every year 2021-2026 flat or better, against +0.01 R for all One Reds).
FRESH_ADX = 20.0
FRESH_VOL = 1.5


def rally_volume(v: list[float], start: int, k: int) -> float | None:
    """Average volume of the rally candles (start .. k-1) over the average of the 20 sessions before it."""
    if start < 20 or k <= start:
        return None
    base = sum(v[start - 20:start]) / 20
    return (sum(v[start:k]) / (k - start)) / base if base > 0 else None


def grade(o: list[float], h: list[float], l: list[float], c: list[float], k: int, start: int) -> str:
    """How good the trend behind a daily rally is (owner, 2026-12-23, on VBL vs Laurus Labs: "ese one red nhi chahiye ...
    early tren me hai consolidate karne ke bad high todne ke bad ... wah 7 star mana jayega", then "all time high par aye
    toh 10 star"). k = the red (or last) candle, start = the rally's first candle; the full daily history is passed.

      "ath"   the rally closed above the all-time high of everything before it (at least a year of history) - the
              old 10 stars, now shown as "All-time high" (scan_stock sets "10" for a fresh trend, see FRESH_ADX)
      "7"     early trend: a 60-session base no wider than 30 %, its high also the 120-session high, the rally closed
              above it, and price is still within 15 % of that base high
      "support" (set by scan_stock) a support One Red: RSI 40 support on the 20-day average
      "side"  choppy (owner, 2026-12-23: "bus choppy wale hatane ko bola tha"): the rally made no new 120-session high
              and price is below the 200-day average - a bounce inside a sideways / falling stock like VBL; the page and
              the live alerts leave it out unless the rally is 10 % or more
      "trend" everything else (the One Red list as before)"""
    if start < 130 or k < 200:
        return "trend"  # too little history to judge
    cmax = max(c[start:k + 1])
    if start >= 250 and cmax > max(h[:start]):
        return "ath"
    bh, bl = max(h[start - 60:start]), min(l[start - 60:start])
    if bl > 0 and (bh / bl - 1) * 100 <= 30 and bh >= max(h[start - 120:start]) * 0.99 and cmax > bh and c[k] <= bh * 1.15:
        return "7"
    s200 = sum(c[k - 199:k + 1]) / 200
    return "side" if max(h[start:k + 1]) < max(h[start - 120:start]) and c[k] < s200 else "trend"


def near(l: list[float], c: list[float], k: int, rsi: float | None, g: str) -> list[str]:
    """What the red candle sits near (owner, 2026-12-23, with the four categories "RSI at 40 support / price support",
    "after breakout", "RSI at 60 support", "at 20 moving average": "iske aas pass ho toh or best rahe"):
    "rsi40" RSI(14) 38-46 at the red, "rsi60" RSI 56-64, "breakout" a 7 star or all-time-high grade, "ma20" the red candle's low
    reached the 20-day average (within 1 %) while it closed no more than 2 % below it."""
    out = []
    if rsi is not None and 38 <= rsi <= 46:
        out.append("rsi40")
    if g in ("7", "ath"):
        out.append("breakout")
    if rsi is not None and 56 <= rsi <= 64:
        out.append("rsi60")
    if k >= 19:
        ma = sum(c[k - 19:k + 1]) / 20
        if l[k] <= ma * 1.01 and c[k] >= ma * 0.98:
            out.append("ma20")
    return out


# Weekly and monthly One Red (owner, 19 Dec 2026: "one red weekly or monthly me bhi aye toh usse show karna or badi
# rally me hi"): the same rules on candles built from the daily bars, with a bigger minimum move.
HIGHER = {"1w": {"period": "W-FRI", "min_move": 12.0, "lookback": 3},
          "1M": {"period": "M", "min_move": 20.0, "lookback": 2}}


def higher_bars(df: pd.DataFrame, period: str) -> pd.DataFrame:
    """Weekly / monthly candles from daily bars, each dated by its last trading day."""
    g = df.groupby(df.index.to_period(period))
    out = pd.DataFrame({"open": g["open"].first(), "high": g["high"].max(), "low": g["low"].min(),
                        "close": g["close"].last(), "volume": g["volume"].sum()})
    out.index = pd.DatetimeIndex(g.apply(lambda x: x.index[-1]).values)
    return out


def scan_higher(sym: str, df: pd.DataFrame, last_day: pd.Timestamp) -> list[dict]:
    """One Red rows on weekly and monthly candles for one liquid stock."""
    if df is None or len(df) < 60 or df.index[-1] != last_day:
        return []
    c_d, v_d = df["close"].astype(float).iloc[-20:], df["volume"].fillna(0).astype(float).iloc[-20:]
    turnover = float((c_d * v_d).sum() / 20)
    if turnover < MIN_TURNOVER or c_d.iloc[-1] < MIN_PRICE:
        return []
    rows = []
    for tf, cfg in HIGHER.items():
        bars = higher_bars(df.iloc[-1600:], cfg["period"])
        if len(bars) < 20:
            continue
        o, h, l, c = (bars[k].astype(float).tolist() for k in ("open", "high", "low", "close"))
        dates = [ts.date().isoformat() for ts in bars.index]
        rsi = _rsi14(c)
        found = find_red(o, h, l, c, dates, rsi, cfg["min_move"], cfg["lookback"])
        if found:
            found.pop("support", None)
        if found:
            rows.append({"symbol": sym, "close": round(c[-1], 2), "change_pct": round((c[-1] / c[-2] - 1) * 100, 2),
                         "rsi": None if rsi[-1] is None else round(rsi[-1], 1), "above_sma20": None,
                         "rise_20d_pct": None, "turnover_cr": round(turnover / 1e7, 1), "tf": tf, **found})
    return rows


def watch_higher(sym: str, df: pd.DataFrame, last_day: pd.Timestamp) -> list[dict]:
    """Weekly / monthly rallies that a red candle of the current (or next) period would turn into a One Red - for the
    live list (owner, 2026-12-21: "isme weekly or monthly bhi add karna"). "cur" = the period of the last day, still
    open: the rally before it and its open / high / low so far; "nxt" = the rally up to and including that period, for
    a new period starting on the next session."""
    if df is None or len(df) < 60 or df.index[-1] != last_day:
        return []
    c_d, v_d = df["close"].astype(float).iloc[-20:], df["volume"].fillna(0).astype(float).iloc[-20:]
    turnover = float((c_d * v_d).sum() / 20)
    if turnover < MIN_TURNOVER or c_d.iloc[-1] < MIN_PRICE:
        return []
    out = []
    for tf, cfg in HIGHER.items():
        bars = higher_bars(df.iloc[-1600:], cfg["period"])
        if len(bars) < 20:
            continue
        o, h, l, c = (bars[k].astype(float).tolist() for k in ("open", "high", "low", "close"))
        n = len(c)
        row = {"symbol": sym, "tf": tf, "period": str(last_day.to_period(cfg["period"])), "turnover_cr": round(turnover / 1e7, 1)}
        g, st, mv = rally_before(o, h, l, c, n - 1)
        if g >= MIN_GREENS and mv >= cfg["min_move"]:
            row["cur"] = {"greens": g, "rally_pct": round(mv, 1), "rally_from": bars.index[st].date().isoformat(),
                          "open": round(o[-1], 2), "high": round(h[-1], 2), "low": round(l[-1], 2)}
        g, st, mv = rally_before(o, h, l, c, n)
        if g >= MIN_GREENS and mv >= cfg["min_move"]:
            row["nxt"] = {"greens": g, "rally_pct": round(mv, 1), "rally_from": bars.index[st].date().isoformat()}
        if "cur" in row or "nxt" in row:
            out.append(row)
    return out


def scan_stock(sym: str, df: pd.DataFrame, last_day: pd.Timestamp) -> tuple[dict | None, dict | None]:
    """(One Red row or None, Watch row or None) for one stock."""
    if df is None or len(df) < 30 or df.index[-1] != last_day:
        return None, None
    tail = df.iloc[-80:]
    o, h, l, c = (tail[k].astype(float).tolist() for k in ("open", "high", "low", "close"))
    v = tail["volume"].fillna(0).astype(float).tolist()
    n = len(c)
    turnover = sum(c[k] * v[k] for k in range(n - 20, n)) / 20
    if turnover < MIN_TURNOVER or c[-1] < MIN_PRICE:
        return None, None
    dates = [ts.date().isoformat() for ts in tail.index]
    rsi = _rsi14(c)
    sma20 = sum(c[-20:]) / 20
    low20 = min(l[-20:])
    common = {"symbol": sym, "close": round(c[-1], 2), "change_pct": round((c[-1] / c[-2] - 1) * 100, 2),
              "rsi": None if rsi[-1] is None else round(rsi[-1], 1), "above_sma20": c[-1] > sma20,
              "rise_20d_pct": round((c[-1] / low20 - 1) * 100, 1), "turnover_cr": round(turnover / 1e7, 1)}

    def support(k: int) -> bool:
        if k < 19 or rsi[k] is None or not 38 <= rsi[k] <= 46:
            return False
        ma = sum(c[k - 19:k + 1]) / 20
        return l[k] <= ma * 1.01 and c[k] >= ma * 0.97

    found = find_red(o, h, l, c, dates, rsi, MIN_MOVE, LOOKBACK, support)
    one_red = {**common, "tf": "1d", **found} if found else None
    # the star grade needs the whole history (all-time high, 200-day average)
    fo, fh, fl, fc = (df[k].astype(float).tolist() for k in ("open", "high", "low", "close"))
    fv = df["volume"].fillna(0).astype(float).tolist()
    off = len(fc) - n
    adx = adx14(fh, fl, fc)
    ema10 = df["close"].astype(float).ewm(span=10, adjust=False).mean().tolist()
    if one_red:
        k = off + n - 1 - one_red["sessions_ago"]
        st_k = rally_before(fo, fh, fl, fc, k)[1]
        one_red["grade"] = grade(fo, fh, fl, fc, k, st_k)
        fresh(one_red, adx[k], rally_volume(fv, st_k, k), ema10[k])
        one_red["near"] = near(fl, fc, k, rsi[n - 1 - one_red["sessions_ago"]], one_red["grade"])
        if one_red.pop("support") and one_red["grade"] in ("trend", "side"):
            one_red["grade"] = "support"  # RSI 40 + 20 MA: shown and ranked like a breakout, never hidden as sideways

    watch = None
    if c[-1] >= o[-1]:
        greens, start, move = rally_before(o, h, l, c, n)
        if greens >= MIN_GREENS and move >= MIN_MOVE:
            watch = {**common, "greens": greens, "rally_from": dates[start], "rally_pct": round(move, 1),
                     "day_high": round(h[-1], 2), "day_low": round(l[-1], 2),
                     "grade": grade(fo, fh, fl, fc, len(fc) - 1, off + start)}
            fresh(watch, adx[-1], rally_volume(fv, off + start, len(fc)), ema10[-1])
    return one_red, watch


def fresh(row: dict, adx: float | None, rvol: float | None, ema: float | None) -> None:
    """Add ADX, rally volume and the 10-day EMA to a row; a fresh trend becomes the 10-star grade."""
    row["adx"] = None if adx is None else round(adx, 1)
    row["rally_vol"] = None if rvol is None else round(rvol, 2)
    row["ema10"] = None if ema is None else round(ema, 2)
    # choppy stocks never get it (owner: "bus choppy wale hatane ko bola tha"), though the backtest did well on them too
    if adx is not None and rvol is not None and adx < FRESH_ADX and rvol >= FRESH_VOL and row.get("grade") != "side":
        row["grade"] = "10"


def leading_from_weekly(weekly: dict | None) -> tuple[list[dict], dict[str, list[str]]]:
    """Sectors in the 'Leading' quadrant of the Weekly Sectors report and their stocks (owner, 19 Dec 2026:
    "leading sector ke bhi lao")."""
    sectors, members = [], {}
    for x in (weekly or {}).get("sectors", []):
        if x.get("quadrant") != "Leading":
            continue
        sectors.append({"key": x["key"], "label": x["label"]})
        for st in x.get("stocks", []):
            members.setdefault(st["symbol"], []).append(x["label"])
    return sectors, members


def scan(store: dict[str, pd.DataFrame], sector_info: dict | None = None, weekly: dict | None = None) -> dict:
    last_day = max(df.index[-1] for df in store.values() if len(df))
    try:
        from backend.services.universe_loader import load_a_group_universe
        a_group = set(load_a_group_universe())
    except Exception:  # noqa: BLE001 - the flag is optional
        a_group = set()
    try:  # the project's NSE futures list (NSE_Futures_Stocks_*.xlsx), the same one the Top Bottom scanner uses
        from backend.services.instrument_classifier import load_futures_symbols
        fno = load_futures_symbols()
    except Exception:  # noqa: BLE001 - the flag is optional
        fno = frozenset()
    members = (sector_info or {}).get("members", {})
    leading, lead_members = leading_from_weekly(weekly)
    signals, watch, watch_hi = [], [], []
    for sym, df in store.items():
        try:
            row, w = scan_stock(sym, df, last_day)
            higher = scan_higher(sym, df, last_day)
            whi = watch_higher(sym, df, last_day)
        except Exception:  # noqa: BLE001 - one bad stock never stops the scan
            logger.exception("one red scan failed for %s", sym)
            continue
        for r, bucket in [(row, signals), (w, watch)] + [(x, signals) for x in higher] + [(x, watch_hi) for x in whi]:
            if r is not None:
                tags = members.get(sym, [])
                r["a_group"] = sym in a_group
                # owner, 19 Dec 2026: "f&o alag dikhenge or equity alag" - separate tabs on the page
                r["fno"] = sym in fno
                # owner, 19 Dec 2026: "strong sector" - the scanner page shows these first / only
                r["strong_sector"] = any(t["status"] == "strong" for t in tags)
                lead = lead_members.get(sym, [])
                r["leading_sector"] = bool(lead)
                labels = [t["label"] for t in tags if t["status"] == "strong"] + lead
                r["sector"] = ", ".join(dict.fromkeys(labels)) or None
                bucket.append(r)
    order = {"triggered": 0, "new": 1, "waiting": 2}
    stars = {"10": 0, "7": 1, "ath": 1, "support": 1, "trend": 2, "side": 3}
    tf_order = {"1M": 0, "1w": 1, "1d": 2}
    signals.sort(key=lambda r: (tf_order[r["tf"]], order[r["status"]], stars.get(r.get("grade"), 2), -len(r.get("near") or ()),
                                -r["rally_pct"]))
    watch.sort(key=lambda r: (stars.get(r.get("grade"), 2), -r["rally_pct"]))
    logger.info("one red scan: %d setups, %d rallies to watch", len(signals), len(watch))
    return {"data_as_of": last_day.date().isoformat(), "generated_at": dt.datetime.utcnow().isoformat() + "Z",
            "source": "NSE bhavcopy (end of day)",
            "rules": {"min_greens": MIN_GREENS, "min_move_pct": MIN_MOVE, "min_turnover_cr": MIN_TURNOVER / 1e7,
                      "min_price": MIN_PRICE, "lookback_sessions": LOOKBACK,
                      "higher": {tf: {"min_move_pct": x["min_move"], "lookback": x["lookback"]} for tf, x in HIGHER.items()}},
            "strong_sectors": [{"key": x["key"], "label": x["label"], "rsi": x["rsi"]}
                               for x in (sector_info or {}).get("sectors", []) if x["status"] == "strong"],
            "leading_sectors": leading,
            "signals": signals, "watch": watch,
            "watch_hi": [x for x in watch_hi if x["strong_sector"] or x["leading_sector"]]}


def write(out_dir: Path, store: dict[str, pd.DataFrame], sector_info: dict | None = None) -> dict:
    try:  # the Weekly Sectors report is written earlier in the same evening job
        weekly = json.loads((out_dir / "weekly.json").read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001 - leading sectors are optional
        weekly = None
    payload = scan(store, sector_info, weekly)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "one_red.json").write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    return payload
