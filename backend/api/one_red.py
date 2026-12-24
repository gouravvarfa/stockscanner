"""One Red backtest API (owner, 17 Dec 2026): NIFTY / BANKNIFTY, every timeframe, a date range.

Same shape as the 15-Min Breakout page: POST a run, poll the job, read the result. Intraday timeframes are built from
Angel One 1-minute candles (fetched in 30-day chunks), daily / weekly from daily candles. The last download is kept in
memory per index, so switching the timeframe on the same dates does not download again. Results live in memory only.
Historical backtest only — nothing here can place an order.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import uuid
from collections import OrderedDict
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from backend.api.breakout15 import CHUNK_DELAY_SECONDS, INDEX_TOKENS, to_bars
from backend.providers import angelone_client
from backend.services import provider_factory
from backend.strategies.one_red import engine

router = APIRouter(prefix="/api/one-red", tags=["one-red"])

IST = ZoneInfo("Asia/Kolkata")
LOT_FALLBACK = {"NIFTY": 65, "BANKNIFTY": 30}
CHUNK_DAYS = {"ONE_MINUTE": 30, "ONE_DAY": 1000}
MAX_RANGE_DAYS = {"ONE_MINUTE": 3 * 366, "ONE_DAY": 15 * 366}
_jobs: "OrderedDict[str, dict]" = OrderedDict()
_results: dict[str, dict] = {}
_cache: dict[tuple[str, str], tuple[dt.date, dt.date, list]] = {}  # (symbol, interval) -> (from, to, bars)


class RunRequest(BaseModel):
    symbol: str = "BANKNIFTY"
    timeframe: str = "3m"
    from_date: dt.date
    to_date: dt.date
    min_greens: int = Field(2, ge=1, le=6)
    slippage: float = Field(2.0, ge=0, le=50)
    capital: float = Field(1e7, gt=0)
    risk_pct: float = Field(1.0, gt=0, le=10)
    margin_pct: float = Field(12.0, ge=0, le=100)
    lot_size: int | None = Field(None, ge=1, le=10000)
    min_red_points: float = Field(0.0, ge=0, le=1000)


def interval_for(tf: str) -> str:
    return "ONE_MINUTE" if engine.tf_minutes(tf) is not None else "ONE_DAY"


def chunk_ranges(start: dt.date, end: dt.date, interval: str) -> list[tuple[dt.datetime, dt.datetime]]:
    out, cur, span = [], start, CHUNK_DAYS[interval]
    while cur <= end:
        last = min(cur + dt.timedelta(days=span - 1), end)
        out.append((dt.datetime.combine(cur, dt.time(9, 15)), dt.datetime.combine(last, dt.time(15, 30))))
        cur = last + dt.timedelta(days=1)
    return out


async def _lot_size(symbol: str) -> int:
    try:
        from backend.services import futures_instrument_service

        c = await futures_instrument_service.nearest_contract(symbol)
        if c and c.lot_size:
            return int(c.lot_size)
    except Exception:  # noqa: BLE001 - fall back to the known lot
        pass
    return LOT_FALLBACK[symbol]


async def _download(job: dict, symbol: str, interval: str, start: dt.date, end: dt.date) -> list:
    hit = _cache.get((symbol, interval))
    if hit and hit[0] <= start and end <= hit[1]:
        return [b for b in hit[2] if start <= b[0].date() <= end]
    provider = provider_factory.get_angelone_provider()
    token = INDEX_TOKENS[symbol]
    plan, rows = chunk_ranges(start, end, interval), []
    job.update(phase="downloading", done=0, total=len(plan))
    for n, (a, b) in enumerate(plan, 1):
        if n > 1:
            await asyncio.sleep(CHUNK_DELAY_SECONDS)
        for attempt in range(3):
            try:
                session = await provider.get_session()
                rows += await angelone_client.get_candle_data(
                    session, "NSE", token, interval, a.strftime("%Y-%m-%d %H:%M"), b.strftime("%Y-%m-%d %H:%M"))
                break
            except Exception:  # noqa: BLE001 - rate limit / transient; the last attempt re-raises
                if attempt == 2:
                    raise
                await asyncio.sleep(8 * (attempt + 1))
        job.update(done=n)
    bars = to_bars(rows, start, end)
    if interval == "ONE_DAY":
        bars = [(dt.datetime.combine(b[0].date(), dt.time(9, 15)), *b[1:]) for b in bars]
    if interval == "ONE_MINUTE":  # keep at most one big minute set in memory
        _cache.clear()
    _cache[(symbol, interval)] = (start, end, bars)
    return bars


async def _run(job_id: str, req: RunRequest) -> None:
    job = _jobs[job_id]
    try:
        interval = interval_for(req.timeframe)
        data = await _download(job, req.symbol, interval, req.from_date, req.to_date)
        if not data:
            raise RuntimeError("Angel One returned no candles for this range")
        job.update(phase="testing")
        lot = req.lot_size or await _lot_size(req.symbol)
        p = engine.Params(lot_size=lot, capital=req.capital, risk_pct=req.risk_pct, slippage=req.slippage,
                          margin_pct=req.margin_pct, min_greens=req.min_greens, min_red_points=req.min_red_points)
        trades, skipped = await asyncio.to_thread(engine.run, req.timeframe, data, p)
        compare = []
        if interval == "ONE_MINUTE":  # the same minutes, every intraday timeframe side by side
            for tf in ("1m", "3m", "5m", "10m", "15m", "30m", "1h"):
                t2 = trades if tf == req.timeframe else (await asyncio.to_thread(engine.run, tf, data, p))[0]
                s = engine.summarize(t2)
                compare.append({"timeframe": tf, **{k: s[k] for k in ("trades", "win_rate", "points", "net", "net_1lot", "max_drawdown")}})
        _results[req.symbol] = {
            "symbol": req.symbol, "timeframe": req.timeframe, "from": req.from_date.isoformat(), "to": req.to_date.isoformat(),
            "params": {"lot_size": lot, "capital": req.capital, "risk_pct": req.risk_pct, "slippage": req.slippage,
                       "margin_pct": req.margin_pct, "min_greens": req.min_greens,
                       "min_red_points": req.min_red_points},
            "generated_at": dt.datetime.now(IST).isoformat(timespec="seconds"),
            "bars": len(data), "skipped_small": skipped,
            "summary": engine.summarize(trades), "years": engine.by_year(trades), "compare": compare,
            "trades": [t.as_dict() for t in trades],
        }
        job.update(state="done")
    except Exception as exc:  # noqa: BLE001 - shown in the UI
        job.update(state="error", error=str(exc))


@router.post("/runs")
async def start_run(req: RunRequest) -> dict:
    if req.symbol not in INDEX_TOKENS:
        raise HTTPException(400, f"symbol must be one of {list(INDEX_TOKENS)}")
    if req.timeframe not in engine.TIMEFRAMES:
        raise HTTPException(400, f"timeframe must be one of {list(engine.TIMEFRAMES)}")
    if req.from_date > req.to_date:
        raise HTTPException(400, "from must not be after to")
    if req.to_date >= dt.datetime.now(IST).date():
        raise HTTPException(400, "to must be before today (today's session is not complete)")
    interval = interval_for(req.timeframe)
    if (req.to_date - req.from_date).days > MAX_RANGE_DAYS[interval]:
        raise HTTPException(400, "range too long (max 3 years for minute timeframes, 15 years for daily / weekly)")
    if any(j["state"] == "running" for j in _jobs.values()):
        raise HTTPException(409, "A run is already in progress")
    jid = uuid.uuid4().hex[:8]
    _jobs[jid] = {"id": jid, "symbol": req.symbol, "state": "running", "done": 0, "total": 0, "error": None, "phase": "downloading"}
    while len(_jobs) > 10:
        _jobs.popitem(last=False)
    asyncio.create_task(_run(jid, req))
    return _jobs[jid]


@router.get("/runs/{job_id}")
async def get_run(job_id: str) -> dict:
    if job_id not in _jobs:
        raise HTTPException(404, "unknown run")
    return _jobs[job_id]


@router.get("/results/{symbol}")
async def get_result(symbol: str) -> dict:
    if symbol not in _results:
        raise HTTPException(404, "no result yet; run the backtest first")
    return _results[symbol]


# ---- One Red on ONE stock (owner, 19 Dec 2026: "mujhe backtesting banana hai iska ... ek perticular") -------------

from backend.strategies.one_red import stock_report, stocks  # noqa: E402

# Every timeframe in one run (owner, 19 Dec 2026: "one red me stock me bhi sare time frame ka ho"). Three downloads
# feed them all: 5-minute candles, 15-minute candles (also 30 minute and 1 hour) and daily (also weekly / monthly).
STOCK_TFS = ("5m", "15m", "30m", "1h", "1d", "1w")
RSI_TFS = ("same", "5m", "15m", "30m", "1h", "1d", "1w", "1M")
BASE_OF = {"5m": "FIVE_MINUTE", "15m": "FIFTEEN_MINUTE", "30m": "FIFTEEN_MINUTE", "1h": "FIFTEEN_MINUTE",
           "1d": "ONE_DAY", "1w": "ONE_DAY", "1M": "ONE_DAY"}
BASE_LABEL = {"ONE_MINUTE": "1 minute", "FIVE_MINUTE": "5 minute", "FIFTEEN_MINUTE": "15 minute", "ONE_DAY": "daily"}
# Angel One allows 30 / 100 / 200 / 2000 days a request
STOCK_CHUNK_DAYS = {"ONE_MINUTE": 30, "FIVE_MINUTE": 90, "FIFTEEN_MINUTE": 180, "ONE_DAY": 1800}
STOCK_YEARS = {"ONE_MINUTE": 3, "FIVE_MINUTE": 3, "FIFTEEN_MINUTE": 3, "ONE_DAY": 15}  # the full history each run goes back
# Rules: "trail" = One Red as on stocks (1+ greens, trail 1.5R, 2R, 3R...; Rs 1 crore of shares at most);
# "index" = the Nifty / Bank Nifty One Red (2+ greens, fixed 2R target, futures lots on margin, futures costs, slippage in
# points, walked minute by minute) - the old Nifty · Bank Nifty tab, now in the same page (owner, 19 Dec 2026).
RULES = ("trail", "index")
_stock_results: "OrderedDict[str, dict]" = OrderedDict()
_stock_cache: dict[tuple[str, str], tuple[dt.date, dt.date, list]] = {}


class RsiRule(BaseModel):
    """RSI(14) of any timeframe must be inside [low, high] at the red candle's close."""
    timeframe: str = "same"
    low: float = Field(0.0, ge=0, le=100)
    high: float = Field(100.0, ge=0, le=100)


