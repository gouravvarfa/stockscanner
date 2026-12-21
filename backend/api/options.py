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
from backend.services import option_chain, sahi_client
from backend.services.provider_factory import get_angelone_provider, get_live_market_data_service

router = APIRouter(prefix="/api/options", tags=["options"])

STREAM_EVERY = 1.0
MAX_WIDTH = 70  # the whole chain (owner, 2026-12-21: "sari chain dikhni chahiye"): up to 141 strikes, 282 contracts
MAX_EXTRA = 40
SPOT_WAIT_S = 4.0
SAHI_EVERY = 3.0  # SAHI's whole chain (OI, previous OI, IV, Greeks, every strike); its limit is 2 calls/s per user


@router.get("/sahi")
async def sahi_status() -> dict:
    return {"configured": sahi_client.configured(), "error": sahi_client.client.last_error}


async def _sahi_rows(name: str, expiry: str, sent: dict) -> dict | None:
    """SAHI's chain as {"spot", "rows": {strike: [CE leg, PE leg]}} with only the strikes that changed since `sent`;
    None when SAHI is not set up or not answering (the Angel prices still flow)."""
    if not sahi_client.configured():
        return None
    try:
        data = await sahi_client.client.chain(name, expiry)
    except Exception:  # noqa: BLE001  (SAHI down / rate limited: try again next round)
        return None
    rows = {}
    for k, legs in data["strikes"].items():
        row = [legs.get("CE"), legs.get("PE")]
        key = f"{k:g}"
        if sent.get(key) != row:
            sent[key] = row
            rows[key] = row
    return {"spot": data.get("spot"), "rows": rows}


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
        index = await option_chain.get_index()
        data = index.chain(name, expiry)
        if data is None:
            yield msg("status", {"market": state, "error": f"No options for {name}"})
            return
        sahi_sent: dict = {}
        if state != "MARKET_OPEN":  # closed: SAHI's last prices, OI and IV once, so the chain is not empty
            snap = await _sahi_rows(name, data["expiry"], sahi_sent)
            if snap:
                yield msg("sahi", snap)
            yield msg("status", {"market": state})
            return
        spot = await _spot_match(name, data["index"])
        held: list[str] = []
        sahi_task: asyncio.Task | None = None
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
            sahi_task = asyncio.ensure_future(_sahi_rows(name, data["expiry"], sahi_sent))
            sahi_next = 0.0
            loop = asyncio.get_running_loop()
            while True:
                if sahi_task is not None and sahi_task.done():
                    snap = sahi_task.result()
                    sahi_task = None
                    sahi_next = loop.time() + SAHI_EVERY
                    if snap and (snap["rows"] or snap["spot"] is not None):
                        yield msg("sahi", snap)
                elif sahi_task is None and loop.time() >= sahi_next:
                    sahi_task = asyncio.ensure_future(_sahi_rows(name, data["expiry"], sahi_sent))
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
            if sahi_task is not None:
                sahi_task.cancel()
            if held:
                await service.release_many(held)

    return StreamingResponse(event_generator(), media_type="text/event-stream")
