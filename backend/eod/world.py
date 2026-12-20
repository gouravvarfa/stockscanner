"""Market Weather - the top-down view (2026-12-20, owner: "pehle world market kya behave kar rahe hai, fir hamara
indices, fir sector, fir stocks ... hame rsi se hi pehchanna hai").

Every level is read with the same RSI(14):
  * World: each country's main index plus the macro drivers that matter for India (Dollar Index, US 10Y yield, crude,
    USD/INR, gold), daily closes from Yahoo Finance.
  * India: Nifty 50, Bank Nifty, Midcap 100, Smallcap 100, India VIX from NSE's own daily index files (raw_idx), and
    breadth = the share of liquid stocks whose RSI is strong / weak.
  * Sectors: every NSE sector index (raw_idx), with the Weekly Sectors quadrant.
  * Stocks: the top-down signals over every liquid NSE stock - BUY when the daily RSI crosses above STRONG while India
    is not Risk-off and the stock's sector is not weak; EXIT when it falls below WEAK. Grade = World + India + Sector
    (each +1 / 0 / -1): A at 2 or more, B at 1, C otherwise (owner: "bus wah top down ke liya karna hai").

RSI zones: >= STRONG is strong, <= WEAK is weak, in between is neutral. A market is "in India's favour" when it is
strong - or, for the inverse ones (dollar, US yield, crude, USD/INR, VIX), when it is weak. A level's verdict is
Risk-on / Risk-off when the favour count beats the against count by VERDICT_GAP, else Neutral. All on the weekly RSI
(the daily one is shown beside it).

Writes out/market.json and one chart file per market to out/candles/@<KEY>.json (same format as the stocks' files;
the '@' prefix keeps them apart from NSE symbols). A market whose download fails keeps its previous values and file.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
from pathlib import Path

import httpx
import pandas as pd

from backend.eod.one_red_scan import MIN_PRICE, MIN_TURNOVER, _rsi14

log = logging.getLogger(__name__)

STRONG = 60.0
WEAK = 40.0
VERDICT_GAP = 3  # world: favour - against needed for Risk-on (or against - favour for Risk-off)
INDIA_GAP = 2
BREADTH_GOOD = 40.0  # % of liquid stocks with a strong weekly RSI for breadth to count in favour
BREADTH_BAD = 20.0

# key, label, country / name, flag, region, Yahoo symbol, inverse (strong = bad for India), counted in the verdict
WORLD = [
    ("SPX", "S&P 500", "US", "🇺🇸", "America", "^GSPC", False, True),
    ("NDX", "Nasdaq 100", "US", "🇺🇸", "America", "^NDX", False, False),
    ("DJI", "Dow Jones", "US", "🇺🇸", "America", "^DJI", False, False),
    ("SHCOMP", "Shanghai Composite", "China", "🇨🇳", "Asia", "000001.SS", False, True),
    ("HSI", "Hang Seng", "Hong Kong", "🇭🇰", "Asia", "^HSI", False, True),
    ("NIKKEI", "Nikkei 225", "Japan", "🇯🇵", "Asia", "^N225", False, True),
    ("KOSPI", "KOSPI", "Korea", "🇰🇷", "Asia", "^KS11", False, True),
    ("TAIEX", "TAIEX", "Taiwan", "🇹🇼", "Asia", "^TWII", False, True),
    ("FTSE", "FTSE 100", "UK", "🇬🇧", "Europe", "^FTSE", False, True),
    ("DAX", "DAX", "Germany", "🇩🇪", "Europe", "^GDAXI", False, True),
    ("CAC", "CAC 40", "France", "🇫🇷", "Europe", "^FCHI", False, True),
    ("DXY", "Dollar Index", "Dollar", "💵", "Macro", "DX-Y.NYB", True, True),
    ("US10Y", "US 10Y yield", "US yield", "📈", "Macro", "^TNX", True, True),
    ("CRUDE", "Crude oil", "Crude", "🛢️", "Macro", "CL=F", True, True),
    ("USDINR", "USD/INR", "Rupee", "₹", "Macro", "INR=X", True, True),
    ("GOLD", "Gold", "Gold", "🥇", "Macro", "GC=F", False, False),
    ("SILVER", "Silver", "Silver", "🥈", "Macro", "SI=F", False, False),  # 2026-12-20 owner: "macro me bitcoin or silver"
    ("BTC", "Bitcoin", "Bitcoin", "₿", "Macro", "BTC-USD", False, False),
]
# India indices that NSE's files do not carry (owner: "india me sensex"): from Yahoo, shown but not counted - Sensex
# moves with the Nifty, counting both would count the same market twice
INDIA_YAHOO = [("SENSEX", "Sensex", "^BSESN")]
# key, label, NSE index name, inverse, counted (Nifty / Bank Nifty charts open live from Angel One, see LIVE_CHART)
INDIA = [
    ("NIFTY", "Nifty 50", "Nifty 50", False, True),
    ("BANKNIFTY", "Bank Nifty", "Nifty Bank", False, True),
    ("MIDCAP", "Midcap 100", "NIFTY Midcap 100", False, True),
    ("SMALLCAP", "Smallcap 100", "NIFTY Smallcap 100", False, True),
    ("VIX", "India VIX", "India VIX", True, True),
]
YAHOO = "https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range=10y&interval=1d"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
CANDLE_DAYS = 3 * 366
LIVE_CHART = {"NIFTY": "NIFTY", "BANKNIFTY": "BANKNIFTY"}  # Angel One index names: the chart opens live, not the EOD file
STOP_DAYS = 10  # signal stop: the lowest low of the last 10 sessions


def zone(r: float | None) -> str | None:
    if r is None:
        return None
    return "strong" if r >= STRONG else "weak" if r <= WEAK else "neutral"


def favour(r: float | None, inverse: bool) -> int:
    """+1 in India's favour, -1 against, 0 neutral / unknown."""
    z = zone(r)
    if z is None or z == "neutral":
        return 0
    good = (z == "strong") != inverse
    return 1 if good else -1


