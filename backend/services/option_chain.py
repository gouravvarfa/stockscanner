"""Option contracts for the Option Simulator (2026-12-21, owner: "ek proper option simulator banao" - live paper trading in
NIFTY, BANKNIFTY and F&O stock options).

The main scrip-master cache leaves options out to stay small. This module reads the same public Angel One instrument
file only when the simulator is used, keeps just the NFO options expiring in the next EXPIRY_DAYS days as compact
tuples (~37k rows, ~10 MB), and holds them for 12 hours. No prices here: live prices come from the WebSocket.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import json
import re
from dataclasses import dataclass

import httpx

from backend.core.cache import cache

SCRIP_MASTER_URL = "https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json"
CACHE_KEY = "angelone:options:v1"
CACHE_TTL_SECONDS = 12 * 3600
INDEX_NAMES = ("NIFTY", "BANKNIFTY")
EXPIRY_DAYS = 75


@dataclass(frozen=True)
class Contract:
    name: str
    expiry: str  # ISO date
    strike: float
    kind: str  # "CE" / "PE"
    token: str
    symbol: str
    lot: int


def _expiry(raw: str) -> dt.date | None:
    try:
        return dt.datetime.strptime(raw, "%d%b%Y").date()
    except ValueError:
        return None


# One instrument object, picked out of the raw file without parsing the other ~110k rows (json with an object hook
# took ~6 s of CPU for the whole file; this finds the ~41k NFO options in well under a second).
_OPTION_ROW = re.compile(rb'\{[^{}]*?"instrumenttype":"OPT(?:IDX|STK)","exch_seg":"NFO"[^{}]*?\}')


def _parse(body: bytes, today: dt.date) -> list[Contract]:
    last = today + dt.timedelta(days=EXPIRY_DAYS)
    out: list[Contract] = []
    for raw in _OPTION_ROW.findall(body):
        try:
            obj = json.loads(raw)
        except ValueError:
            continue
        if obj.get("instrumenttype") == "OPTIDX" and obj.get("name") not in INDEX_NAMES:
            continue
        exp = _expiry(obj.get("expiry", ""))
        sym = obj.get("symbol", "")
        if exp is None or not (today <= exp <= last) or sym[-2:] not in ("CE", "PE"):
            continue
        try:
            out.append(Contract(name=obj["name"], expiry=exp.isoformat(), strike=round(float(obj["strike"]) / 100.0, 2),
                                kind=sym[-2:], token=obj["token"], symbol=sym, lot=int(float(obj.get("lotsize") or 0))))
        except (KeyError, ValueError):
            continue
    return out


class OptionIndex:
    def __init__(self, contracts: list[Contract]) -> None:
        self.by_name: dict[str, dict[str, list[Contract]]] = {}
        self.by_symbol: dict[str, Contract] = {}
        for c in contracts:
            self.by_name.setdefault(c.name, {}).setdefault(c.expiry, []).append(c)
            self.by_symbol[c.symbol] = c
        for exps in self.by_name.values():
            for lst in exps.values():
                lst.sort(key=lambda c: (c.strike, c.kind))

    def underlyings(self) -> dict:
        names = sorted(self.by_name)
        return {"indices": [n for n in INDEX_NAMES if n in self.by_name], "stocks": [n for n in names if n not in INDEX_NAMES]}

    def expiries(self, name: str) -> list[str]:
        return sorted(self.by_name.get(name, {}))

    def chain(self, name: str, expiry: str | None = None) -> dict | None:
        exps = self.expiries(name)
        if not exps:
            return None
        expiry = expiry if expiry in exps else exps[0]
        rows: dict[float, dict] = {}
        lot = 0
        for c in self.by_name[name][expiry]:
            rows.setdefault(c.strike, {"strike": c.strike})[c.kind] = c.symbol
            lot = lot or c.lot
        return {"name": name, "expiry": expiry, "expiries": exps, "lot": lot, "index": name in INDEX_NAMES,
                "strikes": [rows[k] for k in sorted(rows)]}


_inflight: dict[int, "asyncio.Future[OptionIndex]"] = {}


async def _download() -> OptionIndex:
    async with httpx.AsyncClient(timeout=60.0) as client:
        response = await client.get(SCRIP_MASTER_URL)
    response.raise_for_status()
    body = response.content
    del response
    index = OptionIndex(await asyncio.to_thread(_parse, body, dt.date.today()))
    del body
    cache.set(CACHE_KEY, index, CACHE_TTL_SECONDS)
    return index


async def get_index() -> OptionIndex:
    cached = cache.get(CACHE_KEY)
    if cached is not None:
        return cached
    loop = asyncio.get_running_loop()
    task = _inflight.get(id(loop))
    if task is None or task.done():
        task = loop.create_task(_download())
        _inflight[id(loop)] = task
    return await asyncio.shield(task)  # a caller that goes away (a closed page) must not cancel the shared download


def window(strikes: list[dict], center: float, width: int) -> list[dict]:
    """The `width` strikes either side of the one nearest `center`."""
    if not strikes:
        return []
    i = min(range(len(strikes)), key=lambda k: abs(strikes[k]["strike"] - center))
    return strikes[max(0, i - width): i + width + 1]