class StockRunRequest(BaseModel):
    symbol: str
    from_date: dt.date | None = None  # None = the full history of each timeframe
    to_date: dt.date
    timeframes: list[str] = list(STOCK_TFS)
    rsi_rules: list[RsiRule] = Field(default_factory=list, max_length=6)
    above_sma20: bool = False  # (b)
    min_stop: bool = False  # (c), at MIN_STOP_PCT of each timeframe unless min_stop_pcts says otherwise
    min_stop_pcts: dict[str, float] = Field(default_factory=dict)
    max_per_day: int | None = Field(None, ge=1, le=50)  # (d)
    time_zones: bool = False  # (e) intraday only
    capital: float = Field(1e7, gt=0)
    risk_pct: float = Field(1.0, gt=0, le=10)
    slippage_pct: float = Field(0.05, ge=0, le=2)
    rules: str = "trail"
    index_slippage: float = Field(2.0, ge=0, le=50)  # points a side, "index" rules
    min_greens: int | None = Field(None, ge=1, le=6)  # greens before the red; None = 1 for "trail", 2 for "index"
    entry_close: bool = False  # the 10-star way: enter on a close above the red high ("trail" rules)
    exit_ema10: bool = False  # ... and exit after a close below the 10-candle EMA


def base_of(tf: str, rules: str) -> str:
    """The download a timeframe is built from; index rules walk 1-minute candles for every intraday timeframe."""
    return "ONE_MINUTE" if rules == "index" and tf in stock_report.TF_MINUTES else BASE_OF[tf]


