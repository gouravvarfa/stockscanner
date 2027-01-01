"""Bull Market page (2027-01-01, owner: "sara banao or alag se side bar me bull market ka rakho name").

The three checks for a bull market, on the monthly chart:
    1. Nifty 50 at or above its all-time high (highest earlier monthly close)
    2. the monthly close above its 20-month moving average
    3. the monthly RSI(14) above 60

Bull market phases are found on Nifty 50's monthly RSI(14):
    a phase starts on the first monthly close above 60;
    it is over once a monthly close falls below 50, and it is dated to end at the month its RSI last fell below 60
    (a dip that stays above 50 and recovers to 60 is a pullback inside the phase);
    only big phases are kept: at least MIN_MONTHS long and Nifty up at least MIN_RETURN %. A phase still running is
    always kept.
On Nifty's history this finds Aug 2003 - Mar 2008, Oct 2013 - Aug 2015, Jul 2016 - Feb 2020 and Nov 2020 - Feb 2026.

Index history: backend/data/index_monthly_seed.json (monthly closes up to Dec 2026), then NSE's daily index files
(raw_idx, from Oct 2020) for every later month - and for the sector indices the seed does not have.
Stock history: the adjusted bhavcopy history (from Nov 2006), so a phase that starts earlier has no stock counts.
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import logging
from pathlib import Path

import numpy as np
import pandas as pd

logger = logging.getLogger("scanner.eod.bull_market")

SEED = Path(__file__).resolve().parent.parent / "data" / "index_monthly_seed.json"
INDUSTRY_FILE = Path(__file__).resolve().parent.parent / "data" / "nse_industry.csv"
RSI_BULL = 60.0
RSI_END = 50.0
MA_MONTHS = 20
MIN_MONTHS = 12
MIN_RETURN = 15.0
PHASES_FROM = pd.Period("2000-01", "M")  # Angel has no Nifty 50 months between Apr 1997 and Dec 1999
PHASE_STOCK_TURNOVER = 1e7  # Rs 1 crore a day (60-day average) when a phase starts: a tradable stock then
PHASE_STOCK_PRICE = 10.0
NOW_TURNOVER = 5e7  # today's list: Rs 5 crore a day (20-day average), the other scanners' rule
NOW_PRICE = 20.0
LEADERS = 30
BREADTH_STEPS = (50, 200, 300, 500, 1000)

# (NSE index name, label, group) - group "broad" is a market index, "sector" a sector index
INDICES = [
    ("Nifty 50", "Nifty 50", "broad"), ("Nifty Next 50", "Nifty Next 50", "broad"), ("Nifty 500", "Nifty 500", "broad"),
    ("NIFTY Midcap 100", "Midcap 100", "broad"), ("NIFTY Smallcap 100", "Smallcap 100", "broad"),
    ("Nifty India Defence", "Defence", "sector"), ("Nifty PSU Bank", "PSU Bank", "sector"), ("Nifty CPSE", "CPSE", "sector"),
    ("Nifty Metal", "Metal", "sector"), ("Nifty PSE", "PSU Companies (PSE)", "sector"), ("Nifty Realty", "Realty", "sector"),
    ("Nifty Auto", "Auto", "sector"), ("Nifty Commodities", "Commodities", "sector"),
    ("Nifty Infrastructure", "Infrastructure", "sector"), ("Nifty Energy", "Energy", "sector"), ("Nifty Bank", "Bank", "sector"),
    ("Nifty Financial Services", "Financial Services", "sector"), ("Nifty India Consumption", "Consumption", "sector"),
    ("Nifty MNC", "MNC", "sector"), ("Nifty Private Bank", "Private Bank", "sector"), ("Nifty Services Sector", "Services", "sector"),
    ("Nifty Pharma", "Pharma", "sector"), ("Nifty Healthcare Index", "Healthcare", "sector"), ("Nifty IT", "IT", "sector"),
    ("Nifty FMCG", "FMCG", "sector"), ("Nifty Media", "Media", "sector"), ("Nifty Oil & Gas", "Oil & Gas", "sector"),
    ("Nifty Consumer Durables", "Consumer Durables", "sector"), ("Nifty Chemicals", "Chemicals", "sector"),
    ("Nifty Capital Markets", "Capital Markets", "sector"), ("Nifty Power", "Power", "sector"),
]


# ---------------------------------------------------------------- series

def rsi_series(closes: list[float], length: int = 14) -> list[float | None]:
    """Wilder's RSI for every value (None until `length` changes are in)."""
    out: list[float | None] = [None] * len(closes)
    g = l = 0.0
    for i in range(1, len(closes)):
        ch = closes[i] - closes[i - 1]
        up, dn = max(ch, 0.0), max(-ch, 0.0)
        if i <= length:
            g += up
            l += dn
            if i == length:
                g, l = g / length, l / length
            else:
                continue
        else:
            g = (g * (length - 1) + up) / length
            l = (l * (length - 1) + dn) / length
        out[i] = 100.0 if l == 0 else 100 - 100 / (1 + g / l)
    return out