def verdict(scores: list[int], gap: int) -> str:
    f, a = scores.count(1), scores.count(-1)
    return "Risk-on" if f - a >= gap else "Risk-off" if a - f >= gap else "Neutral"


def _last(xs: list[float | None], back: int = 0) -> float | None:
    if len(xs) <= back:
        return None
    v = xs[-1 - back]
    return None if v is None else round(v, 1)


def resample(df: pd.DataFrame, rule: str) -> pd.DataFrame:
    return df.resample(rule).agg({"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}).dropna(subset=["close"])


def measure(df: pd.DataFrame) -> dict:
    """Close, 1d / 1w / 1m change and daily / weekly / monthly RSI (and last week's weekly RSI) of a daily frame."""
    c = df["close"].astype(float)
    wk = resample(df, "W-FRI")["close"].tolist()
    mo = resample(df, "MS")["close"].tolist()
    rd, rw, rm = _rsi14(c.tolist()), _rsi14(wk), _rsi14(mo)

    def chg(n: int) -> float | None:
        return round((c.iloc[-1] / c.iloc[-1 - n] - 1) * 100, 2) if len(c) > n and c.iloc[-1 - n] else None

    return {"close": round(float(c.iloc[-1]), 2), "as_of": df.index[-1].date().isoformat(), "r1d": chg(1), "r1w": chg(5),
            "r1m": chg(21), "rsi": {"d": _last(rd), "w": _last(rw), "m": _last(rm)}, "rsi_w_prev": _last(rw, 1)}


def yahoo_daily(client: httpx.Client, sym: str) -> pd.DataFrame | None:
    """Daily OHLC from Yahoo's chart API, dated in the exchange's own time zone; None on any failure."""
    try:
        resp = client.get(YAHOO.format(sym=sym))
        resp.raise_for_status()
        res = resp.json()["chart"]["result"][0]
        off = int(res["meta"].get("gmtoffset") or 0)
        q = res["indicators"]["quote"][0]
        rows = []
        for i, ts in enumerate(res["timestamp"]):
            o, h, l, c = q["open"][i], q["high"][i], q["low"][i], q["close"][i]
            if c is None:
                continue
            day = dt.datetime.fromtimestamp(ts + off, dt.timezone.utc).date()
            if day.weekday() >= 5:  # currency quotes carry a thin weekend bar
                continue
            rows.append((pd.Timestamp(day), o if o is not None else c, h if h is not None else c, l if l is not None else c,
                         c, (q.get("volume") or [None] * (i + 1))[i] or 0))
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError):
        log.warning("world: %s download failed", sym, exc_info=True)
        return None
    if len(rows) < 40:
        return None
    df = pd.DataFrame(rows, columns=["date", "open", "high", "low", "close", "volume"]).drop_duplicates("date", keep="last")
    return df.set_index("date").sort_index().astype(float)


def write_candle_file(d: Path, key: str, df: pd.DataFrame) -> None:
    def rows(frame: pd.DataFrame) -> list:
        return [[int(ts.timestamp()), round(float(o), 2), round(float(h), 2), round(float(l), 2), round(float(c), 2), int(v)]
                for ts, o, h, l, c, v in zip(frame.index, frame["open"], frame["high"], frame["low"], frame["close"],
                                             frame["volume"].fillna(0))]

    daily = df[df.index >= df.index[-1] - pd.Timedelta(days=CANDLE_DAYS)]
    (d / f"@{key}.json").write_text(json.dumps({"symbol": f"@{key}", "as_of": df.index[-1].date().isoformat(),
                                                "daily": rows(daily), "monthly": rows(resample(df, "MS"))},
                                               separators=(",", ":")), encoding="utf-8")


def breadth(store: dict[str, pd.DataFrame]) -> dict:
    """Share of liquid stocks (same rule as One Red) whose daily / weekly RSI is strong / weak."""
    n = sd = wd = sw = ww = 0
    for df in store.values():
        if df is None or len(df) < 120:
            continue
        tail = df.iloc[-20:]
        if float((tail["close"] * tail["volume"]).sum() / 20) < MIN_TURNOVER or float(df["close"].iloc[-1]) < MIN_PRICE:
            continue
        d = _last(_rsi14(df["close"].iloc[-250:].astype(float).tolist()))
        w = _last(_rsi14(resample(df.iloc[-600:], "W-FRI")["close"].tolist()))
        if d is None or w is None:
            continue
        n += 1
        sd += d >= STRONG
        wd += d <= WEAK
        sw += w >= STRONG
        ww += w <= WEAK
    pct = (lambda x: round(x * 100 / n, 1) if n else None)
    return {"stocks": n, "d_strong": pct(sd), "d_weak": pct(wd), "w_strong": pct(sw), "w_weak": pct(ww)}


def breadth_favour(b: dict) -> int:
    s = b.get("w_strong")
    if s is None:
        return 0
    return 1 if s >= BREADTH_GOOD else -1 if s <= BREADTH_BAD else 0


def stock_signals(store: dict[str, pd.DataFrame], members: dict[str, list[dict]], sector_rsi_w: dict[str, tuple[str, float | None]],
                  world_v: str, india_v: str) -> dict:
    """Top-down BUY / EXIT signals on the last session over every liquid stock (same liquidity rule as One Red)."""
    vs = {"Risk-on": 1, "Neutral": 0, "Risk-off": -1}
    wv, iv = vs.get(world_v, 0), vs.get(india_v, 0)
    buys, exits, blocked = [], [], 0
    for sym, df in store.items():
        if df is None or len(df) < 60:
            continue
        tail = df.iloc[-20:]
        turnover = float((tail["close"] * tail["volume"]).sum() / 20)
        if turnover < MIN_TURNOVER or float(df["close"].iloc[-1]) < MIN_PRICE:
            continue
        rd = _rsi14(df["close"].iloc[-250:].astype(float).tolist())
        now, prev = _last(rd), _last(rd, 1)
        if now is None or prev is None:
            continue
        up = prev < STRONG <= now
        down = prev > WEAK >= now
        if not up and not down:
            continue
        secs = [sector_rsi_w[m["key"]] for m in members.get(sym, []) if m["key"] in sector_rsi_w]
        sec = max(secs, key=lambda x: x[1] if x[1] is not None else -1) if secs else None
        sf = favour(sec[1], False) if sec else 0
        c = df["close"].astype(float)
        row = {"symbol": sym, "close": round(float(c.iloc[-1]), 2), "change_pct": round((c.iloc[-1] / c.iloc[-2] - 1) * 100, 2),
               "rsi_d": now, "rsi_d_prev": prev, "rsi_w": _last(_rsi14(resample(df.iloc[-600:], "W-FRI")["close"].tolist())),
               "sector": sec[0] if sec else None, "sector_rsi_w": sec[1] if sec else None, "turnover_cr": round(turnover / 1e7, 1)}
        if up:
            if iv < 0 or sf < 0:
                blocked += 1
                continue
            score = wv + iv + sf
            stop = round(float(df["low"].iloc[-STOP_DAYS:].min()), 2)
            row.update({"score": score, "grade": "A" if score >= 2 else "B" if score == 1 else "C", "stop": stop,
                        "risk_pct": round((row["close"] - stop) / row["close"] * 100, 2) if row["close"] else None,
                        "checks": {"world": wv, "india": iv, "sector": sf}})
            buys.append(row)
        else:
            exits.append(row)
    buys.sort(key=lambda r: (-r["score"], -(r["sector_rsi_w"] or 0), -r["turnover_cr"]))
    exits.sort(key=lambda r: -r["turnover_cr"])
    return {"buy": buys, "exit": exits, "blocked": blocked}


RS_DAYS = 63  # relative strength vs Nifty: the stock's ~3-month return minus Nifty's


def _ret(c: pd.Series, n: int) -> float | None:
    return round((float(c.iloc[-1]) / float(c.iloc[-1 - n]) - 1) * 100, 2) if len(c) > n and c.iloc[-1 - n] else None


def sector_members(store: dict[str, pd.DataFrame], members: dict[str, list[dict]], sector_keys: list[str],
                   nifty: pd.DataFrame | None) -> dict[str, list[dict]]:
    """Every liquid member stock of each sector for the drill-down (owner: "Aerial se Microscopic tak drill-down - leader
    aur laggard stocks, RSI, Nifty ke mukable relative strength, D/W/M teeno 60 ke upar hai ya nahi (3/3 alignment)").
    Per stock: daily / weekly / monthly RSI, how many of the three are 60+, and RS = its 3-month return minus Nifty's
    (positive = beating the market). Sorted by RS, so the first are the sector's leaders and the last its laggards."""
    nifty_r = _ret(nifty["close"].astype(float), RS_DAYS) if nifty is not None and len(nifty) > RS_DAYS else None
    nifty_r1 = _ret(nifty["close"].astype(float), 21) if nifty is not None and len(nifty) > 21 else None
    wanted = set(sector_keys)
    by_sector: dict[str, list[str]] = {k: [] for k in sector_keys}
    for sym, ms in members.items():
        for m in ms:
            if m.get("key") in wanted and sym not in by_sector[m["key"]]:
                by_sector[m["key"]].append(sym)
    cache: dict[str, dict | None] = {}

    def one(sym: str) -> dict | None:
        if sym in cache:
            return cache[sym]
        df = store.get(sym)
        row = None
        if df is not None and len(df) >= 60:
            tail = df.iloc[-20:]
            turnover = float((tail["close"] * tail["volume"]).sum() / 20)
            if turnover >= MIN_TURNOVER and float(df["close"].iloc[-1]) >= MIN_PRICE:
                c = df["close"].astype(float)
                rd = _last(_rsi14(c.iloc[-250:].tolist()))
                rw = _last(_rsi14(resample(df.iloc[-600:], "W-FRI")["close"].tolist()))
                rm = _last(_rsi14(resample(df, "MS")["close"].tolist()))
                r3, r1 = _ret(c, RS_DAYS), _ret(c, 21)
                row = {"symbol": sym, "close": round(float(c.iloc[-1]), 2), "r1d": _ret(c, 1), "r1m": r1, "r3m": r3,
                       "rsi": {"d": rd, "w": rw, "m": rm},
                       "align": sum(1 for v in (rd, rw, rm) if v is not None and v >= STRONG),
                       "rs": round(r3 - nifty_r, 2) if r3 is not None and nifty_r is not None else None,
                       "rs1m": round(r1 - nifty_r1, 2) if r1 is not None and nifty_r1 is not None else None,
                       "turnover_cr": round(turnover / 1e7, 1)}
        cache[sym] = row
        return row

    out: dict[str, list[dict]] = {}
    for key, syms in by_sector.items():
        rows = [r for r in (one(s) for s in syms) if r is not None]
        rows.sort(key=lambda r: (r["rs"] is None, -(r["rs"] or 0)))
        out[key] = rows
    return out


HISTORY_WEEKS = 12  # the funnel strip: each level's state at the last 12 week closes, then today


def _week_end(d: pd.Timestamp) -> pd.Timestamp:
    d = pd.Timestamp(d).normalize()
    return d + pd.Timedelta(days=(4 - d.weekday()) % 7)


class _WeeklyRsi:
    """Weekly RSI(14) of one daily close series as it stood on any past date (the week so far counts as the last bar,
    exactly as measure() reads today's)."""

    def __init__(self, df: pd.DataFrame | None):
        self.c = None if df is None or len(df) < 30 else df["close"].astype(float)
        self.w = None if self.c is None else self.c.resample("W-FRI").last().dropna()

    def at(self, d: pd.Timestamp) -> float | None:
        if self.c is None:
            return None
        pos = int(self.c.index.searchsorted(d, side="right"))
        if pos < 30:
            return None
        prior = self.w[self.w.index < _week_end(self.c.index[pos - 1])].tolist()
        return _last(_rsi14(prior + [float(self.c.iloc[pos - 1])]))


def tone_of_verdict(v: str) -> str:
    return "good" if v == "Risk-on" else "bad" if v == "Risk-off" else "mixed"


def sector_tone(rsis: list[float | None]) -> str:
    strong = sum(1 for r in rsis if r is not None and r >= STRONG)
    weak = sum(1 for r in rsis if r is not None and r <= WEAK)
    return "good" if strong >= 3 and strong > weak else "bad" if weak > strong else "mixed"


def stock_tone(ups: int, downs: int, world_t: str, india_t: str) -> str:
    """Stocks level: daily-RSI crosses above 60 vs below 40 on the day; 'good' also needs neither World nor India bad."""
    if downs > ups * 1.5:
        return "bad"
    return "good" if ups > downs * 1.5 and world_t != "bad" and india_t != "bad" else "mixed"


def funnel_history(world_dfs: dict[str, tuple[pd.DataFrame | None, bool]], india_dfs: dict[str, tuple[pd.DataFrame | None, bool]],
                   sector_dfs: list[pd.DataFrame], store: dict[str, pd.DataFrame], sessions: pd.DatetimeIndex) -> dict:
    """Owner: "funnel ka itihaas aur badlav ka alert - har level ki pichhle 12 hafte ki patti, jis din koi level palte
    upar alert dikhe". Each level's tone (good / mixed / bad) at the last HISTORY_WEEKS week closes and on the last two
    sessions, read with the same rules as today's funnel; a level whose tone differs between the last two sessions
    is a flip. `world_dfs` / `india_dfs`: key -> (daily frame, inverse) of the counted markets."""
    if len(sessions) < 2:
        return {}
    last, prev = sessions[-1], sessions[-2]
    weeks = []
    for k in range(HISTORY_WEEKS, 0, -1):  # the last trading day of each of the 12 finished weeks before this one
        fri = _week_end(last) - pd.Timedelta(days=7 * k)
        i = int(sessions.searchsorted(fri, side="right"))
        if i > 0:
            weeks.append(sessions[i - 1])
    wk_dates = [d for d in dict.fromkeys(weeks) if d not in (prev, last)]
    dates = wk_dates + [prev, last]
    wr = {k: (_WeeklyRsi(df), inv) for k, (df, inv) in world_dfs.items()}
    ir = {k: (_WeeklyRsi(df), inv) for k, (df, inv) in india_dfs.items()}
    sr = [_WeeklyRsi(df) for df in sector_dfs]
    liquid = []
    for sym, df in store.items():
        if df is None or len(df) < 120:
            continue
        tail = df.iloc[-20:]
        if float((tail["close"] * tail["volume"]).sum() / 20) < MIN_TURNOVER or float(df["close"].iloc[-1]) < MIN_PRICE:
            continue
        d = df.iloc[-(600 + 7 * HISTORY_WEEKS):]
        rd = _rsi14(d["close"].astype(float).tolist())
        liquid.append((_WeeklyRsi(df.iloc[-(600 + 7 * HISTORY_WEEKS):]), d.index, rd))

    def at(d: pd.Timestamp) -> dict:
        wt = tone_of_verdict(verdict([favour(r.at(d), inv) for r, inv in wr.values()], VERDICT_GAP))
        ws = [w for w in (r.at(d) for r, _i, _x in liquid) if w is not None]
        b = {"w_strong": round(sum(1 for w in ws if w >= STRONG) * 100 / len(ws), 1) if ws else None}
        it = tone_of_verdict(verdict([favour(r.at(d), inv) for r, inv in ir.values()] + [breadth_favour(b)], INDIA_GAP))
        st = sector_tone([r.at(d) for r in sr])
        ups = downs = 0
        for _r, idx, rd in liquid:
            i = int(idx.searchsorted(d, side="right")) - 1
            if i < 1 or idx[i] != d or rd[i] is None or rd[i - 1] is None:
                continue
            ups += rd[i - 1] < STRONG <= rd[i]
            downs += rd[i - 1] > WEAK >= rd[i]
        return {"date": d.date().isoformat(), "world": wt, "india": it, "sectors": st, "stocks": stock_tone(ups, downs, wt, it),
                "ups": ups, "downs": downs}

    rows = [at(d) for d in dates]
    now, before = rows[-1], rows[-2]
    flips = [{"level": lvl, "from": before[lvl], "to": now[lvl]} for lvl in ("world", "india", "sectors", "stocks") if before[lvl] != now[lvl]]
    return {"weeks": rows[:len(wk_dates)], "prev": before, "now": now, "flips": flips}


LEAD_RS = 70  # leaders: RS rating 70+ (O'Neil / Minervini), the rest read by RSI and % (owner: "rsi ke based par karna hai or percentage")
LEAD_FROM_HIGH = 25.0  # within 25% of the 52-week high
LEAD_ABOVE_LOW = 30.0  # at least 30% above the 52-week low
LEAD_CHECKS = ("rs", "rsi_m", "rsi_w", "rsi_d", "near_high", "above_low")


def rsi_stage(w: float | None, m: float | None) -> int | None:
    """Weinstein's stages read by RSI instead of the 30-week average: 2 = weekly and monthly 60+ (uptrend),
    3 = monthly still 60+ but weekly lost 50 (topping), 4 = weekly 40 or below with monthly under 50 (downtrend),
    1 = the rest (base / no trend)."""
    if w is None or m is None:
        return None
    if w >= STRONG and m >= STRONG:
        return 2
    if m >= STRONG and w < 50:
        return 3
    if w <= WEAK and m < 50:
        return 4
    return 1


def leaders(store: dict[str, pd.DataFrame], sector_of: dict[str, str], only: set[str] | None = None) -> dict:
    """RS rating 1-99 for every liquid stock (40% the 3-month return + 20% each the 6, 9 and 12-month returns, ranked
    against all of them) and the leader checks: RS 70+, monthly and weekly RSI 60+, daily RSI 50+, within 25% of the
    52-week high, 30%+ above the 52-week low. Returns the stocks passing 5 or 6 of the 6, and every stock's RS rating.
    `only`: list only stocks of these symbols (owner, 20 Dec 2026: "strong sector ke hi chahiye, or leading sector ke hi") -
    the RS rating is still ranked against every stock."""
    rows = []
    for sym, df in store.items():
        if df is None or len(df) < 260:
            continue
        tail = df.iloc[-20:]
        turnover = float((tail["close"] * tail["volume"]).sum() / 20)
        if turnover < MIN_TURNOVER or float(df["close"].iloc[-1]) < MIN_PRICE:
            continue
        c = df["close"].astype(float)
        r = {n: _ret(c, n) for n in (63, 126, 189, 252)}
        if any(v is None for v in r.values()):
            continue
        y = df.iloc[-252:]
        hi, lo, last = float(y["high"].max()), float(y["low"].min()), float(c.iloc[-1])
        rd = _last(_rsi14(c.iloc[-250:].tolist()))
        rw = _last(_rsi14(resample(df.iloc[-600:], "W-FRI")["close"].tolist()))
        rm = _last(_rsi14(resample(df, "MS")["close"].tolist()))
        rows.append({"symbol": sym, "close": round(last, 2), "score_raw": 0.4 * r[63] + 0.2 * (r[126] + r[189] + r[252]),
                     "r3m": r[63], "r6m": r[126], "r12m": r[252], "rsi": {"d": rd, "w": rw, "m": rm},
                     "from_high": round((last / hi - 1) * 100, 1) if hi else None,
                     "above_low": round((last / lo - 1) * 100, 1) if lo else None,
                     "sector": sector_of.get(sym), "turnover_cr": round(turnover / 1e7, 1)})
    rows.sort(key=lambda x: x["score_raw"])
    n = len(rows)
    for i, x in enumerate(rows):
        x["rs"] = max(1, min(99, int(i * 99 / max(1, n - 1)) or 1))
        rsi = x["rsi"]
        x["checks"] = {
            "rs": x["rs"] >= LEAD_RS,
            "rsi_m": rsi["m"] is not None and rsi["m"] >= STRONG,
            "rsi_w": rsi["w"] is not None and rsi["w"] >= STRONG,
            "rsi_d": rsi["d"] is not None and rsi["d"] >= 50,
            "near_high": x["from_high"] is not None and x["from_high"] >= -LEAD_FROM_HIGH,
            "above_low": x["above_low"] is not None and x["above_low"] >= LEAD_ABOVE_LOW,
        }
        x["passed"] = sum(x["checks"].values())
        x["stage"] = rsi_stage(rsi["w"], rsi["m"])
        del x["score_raw"]
    pool = [x for x in rows if only is None or x["symbol"] in only]
    keep = sorted((x for x in pool if x["passed"] >= len(LEAD_CHECKS) - 1), key=lambda x: (-x["passed"], -x["rs"]))
    stages = {str(k): sum(1 for x in rows if x["stage"] == k) for k in (1, 2, 3, 4)}
    return {"rows": keep, "ratings": {x["symbol"]: x["rs"] for x in rows}, "universe": n, "stages": stages,
            "leaders": sum(1 for x in pool if x["passed"] == len(LEAD_CHECKS)),
            "rules": {"rs": LEAD_RS, "from_high": LEAD_FROM_HIGH, "above_low": LEAD_ABOVE_LOW}}


def region_mood(rows: list[dict]) -> str:
    """'strong' / 'weak' / 'mixed' from the counted markets of one region (their weekly RSI zones)."""
    zs = [zone(r["rsi"]["w"]) for r in rows if r.get("counted") and r.get("rsi")]
    zs = [z for z in zs if z]
    if not zs:
        return "unknown"
    if zs.count("strong") * 2 > len(zs):
        return "strong"
    if zs.count("weak") * 2 > len(zs):
        return "weak"
    return "mixed" if "strong" in zs or "weak" in zs else "neutral"


def build(out: Path, root: Path, store: dict[str, pd.DataFrame], client: httpx.Client | None = None,
          sector_info: dict | None = None) -> dict:
    from backend.eod.sectors import NSE_INDEX_NAME
    from backend.eod.weekly import load_index_ohlc

    cdir = out / "candles"
    cdir.mkdir(parents=True, exist_ok=True)
    old: dict = {}
    try:
        prev = json.loads((out / "market.json").read_text(encoding="utf-8"))
        old = {r["key"]: r for lvl in ("world", "india", "sectors") for r in prev.get(lvl, {}).get("rows", [])}
    except (OSError, ValueError, AttributeError):
        pass

    own = client is None
    client = client or httpx.Client(headers={"User-Agent": UA, "Accept": "application/json"}, timeout=30.0,
                                    follow_redirects=True)
    world = []
    world_dfs: dict[str, tuple[pd.DataFrame | None, bool]] = {}
    try:
        for key, label, country, flag, region, ysym, inverse, counted in WORLD:
            row = {"key": key, "label": label, "country": country, "flag": flag, "region": region, "inverse": inverse,
                   "counted": counted, "chart": f"@{key}"}
            df = yahoo_daily(client, ysym)
            if df is not None:
                row.update(measure(df))
                write_candle_file(cdir, key, df)
            elif key in old:
                row.update({k: old[key].get(k) for k in ("close", "as_of", "r1d", "r1w", "r1m", "rsi", "rsi_w_prev")})
                row["stale"] = True
            else:
                continue
            row["favour"] = favour((row.get("rsi") or {}).get("w"), inverse)
            if counted:
                world_dfs[key] = (df, inverse)
            world.append(row)
    finally:
        if own:
            client.close()

    names = {nse for _k, _l, nse, _i, _c in INDIA} | set(NSE_INDEX_NAME.values())
    idx = load_index_ohlc(root, names)
    india = []
    india_dfs: dict[str, tuple[pd.DataFrame | None, bool]] = {}
    for key, label, nse, inverse, counted in INDIA:
        df = idx.get(nse)
        if df is None or len(df) < 40:
            continue
        df = df.copy()
        df["volume"] = df["volume"].fillna(0) if "volume" in df else 0
        row = {"key": key, "label": label, "inverse": inverse, "counted": counted, "chart": LIVE_CHART.get(key, f"@{key}"), **measure(df)}
        row["favour"] = favour(row["rsi"]["w"], inverse)
        write_candle_file(cdir, key, df)
        if counted:
            india_dfs[key] = (df, inverse)
        india.append(row)
    for key, label, ysym in INDIA_YAHOO:
        cl = httpx.Client(headers={"User-Agent": UA, "Accept": "application/json"}, timeout=30.0, follow_redirects=True) if own else client
        try:
            df = yahoo_daily(cl, ysym)
        finally:
            if own:
                cl.close()
        row = {"key": key, "label": label, "inverse": False, "counted": False, "chart": f"@{key}"}
        if df is not None:
            row.update(measure(df))
            write_candle_file(cdir, key, df)
        elif key in old:
            row.update({k: old[key].get(k) for k in ("close", "as_of", "r1d", "r1w", "r1m", "rsi", "rsi_w_prev")})
            row["stale"] = True
        else:
            continue
        row["favour"] = favour((row.get("rsi") or {}).get("w"), False)
        india.insert(1, row)
    b = breadth(store)

    quadrant: dict[str, str] = {}
    members: dict[str, list[dict]] = {k: list(v) for k, v in (sector_info or {}).get("members", {}).items()}
    try:  # every sector's full member list (Weekly Sectors), not only the strong / value sectors' ones
        wk = json.loads((out / "weekly.json").read_text(encoding="utf-8"))
        quadrant = {s["key"]: s.get("quadrant") for s in wk.get("sectors", [])}
        for s in wk.get("sectors", []):
            for st in s.get("stocks", []):
                have = members.setdefault(st["symbol"], [])
                if all(m.get("key") != s["key"] for m in have):
                    have.append({"key": s["key"]})
    except (OSError, ValueError, KeyError):
        pass
    sectors = []
    sector_dfs: list[pd.DataFrame] = []
    from backend.services.sector_strength_service import SECTORS
    labels = {s["key"]: s["label"] for s in SECTORS}
    angel = {s["key"]: s.get("index") for s in SECTORS}  # Angel One index name (as Weekly Sectors opens it), else the EOD file
    for key, nse in NSE_INDEX_NAME.items():
        df = idx.get(nse)
        if df is None or len(df) < 40:
            continue
        df = df.copy()
        df["volume"] = df["volume"].fillna(0) if "volume" in df else 0
        ck = "S_" + key.upper()
        row = {"key": key, "label": labels.get(key, nse), "index": nse, "chart": angel.get(key) or f"@{ck}", "quadrant": quadrant.get(key),
               **measure(df)}
        write_candle_file(cdir, ck, df)
        sector_dfs.append(df)
        sectors.append(row)
    sectors.sort(key=lambda r: -(r["rsi"]["w"] or 0))

    regions = {}
    for reg in ("America", "Asia", "Europe", "Macro"):
        rows = [r for r in world if r["region"] == reg]
        if reg == "Macro":  # macro 'mood' = how many of the drivers favour India
            s = [r["favour"] for r in rows if r["counted"]]
            regions[reg] = "supportive" if s.count(1) > s.count(-1) else "against" if s.count(-1) > s.count(1) else "mixed"
        else:
            regions[reg] = region_mood(rows)
    wscores = [r["favour"] for r in world if r["counted"]]
    iscores = [r["favour"] for r in india if r["counted"]] + [breadth_favour(b)]
    dates = [r["as_of"] for r in india if r.get("as_of")]
    w_v, i_v = verdict(wscores, VERDICT_GAP), verdict(iscores, INDIA_GAP)
    nifty_nse = next(nse for k, _l, nse, _i, _c in INDIA if k == "NIFTY")
    drill = sector_members(store, members, [r["key"] for r in sectors], idx.get(nifty_nse))
    for r in sectors:
        ms = drill.get(r["key"], [])
        r["stocks"] = len(ms)
        r["aligned"] = sum(1 for m in ms if m["align"] == 3)
        r["beating"] = sum(1 for m in ms if (m["rs"] or 0) > 0)
    signals = stock_signals(store, members,
                            {r["key"]: (r["label"], r["rsi"]["w"]) for r in sectors}, w_v, i_v)
    # leaders from strong sectors (weekly RSI 60+) and from Leading sectors (Sector Rotation), shown as two lists
    # (owner, 20 Dec 2026: "strong or leading sector ke alag se karo")
    groups = {
        "strong": {r["key"]: (r["label"], r["rsi"]["w"] or 0) for r in sectors if (r["rsi"]["w"] or 0) >= STRONG},
        "leading": {r["key"]: (r["label"], r["rsi"]["w"] or 0) for r in sectors if (r.get("quadrant") or "").lower() == "leading"},
    }
    tags: dict[str, dict[str, str]] = {}
    for sym, ms in members.items():  # in each group, the stock's strongest sector
        for g, secs in groups.items():
            best = max((secs[m["key"]] for m in ms if m.get("key") in secs), key=lambda t: t[1], default=None)
            if best:
                tags.setdefault(sym, {})[g] = best[0]
    lead = leaders(store, {sym: t.get("strong") or t.get("leading") for sym, t in tags.items()}, only=set(tags))
    for row in lead["rows"]:
        row["groups"] = tags.get(row["symbol"], {})
    lead["leaders"] = {g: sum(1 for r in lead["rows"] if r["passed"] == len(LEAD_CHECKS) and g in r["groups"]) for g in groups}
    lead["sectors"] = {g: [v[0] for v in sorted(secs.values(), key=lambda t: -t[1])] for g, secs in groups.items()}
    for row in signals["buy"] + signals["exit"]:
        row["rs"] = lead["ratings"].get(row["symbol"])
    nifty_df = india_dfs.get("NIFTY", (None, False))[0]
    history: dict = {}
    if nifty_df is not None:
        try:
            history = funnel_history(world_dfs, india_dfs, sector_dfs, store, nifty_df.index[-HISTORY_WEEKS * 7:])
        except Exception:  # noqa: BLE001 - the strip is extra; never lose the page over it
            log.exception("funnel history failed")
    return {
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "as_of": max(dates) if dates else None,
        "rules": {"strong": STRONG, "weak": WEAK, "world_gap": VERDICT_GAP, "india_gap": INDIA_GAP,
                  "breadth_good": BREADTH_GOOD, "breadth_bad": BREADTH_BAD},
        "world": {"verdict": w_v, "favour": wscores.count(1), "against": wscores.count(-1),
                  "counted": len(wscores), "regions": regions, "rows": world},
        "india": {"verdict": i_v, "favour": iscores.count(1), "against": iscores.count(-1),
                  "counted": len(iscores), "breadth": b, "breadth_favour": breadth_favour(b), "rows": india},
        "sectors": {"rows": sectors, "members": drill, "rs_days": RS_DAYS},
        "signals": signals,
        "history": history,
        "leaders": {k: v for k, v in lead.items() if k != "ratings"},
    }


def write(out: Path, root: Path, store: dict[str, pd.DataFrame], sector_info: dict | None = None) -> None:
    payload = build(out, root, store, sector_info=sector_info)
    (out / "market.json").write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    log.info("market weather: world %s (%d/%d), india %s, %d sectors, %d buy / %d exit signals", payload["world"]["verdict"],
             payload["world"]["favour"], payload["world"]["counted"], payload["india"]["verdict"],
             len(payload["sectors"]["rows"]), len(payload["signals"]["buy"]), len(payload["signals"]["exit"]))