def base_start(base: str, req: StockRunRequest) -> dt.date:
    """First day tested: the full history, or the chosen From date if later."""
    full = req.to_date - dt.timedelta(days=STOCK_YEARS[base] * 365)
    return max(full, req.from_date) if req.from_date else full


def download_start(base: str, req: StockRunRequest) -> dt.date:
    """A From date later than the full history still downloads earlier candles, so RSI and the 20 SMA (and a monthly
    RSI's 15 months) are warmed up on the first day tested."""
    full = req.to_date - dt.timedelta(days=STOCK_YEARS[base] * 365)
    warm = dt.timedelta(days=3 * 365 if base == "ONE_DAY" else 20)
    return max(full, base_start(base, req) - warm)


async def _download_stock(job: dict, symbol: str, interval: str, start: dt.date, end: dt.date) -> list:
    hit = _stock_cache.get((symbol, interval))
    if hit and hit[0] <= start and end <= hit[1]:
        return [b for b in hit[2] if start <= b[0].date() <= end]
    provider = provider_factory.get_angelone_provider()
    if symbol in INDEX_TOKENS:  # NIFTY / BANKNIFTY in the same backtest (owner, 19 Dec 2026: "usse stock wale me merge kardo")
        token = INDEX_TOKENS[symbol]
    else:
        match = await provider.resolve_equity(symbol)
        if match is None:
            raise RuntimeError(f"Angel One has no NSE listing for {symbol}")
        token = match.token
    plan, rows, cur = [], [], start
    while cur <= end:
        last = min(cur + dt.timedelta(days=STOCK_CHUNK_DAYS[interval] - 1), end)
        plan.append((dt.datetime.combine(cur, dt.time(9, 15)), dt.datetime.combine(last, dt.time(15, 30))))
        cur = last + dt.timedelta(days=1)
    job.update(phase="downloading", label=BASE_LABEL[interval], done=0, total=len(plan))
    for n, (a, b) in enumerate(plan, 1):
        if n > 1:
            await asyncio.sleep(CHUNK_DELAY_SECONDS)
        for attempt in range(3):
            try:
                session = await provider.get_session()
                rows += await angelone_client.get_candle_data(
                    session, "NSE", token, interval, a.strftime("%Y-%m-%d %H:%M"), b.strftime("%Y-%m-%d %H:%M"))
                break
            except Exception:  # noqa: BLE001 - rate limit / transient; the last attempt re-raises
                if attempt == 2:
                    raise
                await asyncio.sleep(8 * (attempt + 1))
        job.update(done=n)
    bars = to_bars(rows, start, end)
    if interval == "ONE_DAY":
        bars = [(dt.datetime.combine(b[0].date(), dt.time(9, 15)), *b[1:]) for b in bars]
    bars = stock_report.adjust_splits(bars)  # Angel One candles are not split / bonus adjusted
    if interval == "ONE_MINUTE":  # about 280k candles for 3 years: keep only one such set in memory
        for k in [k for k in _stock_cache if k[1] == "ONE_MINUTE"]:
            del _stock_cache[k]
    while len(_stock_cache) >= 6:
        _stock_cache.pop(next(iter(_stock_cache)))
    _stock_cache[(symbol, interval)] = (start, end, bars)
    return bars


