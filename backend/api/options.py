"""Option Simulator API (2026-12-21, owner: "ek proper option simulator banao" - live paper trading in NIFTY, BANKNIFTY and
F&O stock options). Contracts come from Angel One's instrument file (backend/services/option_chain.py) and prices from
the live WebSocket - no REST price calls. Orders, positions and P&L are kept in the browser: this server holds no
trades (Render's disk is wiped on every restart)."""
from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, HTTPException, Query
from starlette.responses import StreamingResponse

from backend.providers.angelone_scrip_master import ScripMatch
from backend.services import option_chain
from backend.services.provider_factory import get_angelone_provider, get_live_market_data_service

router = APIRouter(prefix="/api/options", tags=["options"])

STREAM_EVERY = 1.0
MAX_WIDTH = 70  # the whole chain (owner, 2026-12-21: "sari chain dikhni chahiye"): up to 141 strikes, 282 contracts
MAX_EXTRA = 40
SPOT_WAIT_S = 4.0


@router.get("/underlyings")
async def underlyings() -> dict:
    return (await option_chain.get_index()).underlyings()


@router.get("/chain")
async def chain(name: str, expiry: str | None = None) -> dict:
    data = (await option_chain.get_index()).chain(name.strip().upper(), expiry)
    if data is None:
        raise HTTPException(404, f"No options found for {name}")
    return data


async def _spot_match(name: str, is_index: bool) -> ScripMatch | None:
    provider = get_angelone_provider()
    return await provider.resolve_index(name) if is_index else await provider.resolve_equity(name)


@router.get("/stream")
async def stream(
    name: str, expiry: str | None = None, center: float | None = None, width: int = Query(12, ge=2, le=MAX_WIDTH),
    extra: str = "",
) -> StreamingResponse:
    """Live prices of the underlying, `width` strikes either side of the at-the-money one (CE and PE), and the contracts
    in `extra` (comma-separated trading symbols: the open positions). Every STREAM_EVERY seconds: the prices that moved."""
    from backend.live import market_hours

    service = get_live_market_data_service()
    name = name.strip().upper()

    def msg(event: str, payload: dict) -> str:
        return f"event: {event}\ndata: {json.dumps(payload, separators=(',', ':'))}\n\n"

    async def event_generator():
        state = market_hours.market_state()
        if state != "MARKET_OPEN":
            yield msg("status", {"market": state})
            return
        index = await option_chain.get_index()
        data = index.chain(name, expiry)
        if data is None:
            yield msg("status", {"market": state, "error": f"No options for {name}"})
            return
        spot = await _spot_match(name, data["index"])
        held: list[str] = []
        try:
            if spot is not None:
                await service.acquire_many([name], {name: spot})
                held.append(name)
            mid = center
            if mid is None and spot is not None:  # the at-the-money strike from the first live price
                for _ in range(int(SPOT_WAIT_S / 0.25)):
                    q = service.quotes([name]).get(name)
                    if q:
                        mid = q[0]
                        break
                    await asyncio.sleep(0.25)
            strikes = data["strikes"]
            if mid is None:
                mid = strikes[len(strikes) // 2]["strike"]
            rows = option_chain.window(strikes, mid, width)
            syms = {r[k] for r in rows for k in ("CE", "PE") if k in r}
            syms |= {s for s in extra.split(",")[:MAX_EXTRA] if s in index.by_symbol}
            contracts = {s: ScripMatch(token=index.by_symbol[s].token, trading_symbol=s, exch_seg="NFO") for s in syms}
            await service.acquire_many(sorted(contracts), contracts)
            held.extend(sorted(contracts))
            yield msg("status", {"market": state, "spot": spot is not None, "from": rows[0]["strike"] if rows else None,
                                 "to": rows[-1]["strike"] if rows else None, "contracts": len(contracts)})
            sent: dict[str, list] = {}
            while True:
                changed = {}
                details = service.details(held)
                for sym, (ltp, prev) in service.quotes(held).items():
                    vol, oi, oi_chg = details.get(sym, (None, None, None))
                    row = [ltp, prev, vol, oi, None if oi_chg is None else round(oi_chg, 2)]  # price, prev close, volume, OI, OI %
                    if sent.get(sym) != row:
                        sent[sym] = row
                        changed[sym] = row
                if changed:
                    yield msg("quotes", {"q": changed})
                if market_hours.market_state() != "MARKET_OPEN":
                    yield msg("status", {"market": market_hours.market_state()})
                    return
                await asyncio.sleep(STREAM_EVERY)
        finally:
            if held:
                await service.release_many(held)

    return StreamingResponse(event_generator(), media_type="text/event-stream")
