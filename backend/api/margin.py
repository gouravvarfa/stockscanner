"""Real broker margin for the chart's Long / Short tool (owner, 2026-12-22: "intraday ki price proper aani chahiye").

GET /api/margin/{symbol}?price=&side=long|short -> what Angel One blocks for 1 share intraday, 1 share delivery and
1 lot of the nearest future, at that price. Cached a few minutes per symbol and price. Planning only - no order.
"""
from __future__ import annotations

import logging
import time

from fastapi import APIRouter, HTTPException, Query

from backend.providers import angelone_client
from backend.services import provider_factory

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/margin", tags=["margin"])
_cache: dict[tuple, tuple[float, dict]] = {}
TTL = 300.0


async def _one(session, exchange: str, token: str, qty: int, price: float, product: str, side: str) -> float | None:
    try:
        data = await angelone_client.get_margin(session, [{
            "exchange": exchange, "qty": qty, "price": price, "productType": product, "token": token,
            "tradeType": "BUY" if side == "long" else "SELL", "orderType": "LIMIT"}])
        v = data.get("totalMarginRequired")
        return float(v) if v is not None else None
    except Exception as exc:  # noqa: BLE001 - one missing figure never fails the others
        logger.warning("margin %s %s %s: %s", exchange, token, product, exc)
        return None


@router.get("/{symbol}")
async def margin(symbol: str, price: float = Query(..., gt=0), side: str = Query("long", pattern="^(long|short)$"),
                 lot: int = Query(0, ge=0)) -> dict:
    sym = symbol.strip().upper()
    key = (sym, round(price, 1), side, lot)
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < TTL:
        return hit[1]
    provider = provider_factory.get_angelone_provider()
    eq = await provider.resolve_equity(sym)
    fut = await provider.resolve_stock_future(sym)
    if eq is None and fut is None:
        raise HTTPException(404, f"{sym} not found")
    session = await provider.get_session()
    out: dict = {"symbol": sym, "price": price, "side": side, "source": "Angel One margin calculator"}
    if eq is not None:
        # 100 shares, so the per-share figure keeps its paise
        mis = await _one(session, "NSE", eq.token, 100, price, "INTRADAY", side)
        cnc = await _one(session, "NSE", eq.token, 100, price, "DELIVERY", side)
        out["intraday_per_share"] = round(mis / 100, 4) if mis else None
        out["delivery_per_share"] = round(cnc / 100, 4) if cnc else None
        out["intraday_leverage"] = round(price / (mis / 100), 2) if mis else None
    if fut is not None:
        out["future"] = fut.trading_symbol
        if lot:
            out["lot_size"] = int(lot)
            nrml = await _one(session, "NFO", fut.token, int(lot), price, "CARRYFORWARD", side)
            mis_f = await _one(session, "NFO", fut.token, int(lot), price, "INTRADAY", side)
            out["future_per_lot"] = round(nrml, 2) if nrml else None
            out["future_intraday_per_lot"] = round(mis_f, 2) if mis_f else None
    _cache[key] = (time.time(), out)
    return out