def series(tf: str, bases: dict[str, list], rules: str = "trail") -> list:
    """Candles of one timeframe, built from its download."""
    raw = bases.get(base_of(tf, rules)) or []
    if base_of(tf, rules) == "ONE_MINUTE":
        return stock_report.resample(raw, stock_report.TF_MINUTES[tf])
    if tf in ("30m", "1h"):
        return stock_report.resample(raw, stock_report.TF_MINUTES[tf])
    if tf in ("1w", "1M"):
        return stock_report.group_days(raw, tf)
    return raw


def _rsi_values(req: StockRunRequest, tf: str, full: list, bases: dict[str, list], rule: RsiRule) -> list:
    other = tf if rule.timeframe == "same" else rule.timeframe
    if other == tf:
        return stocks.rsi14([b[4] for b in full])
    return stock_report.rsi_at(full, tf, series(other, bases, req.rules), other)


def _test_tf(req: StockRunRequest, tf: str, full: list, bases: dict[str, list], lot: int) -> dict:
    start = base_start(base_of(tf, req.rules), req)
    intraday = tf in stock_report.TF_MINUTES
    min_stop = req.min_stop_pcts.get(tf, stock_report.MIN_STOP_PCT[tf]) if req.min_stop else 0.0
    if req.rules == "index":
        raw, p = _index_trades(req, tf, full, bases, lot, min_stop)
        taken, skipped = raw, {"capital": 0, "max_per_day": 0}
    else:
        gates = [(_rsi_values(req, tf, full, bases, rule), rule.low, rule.high) for rule in req.rsi_rules]
        p = stocks.Params(
            intraday=intraday, capital=req.capital, risk_pct=req.risk_pct, slippage_pct=req.slippage_pct, rsi_gates=gates,
            above_sma20=req.above_sma20, min_stop_pct=min_stop, max_per_day=req.max_per_day,
            time_zones=req.time_zones and intraday, min_greens=req.min_greens or 1,
            entry_close=req.entry_close, exit_ema10=req.exit_ema10)
        raw = [t for t in stocks.run_stock(req.symbol, full, p) if t.setup_time.date() >= start]
        taken, skipped = stocks.portfolio(raw, p)
    data = [b for b in full if b[0].date() >= start]
    mid = data[0][0] + (data[-1][0] - data[0][0]) / 2
    halves = []
    for name, part in (("First half", [t for t in taken if t.entry_time < mid]), ("Second half", [t for t in taken if t.entry_time >= mid])):
        sm = stocks.summarize(part)
        halves.append({"half": name, **{k: sm[k] for k in ("trades", "win_rate", "avg_r", "net", "max_drawdown")}})
    years: dict[int, list] = {}
    for t in taken:
        years.setdefault(t.entry_time.year, []).append(t)
    return {
        "symbol": req.symbol, "timeframe": tf, "rules": req.rules, "lot_size": lot if req.rules == "index" else None,
        "from": data[0][0].date().isoformat(), "to": data[-1][0].date().isoformat(),
        "bars": len(data), "skipped": skipped, "split_date": mid.date().isoformat(),
        "summary": stocks.summarize(taken), "halves": halves,
        "years": [{"year": y, **{k: v for k, v in stocks.summarize(ts).items() if k in ("trades", "win_rate", "avg_r", "net", "max_drawdown")}}
                  for y, ts in sorted(years.items())],
        "trades": [t.as_dict() for t in taken],
    }


