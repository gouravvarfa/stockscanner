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
