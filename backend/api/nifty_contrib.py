"""Nifty 50 contributors: which stocks moved the Nifty, by how many points (see backend/services/nifty_contrib.py)."""
from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, Query
from starlette.responses import StreamingResponse

from backend.services import nifty_contrib
from backend.services.provider_factory import get_angelone_provider, get_live_market_data_service

router = APIRouter(prefix="/api/nifty", tags=["nifty"])
LIVE_EVERY = 2.0


@router.get("/contributors")
async def get_contributors(days: int = Query(30, ge=1, le=60)) -> dict:
    """The last `days` sessions, newest first, each with every stock's points."""
    return await nifty_contrib.days(get_angelone_provider(), days)


@router.get("/contributors/live")
async def stream_contributors() -> StreamingResponse:
    """In market hours: today's contributors from Angel One's live ticks, every LIVE_EVERY seconds (SSE)."""
    from backend.live import market_hours

    service = get_live_market_data_service()

    def msg(event: str, payload: dict) -> str:
        return f"event: {event}\ndata: {json.dumps(payload, separators=(',', ':'))}\n\n"

    async def event_generator():
        state = market_hours.market_state()
        if state != "MARKET_OPEN":
            yield msg("status", {"market": state})
            return
        f, sectors, fitted = await nifty_contrib.factors(get_angelone_provider())
        syms = list(f)
        await service.acquire_many(syms)
        await service.subscriptions.acquire(nifty_contrib.INDEX)
        try:
            yield msg("status", {"market": state, "fitted_at": fitted})
            last = None
            while True:
                await asyncio.sleep(LIVE_EVERY)
                q = service.quotes(syms + [nifty_contrib.INDEX])
                prev = {s: p for s, (_, p) in q.items() if p}
                now = {s: ltp for s, (ltp, _) in q.items()}
                rows = nifty_contrib.contributions(f, prev, now, sectors)
                idx = q.get(nifty_contrib.INDEX)
                payload = {"rows": rows, "sum": round(sum(r["pts"] for r in rows), 1),
                           "nifty": idx[0] if idx else None,
                           "nifty_change": round(idx[0] - idx[1], 1) if idx and idx[1] else None}
                if rows and payload != last:
                    last = payload
                    yield msg("live", payload)
                if market_hours.market_state() != "MARKET_OPEN":
                    yield msg("status", {"market": market_hours.market_state()})
                    return
        finally:
            await service.release_many(syms)
            await service.subscriptions.release(nifty_contrib.INDEX)

    return StreamingResponse(event_generator(), media_type="text/event-stream")