def _index_trades(req: StockRunRequest, tf: str, full: list, bases: dict[str, list], lot: int, min_stop: float):
    """The index One Red engine (2+ greens, 2R target, lots), with the page's RSI rules and filters as a setup gate.
    Trades come back in the stock trade shape so the page shows them the same way."""
    start = base_start(base_of(tf, "index"), req)
    intraday = tf in stock_report.TF_MINUTES
    ok = [True] * len(full)
    for rule in req.rsi_rules:
        vals = _rsi_values(req, tf, full, bases, rule)
        ok = [o and v is not None and rule.low <= v <= rule.high for o, v in zip(ok, vals)]
    if req.above_sma20:
        ma = stocks.sma([b[4] for b in full])
        ok = [o and m is not None and b[4] > m for o, m, b in zip(ok, ma, full)]
    if min_stop:
        ok = [o and b[2] > 0 and (b[2] - b[3]) / b[2] * 100 >= min_stop for o, b in zip(ok, full)]
    passed = {b[0] for b, o in zip(full, ok) if o}
    gated = bool(req.rsi_rules or req.above_sma20 or min_stop)
    p = engine.Params(lot_size=lot, capital=req.capital, risk_pct=req.risk_pct, slippage=req.index_slippage,
                      margin_pct=12.0, min_greens=req.min_greens or 2, gate=(lambda bar: bar[0] in passed) if gated else None)
    src = bases["ONE_MINUTE"] if intraday else bases["ONE_DAY"]
    trades, _ = engine.run(tf, src, p)
    trades = [t for t in trades if t.setup_time.date() >= start]
    if req.time_zones and intraday:
        trades = [t for t in trades if stocks._in_zone(t.entry_time.time())]
    if req.max_per_day:
        per: dict = {}
        kept = []
        for t in trades:
            d = t.entry_time.date()
            if per.get(d, 0) < req.max_per_day:
                per[d] = per.get(d, 0) + 1
                kept.append(t)
        trades = kept
    m = stock_report.TF_MINUTES.get(tf)

    def candle(ts):  # the candle a minute falls in, so the chart markers sit on it
        if not m or ts is None:
            return ts
        k = (ts.hour * 60 + ts.minute - (9 * 60 + 15)) // m
        return dt.datetime.combine(ts.date(), dt.time(9, 15)) + dt.timedelta(minutes=k * m)

    out = []
    for t in trades:
        qty, slip = t.lots * lot, req.index_slippage
        st = stocks.Trade(req.symbol, t.setup_time, t.red_high, t.red_low, candle(t.entry_time), t.entry - slip, t.stop)
        st.exit_time, st.exit = candle(t.exit_time), (t.exit + slip if t.exit is not None else None)
        st.reason = {"STOP_LOSS": stocks.STOP, "TARGET": "TARGET"}.get(t.reason, t.reason)
        st.levels = 1 if t.reason == "TARGET" else 0
        st.qty, st.gross, st.slippage = qty, t.gross, 2 * slip * qty
        st.charges, st.net = {"futures": t.costs}, t.net
        st.r = (st.exit - st.entry) / (st.entry - st.stop0) if st.exit is not None and st.entry > st.stop0 else 0.0
        out.append(st)
    return out, p