def load_index_daily(root: Path, names: set[str]) -> tuple[dict[str, pd.Series], pd.Timestamp | None]:
    """name -> daily closes from NSE's index files, and the last date in them."""
    want = {n.lower(): n for n in names}
    rows: dict[str, dict] = {n: {} for n in names}
    last = None
    for p in sorted((root / "raw_idx").glob("*/*.csv")):
        try:
            df = pd.read_csv(p, usecols=["Index Name", "Index Date", "Closing Index Value"])
        except (ValueError, pd.errors.EmptyDataError, OSError):
            continue
        for name, date, close in df.itertuples(index=False):
            key = want.get(str(name).strip().lower())
            if key is None:
                continue
            try:
                d = pd.to_datetime(date, dayfirst=True)
                rows[key][d] = float(close)
            except (ValueError, TypeError):
                continue
            last = d if last is None or d > last else last
    return {k: pd.Series(v).sort_index() for k, v in rows.items() if v}, last


def index_monthly(root: Path) -> tuple[dict[str, pd.Series], pd.Timestamp | None]:
    """name -> monthly closes (PeriodIndex 'M'); the last month may be in progress (its latest daily close)."""
    try:
        seed = json.loads(SEED.read_text(encoding="utf-8"))["indices"]
    except (OSError, ValueError, KeyError):
        seed = {}
    daily, last = load_index_daily(root, {n for n, _, _ in INDICES})
    out: dict[str, pd.Series] = {}
    for name, _, _ in INDICES:
        ser = pd.Series(dtype=float)
        if name in seed:
            ser = pd.Series({pd.Period(str(ym), "M"): float(c) for ym, c in seed[name]})
        if name in daily and len(daily[name]):
            d = daily[name]
            m = d.groupby(d.index.to_period("M")).last()
            m = m[m.index > ser.index.max()] if len(ser) else m
            ser = pd.concat([ser, m])
        if len(ser):
            out[name] = ser.sort_index()
    return out, last


def stock_monthly(df: pd.DataFrame) -> pd.Series:
    return df["close"].groupby(df.index.to_period("M")).last()


def three_checks(closes: pd.Series, at: int | None = None) -> dict | None:
    """The three bull checks on a monthly close series at position `at` (default: the last value)."""
    n = len(closes)
    i = n - 1 if at is None else at
    if i < 1:
        return None
    vals = [float(x) for x in closes.to_numpy(float)[: i + 1]]
    close = vals[-1]
    ath = max(vals[:-1])
    ma = sum(vals[-MA_MONTHS:]) / MA_MONTHS if len(vals) >= MA_MONTHS else None
    r = rsi_series(vals)[-1]
    checks = {
        "ath": bool(close >= ath),
        "ma": bool(ma is not None and close > ma),
        "rsi": bool(r is not None and r > RSI_BULL),
    }
    return {
        "month": str(closes.index[i]),
        "close": round(close, 2),
        "ath": round(ath, 2),
        "ath_gap": round((close / ath - 1) * 100, 2) if ath else None,
        "ma20": None if ma is None else round(ma, 2),
        "ma_gap": None if not ma else round((close / ma - 1) * 100, 2),
        "rsi": None if r is None else round(r, 1),
        "checks": checks,
        "score": int(sum(checks.values())),
    }


