"""
Live market-data API — SSE stream for one symbol at a time, matching the
"chart open subscribes, chart close unsubscribes" flow from the
2026-09-25 WebSocket master prompt. No project-wide SSE/WebSocket infra
existed before this (the rest of the app polls — see scan_job_manager.py's
/partial endpoints), so this is a small, additive, isolated exception:
frontend/src/chart/useLiveChart.ts is the ONLY consumer.

Never exposes Angel One credentials — the frontend only ever sees symbol/
candle/status JSON, never a token/session.
"""
from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter
from starlette.responses import StreamingResponse

from backend.services.provider_factory import get_live_market_data_service

router = APIRouter(prefix="/api/live", tags=["live"])


@router.get("/status")
async def get_status() -> dict:
    service = get_live_market_data_service()
    return {
        "connection_state": service.connection_state,
        "market_state": service.market_state(),
        "last_tick_at": service.last_tick_at.isoformat() if service.last_tick_at else None,
        "subscribed_symbols": service.subscriptions.subscribed_symbols(),
    }


@router.get("/stream/{symbol}")
async def stream_symbol(symbol: str) -> StreamingResponse:
    """One SSE connection = one reference in the SubscriptionManager for
    the lifetime of the HTTP connection — acquired on connect, released
    the moment the client disconnects (chart closed/navigated away/tab
    closed), so a symbol nobody is watching gets unsubscribed automatically
    without any explicit "chart close" call needed from the frontend.

    Hand-rolled SSE (no sse_starlette dependency — the project has no
    prior SSE infra to reuse, and a plain "data: ...\\n\\n" stream over
    FastAPI's own StreamingResponse needs nothing extra in requirements.txt)."""
    symbol = symbol.strip().upper()
    service = get_live_market_data_service()
    queue: asyncio.Queue[dict] = asyncio.Queue(maxsize=50)  # bounded — a slow consumer drops old ticks, never accumulates unbounded (2026-09-25 memory-safety requirement)

    async def on_tick(tick_symbol: str, candles: dict) -> None:
        if tick_symbol != symbol:
            return
        if queue.full():
            try:
                queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        await queue.put(candles)

    async def event_generator():
        await service.subscriptions.acquire(symbol)
        service.add_listener(on_tick)
        try:
            while True:
                candles = await queue.get()
                yield f"event: candle\ndata: {json.dumps(candles)}\n\n"
        finally:
            service.remove_listener(on_tick)
            await service.subscriptions.release(symbol)

    return StreamingResponse(event_generator(), media_type="text/event-stream")


# ---- live Heatmap (2026-12-20, owner: "heatmap automatically or live chale ... subscribe hokar ... jab hmm onn kare
# bus tab on ho") -------------------------------------------------------------------------------------------------
# One SSE connection = one reference on every Heatmap stock for as long as the page has Live switched on; switching it
# off (or closing the page) drops the connection and with it the subscriptions. Every HEATMAP_EVERY seconds the stream
# sends the day change of each stock whose price moved since the last message.
HEATMAP_EVERY = 2.0
HEATMAP_MAX = 900  # Angel One allows 1000 tokens on one connection; charts opened alongside need a few
_WEEKLY_URL = "https://raw.githubusercontent.com/gouravvarfa/stockscanner/main/frontend/public/eod/weekly.json"
_heatmap_syms: dict = {"at": 0.0, "list": []}


async def heatmap_symbols() -> list[str]:
    """The Heatmap's stocks: every sector member of the evening Weekly Sectors report (read from GitHub, kept 30 min)."""
    import time

    import httpx

    if _heatmap_syms["list"] and time.time() - _heatmap_syms["at"] < 1800:
        return _heatmap_syms["list"]
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            data = (await client.get(_WEEKLY_URL)).json()
        syms = sorted({st["symbol"] for sec in data.get("sectors", []) for st in sec.get("stocks", [])})
    except Exception:  # noqa: BLE001
        return _heatmap_syms["list"]
    _heatmap_syms.update(at=time.time(), list=syms[:HEATMAP_MAX])
    return _heatmap_syms["list"]


@router.get("/heatmap")
async def stream_heatmap() -> StreamingResponse:
    from backend.live import market_hours

    service = get_live_market_data_service()

    def msg(event: str, payload: dict) -> str:
        return f"event: {event}\ndata: {json.dumps(payload, separators=(',', ':'))}\n\n"

    async def event_generator():
        state = market_hours.market_state()
        if state != "MARKET_OPEN":
            yield msg("status", {"market": state})  # nothing to subscribe to: the page keeps the closing values
            return
        symbols = await heatmap_symbols()
        if not symbols:
            yield msg("status", {"market": state, "error": "stock list unavailable"})
            return
        await service.acquire_many(symbols)
        sent: dict[str, float] = {}
        try:
            yield msg("status", {"market": state, "symbols": len(symbols), "connection": service.connection_state})
            while True:
                await asyncio.sleep(HEATMAP_EVERY)
                changed = {}
                for sym, (ltp, prev) in service.quotes(symbols).items():
                    if sent.get(sym) == ltp:
                        continue
                    sent[sym] = ltp
                    changed[sym] = [ltp, round((ltp / prev - 1) * 100, 2) if prev else None]
                if changed:
                    yield msg("quotes", {"q": changed})
                if market_hours.market_state() != "MARKET_OPEN":
                    yield msg("status", {"market": market_hours.market_state()})
                    return
        finally:
            await service.release_many(symbols)

    return StreamingResponse(event_generator(), media_type="text/event-stream")