async def _run_stock(job_id: str, req: StockRunRequest) -> None:
    job = _jobs[job_id]
    try:
        need = {base_of(tf, req.rules) for tf in req.timeframes}
        need |= {base_of(r.timeframe, req.rules) for r in req.rsi_rules if r.timeframe != "same"}
        if req.rules == "index":
            need.add("ONE_DAY")
        bases: dict[str, list] = {}
        for base in ("ONE_DAY", "FIFTEEN_MINUTE", "FIVE_MINUTE", "ONE_MINUTE"):
            if base in need:
                bases[base] = await _download_stock(job, req.symbol, base, download_start(base, req), req.to_date)
        job.update(phase="testing")
        lot = await _lot_size(req.symbol) if req.rules == "index" else 0
        runs: dict[str, dict] = {}
        for tf in req.timeframes:
            data = series(tf, bases, req.rules)
            first = base_start(base_of(tf, req.rules), req)
            if sum(b[0].date() >= first for b in data) < 2:
                runs[tf] = {"timeframe": tf, "error": "No candles from Angel One for this timeframe"}
                continue
            runs[tf] = await asyncio.to_thread(_test_tf, req, tf, data, bases, lot)
            runs[tf]["_data"] = [b for b in data if b[0].date() >= first]  # chart candles are built when that timeframe is opened
        _stock_results[job_id] = {
            "symbol": req.symbol, "params": req.model_dump(mode="json"),
            "generated_at": dt.datetime.now(IST).isoformat(timespec="seconds"), "runs": runs,
        }
        while len(_stock_results) > 3:
            _stock_results.popitem(last=False)
        job.update(state="done")
    except Exception as exc:  # noqa: BLE001 - shown in the UI
        job.update(state="error", error=str(exc))