# ---------------------------------------------------------------- phases

def detect_phases(closes: pd.Series) -> list[dict]:
    ser = closes[closes.index >= PHASES_FROM]
    months = list(ser.index)
    vals = [float(x) for x in ser.to_numpy(float)]
    rsi = rsi_series(vals)
    phases = []
    on = False
    start = below = None
    max_rsi = 0.0
    pullbacks = 0
    for i, r in enumerate(rsi):
        if r is None:
            continue
        if not on:
            if r > RSI_BULL:
                on, start, below, max_rsi, pullbacks = True, i, None, r, 0
            continue
        max_rsi = max(max_rsi, r)
        if r < RSI_END:
            end = below if below is not None else i
            phases.append({"start": start, "end": end, "max_rsi": max_rsi, "pullbacks": pullbacks})
            on = False
        elif r < RSI_BULL:
            if below is None:
                below = i
        elif below is not None:  # back above 60: the dip was a pullback
            below = None
            pullbacks += 1
    if on:
        phases.append({"start": start, "end": None, "max_rsi": max_rsi, "pullbacks": pullbacks, "below_since": below})
    out = []
    for p in phases:
        s = p["start"]
        e = p["end"] if p["end"] is not None else len(vals) - 1
        ret = (vals[e] / vals[s] - 1) * 100
        span = months[e].ordinal - months[s].ordinal
        running = p["end"] is None
        if not running and (span < MIN_MONTHS or ret < MIN_RETURN):
            continue
        out.append({
            "start": str(months[s]), "end": None if running else str(months[e]), "running": running,
            "last": str(months[e]),
            "months": span, "years": round(span / 12, 1),
            "start_close": round(vals[s], 2), "end_close": round(vals[e], 2),
            "return_pct": round(ret, 1), "start_rsi": round(rsi[s], 1), "max_rsi": round(p["max_rsi"], 1),
            "pullbacks": p["pullbacks"],
            "below60_since": str(months[p["below_since"]]) if running and p.get("below_since") is not None else None,
            # a running phase becomes a "big" one once it is MIN_MONTHS long and MIN_RETURN % up
            "big": bool(span >= MIN_MONTHS and ret >= MIN_RETURN),
        })
    return out


def _value_at(ser: pd.Series, period: pd.Period) -> float | None:
    s = ser[ser.index <= period]
    if not len(s) or s.index[-1].ordinal < period.ordinal - 1:  # no close in that month or the one before
        return None
    return float(s.iloc[-1])


def index_returns(series: dict[str, pd.Series], start: pd.Period, end: pd.Period) -> list[dict]:
    out = []
    for name, label, group in INDICES:
        ser = series.get(name)
        if ser is None or not len(ser) or ser.index[0] > start:
            continue
        a, b = _value_at(ser, start), _value_at(ser, end)
        if a is None or b is None or a <= 0:
            continue
        out.append({"name": label, "group": group, "return_pct": round((b / a - 1) * 100, 1)})
    return sorted(out, key=lambda x: -x["return_pct"])


def _industries() -> dict[str, tuple[str, str]]:
    out: dict[str, tuple[str, str]] = {}
    try:
        with open(INDUSTRY_FILE, encoding="utf-8") as fh:
            for r in csv.DictReader(fh):
                out[r["symbol"]] = (r["company"], r["industry"])
    except OSError:
        pass
    return out


def _is_fund(sym: str, df: pd.DataFrame, equities: frozenset[str], last_day: pd.Timestamp) -> bool:
    """An ETF / liquid fund: trades today but is not in NSE's equity list (an old delisted stock is not in the list
    either, but it no longer trades, so it is kept for the past phases)."""
    return bool(equities) and sym not in equities and df.index[-1] >= last_day - pd.Timedelta(days=10)


def phase_stocks(store: dict[str, pd.DataFrame], start: pd.Period, end: pd.Period, industries: dict,
                 equities: frozenset[str] = frozenset()) -> dict | None:
    """How many tradable stocks rose 50% / 200% / ... from the start month's close to the end month's close."""
    first_day = min((df.index[0] for df in store.values() if len(df)), default=None)
    if first_day is None or first_day.to_period("M") >= start:
        return None
    start_ts = start.to_timestamp(how="end")
    end_ts = end.to_timestamp(how="end")
    last_day = max(df.index[-1] for df in store.values() if len(df))
    rows = []
    for sym, df in store.items():
        try:
            if _is_fund(sym, df, equities, last_day):
                continue
            before = df[df.index <= start_ts]
            if len(before) < 40 or before.index[-1].to_period("M") != start:
                continue
            tail = before.iloc[-60:]
            turnover = float((tail["close"] * tail["volume"]).sum() / len(tail))
            c0 = float(before["close"].iloc[-1])
            if turnover < PHASE_STOCK_TURNOVER or c0 < PHASE_STOCK_PRICE:
                continue
            upto = df[df.index <= end_ts]
            if not len(upto) or upto.index[-1].to_period("M") < end - 1:  # stopped trading before the end
                continue
            c1 = float(upto["close"].iloc[-1])
            rows.append((sym, c0, c1, (c1 / c0 - 1) * 100))
        except Exception:  # noqa: BLE001 - one bad stock never stops the file
            continue
    if not rows:
        return None
    rets = [r[3] for r in rows]
    rows.sort(key=lambda r: -r[3])
    leaders = []
    for sym, c0, c1, ret in rows[:LEADERS]:
        company, industry = industries.get(sym, (None, None))
        leaders.append({"s": sym, "n": company, "ind": industry, "from": round(c0, 2), "to": round(c1, 2), "return_pct": round(ret, 1)})
    return {
        "stocks": len(rows),
        "up": sum(r > 0 for r in rets),
        "steps": {str(s): sum(r >= s for r in rets) for s in BREADTH_STEPS},
        "median_pct": round(float(np.median(rets)), 1),
        "leaders": leaders,
    }


# ---------------------------------------------------------------- build