def _chart_rows(data: list) -> list[list]:
    closes = [b[4] for b in data]
    ma, rsi = stocks.sma(closes), stocks.rsi14(closes)
    r2 = lambda v: None if v is None else round(v, 2)  # noqa: E731
    return [[b[0].isoformat(timespec="minutes"), r2(b[1]), r2(b[2]), r2(b[3]), r2(b[4]), r2(ma[i]), r2(rsi[i])]
            for i, b in enumerate(data)]


@router.post("/stock-runs")
async def start_stock_run(req: StockRunRequest) -> dict:
    req.symbol = req.symbol.strip().upper()
    if not req.symbol:
        raise HTTPException(400, "pick a stock")
    if not req.timeframes or any(tf not in STOCK_TFS for tf in req.timeframes):
        raise HTTPException(400, f"timeframes must be from {list(STOCK_TFS)}")
    req.timeframes = [tf for tf in STOCK_TFS if tf in req.timeframes]
    for r in req.rsi_rules:
        if r.timeframe not in RSI_TFS:
            raise HTTPException(400, f"RSI timeframe must be one of {list(RSI_TFS)}")
        if r.low > r.high:
            raise HTTPException(400, "RSI: the lower value must not be above the upper value")
    if req.rules not in RULES:
        raise HTTPException(400, f"rules must be one of {list(RULES)}")
    if req.rules == "index" and req.symbol not in INDEX_TOKENS:
        raise HTTPException(400, "the index rules are for NIFTY and BANKNIFTY")
    if req.from_date and req.from_date > req.to_date:
        raise HTTPException(400, "from must not be after to")
    if req.to_date >= dt.datetime.now(IST).date():
        raise HTTPException(400, "to must be before today (today's session is not complete)")
    if any(j["state"] == "running" for j in _jobs.values()):
        raise HTTPException(409, "A run is already in progress")
    jid = uuid.uuid4().hex[:8]
    _jobs[jid] = {"id": jid, "symbol": req.symbol, "state": "running", "done": 0, "total": 0, "error": None, "phase": "downloading", "label": ""}
    while len(_jobs) > 10:
        _jobs.popitem(last=False)
    asyncio.create_task(_run_stock(jid, req))
    return _jobs[jid]


@router.get("/stock-results/{job_id}")
async def get_stock_result(job_id: str) -> dict:
    """Every timeframe's summary (the comparison table)."""
    if job_id not in _stock_results:
        raise HTTPException(404, "no result for this run")
    r = _stock_results[job_id]
    keep = ("timeframe", "rules", "lot_size", "from", "to", "bars", "summary", "error")
    return {**{k: v for k, v in r.items() if k != "runs"},
            "runs": [{k: v for k, v in run.items() if k in keep} for run in r["runs"].values()]}


@router.get("/stock-results/{job_id}/{timeframe}")
async def get_stock_timeframe(job_id: str, timeframe: str) -> dict:
    """One timeframe in full: trades, halves, years and the chart candles."""
    run = _stock_results.get(job_id, {}).get("runs", {}).get(timeframe)
    if not run or "error" in run:
        raise HTTPException(404, "no result for this timeframe")
    # chart (owner: "chart bhi show hona chahiye"): [time, open, high, low, close, sma20, rsi14] per candle
    return {**{k: v for k, v in run.items() if k != "_data"}, "candles": _chart_rows(run["_data"])}