def build(root: Path, store: dict[str, pd.DataFrame], sector_info: dict | None = None, weekly: dict | None = None) -> dict:
    from backend.eod.one_red_scan import leading_from_weekly

    series, idx_last = index_monthly(root)
    nifty = series.get("Nifty 50")
    if nifty is None or len(nifty) < MA_MONTHS + 14:
        raise RuntimeError("no Nifty 50 monthly history")
    last_day = max(df.index[-1] for df in store.values() if len(df)) if store else None
    data_as_of = max([d for d in (idx_last, last_day) if d is not None])
    industries = _industries()
    from backend.eod.range_months import equity_symbols
    equities = equity_symbols()

    # Nifty now, at the last complete month and month by month (last 36)
    cur_period = nifty.index[-1]
    in_progress = idx_last is not None and idx_last.to_period("M") == cur_period and not _month_done(idx_last)
    now = three_checks(nifty)
    last_close = three_checks(nifty, len(nifty) - 2) if in_progress else now
    history = []
    for i in range(max(len(nifty) - 36, MA_MONTHS), len(nifty)):
        c = three_checks(nifty, i)
        if c:
            history.append({"month": c["month"], "close": c["close"], "rsi": c["rsi"], "ma20": c["ma20"], "score": c["score"], "checks": c["checks"]})

    # phases, with index / sector returns and stock counts
    phases = detect_phases(nifty)
    for p in phases:
        start, end = pd.Period(p["start"], "M"), pd.Period(p["last"], "M")
        p["indices"] = index_returns(series, start, end)
        sectors = [x for x in p["indices"] if x["group"] == "sector"]
        p["sectors_up"] = {"up": sum(x["return_pct"] > 0 for x in sectors), "of": len(sectors)}
        try:
            p["stocks"] = phase_stocks(store, start, end, industries, equities)
        except Exception:  # noqa: BLE001
            logger.exception("phase stock counts failed")
            p["stocks"] = None

    # sectors now
    labels = {n: (lab, g) for n, lab, g in INDICES}
    sectors_now = []
    for name, ser in series.items():
        c = three_checks(ser)
        if c is None or len(ser) < MA_MONTHS:
            continue
        lab, group = labels[name]
        stale = ser.index[-1] < cur_period
        sectors_now.append({"name": lab, "group": group, "stale": bool(stale), **c})
    sectors_now.sort(key=lambda x: (-x["score"], -(x["rsi"] or 0)))

    # stocks now: liquid stocks passing two or three checks
    members = (sector_info or {}).get("members", {})
    strong_labels = {x["key"]: x["label"] for x in (sector_info or {}).get("sectors", []) if x.get("status") == "strong"}
    leading, lead_members = leading_from_weekly(weekly)
    try:
        from backend.services.instrument_classifier import load_futures_symbols
        fno = load_futures_symbols()
    except Exception:  # noqa: BLE001 - the flag is optional
        fno = frozenset()
    stocks_now = []
    counts = {"3": 0, "2": 0, "1": 0, "0": 0}
    if last_day is not None:
        for sym, df in store.items():
            try:
                if len(df) < 250 or df.index[-1] < last_day - pd.Timedelta(days=10) or _is_fund(sym, df, equities, last_day):
                    continue
                tail = df.iloc[-20:]
                turnover = float((tail["close"] * tail["volume"]).sum() / len(tail))
                if turnover < NOW_TURNOVER or float(df["close"].iloc[-1]) < NOW_PRICE:
                    continue
                mo = stock_monthly(df)
                c = three_checks(mo)
                if c is None:
                    continue
                counts[str(c["score"])] += 1
                if c["score"] < 2:
                    continue
                strong = [strong_labels[t["key"]] for t in members.get(sym, []) if t["key"] in strong_labels]
                company, industry = industries.get(sym, (None, None))
                stocks_now.append({
                    "s": sym, "n": company, "ind": industry, "fno": sym in fno, "to": round(turnover / 1e7, 1),
                    "st": ", ".join(dict.fromkeys(strong)) or None, "ld": ", ".join(dict.fromkeys(lead_members.get(sym, []))) or None,
                    "since": df.index[0].date().isoformat(),
                    **{k: c[k] for k in ("close", "ath", "ath_gap", "ma20", "ma_gap", "rsi", "checks", "score")},
                })
            except Exception:  # noqa: BLE001 - one bad stock never stops the file
                continue
    stocks_now.sort(key=lambda x: (-x["score"], -(x["rsi"] or 0)))

    return {
        "data_as_of": data_as_of.date().isoformat(),
        "generated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "rules": {"rsi_bull": RSI_BULL, "rsi_end": RSI_END, "ma_months": MA_MONTHS, "min_months": MIN_MONTHS,
                  "min_return": MIN_RETURN, "phase_turnover_cr": PHASE_STOCK_TURNOVER / 1e7, "now_turnover_cr": NOW_TURNOVER / 1e7,
                  "stock_data_from": min((df.index[0] for df in store.values() if len(df)), default=data_as_of).date().isoformat()},
        "nifty": {"now": now, "last_close": last_close, "in_progress": bool(in_progress), "history": history},
        "phases": phases,
        "sectors_now": sectors_now,
        "strong_sectors": sorted(strong_labels.values()),
        "leading_sectors": [x["label"] for x in leading],
        "stock_counts": counts,
        "stocks_now": stocks_now,
    }


def _month_done(d: pd.Timestamp) -> bool:
    """True on the month's last weekday (the last session of the month, holidays aside)."""
    nxt = d + pd.offsets.BDay(1)
    return nxt.month != d.month


def write(out_dir: Path, root: Path, store: dict[str, pd.DataFrame], sector_info: dict | None = None) -> dict:
    try:  # the Weekly Sectors report is written earlier in the same evening job
        weekly = json.loads((out_dir / "weekly.json").read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001 - leading sectors are optional
        weekly = None
    payload = build(root, store, sector_info, weekly)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "bull_market.json").write_text(json.dumps(payload, separators=(",", ":"), default=str), encoding="utf-8")
    logger.info("bull market: %d phases, %d stocks now", len(payload["phases"]), len(payload["stocks_now"]))
    return payload
