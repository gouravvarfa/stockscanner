"""
Resolves NIFTY/BANKNIFTY/stock symbols to Angel One's exchange + instrument
token, via Angel One's own public instrument master file (no auth, no market
prices — just a symbol directory). Same real source URL as Angel One's
published SmartAPI docs.
"""
from __future__ import annotations

import asyncio
import json
import re
from dataclasses import dataclass

import httpx

from backend.core.cache import cache

SCRIP_MASTER_URL = "https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json"
CACHE_KEY = "angelone:scrip_master:v7"  # v7: + CDS USD/INR futures for the USD/INR chart; v6: + MCX crude/natural gas/base metals for Gann (v5: BSE SENSEX futures)
CACHE_TTL_SECONDS = 24 * 3600

# NSE: equities ("") + indices ("AMXIDX"). NFO: stock futures ("FUTSTK") and
# index futures ("FUTIDX", e.g. NIFTY/BANKNIFTY) — options ("OPTSTK"/"OPTIDX")
# are deliberately excluded, this project never trades options.
RELEVANT_NSE_TYPES = {"", "AMXIDX"}
RELEVANT_NFO_TYPES = {"FUTSTK", "FUTIDX"}
# BSE index futures (BFO segment, Top-Bottom only): just SENSEX. Every other BFO row is dropped.
RELEVANT_BFO_INDEX_FUTURES = {"SENSEX"}

# MCX commodity futures (Top-Bottom only): the gold and silver family. `FUTCOM` rows of every other commodity
# are dropped so the cached master stays small. Value = rupees of profit/loss per 1.00 price point per lot,
# from MCX's contract specs (price quote unit vs lot size) — Angel One's own `lotsize` is the lot in the
# trading unit (e.g. 1 for GOLD = 1 kg, quoted per 10 g), so it cannot be used as the P&L multiplier:
#   GOLD 1 kg (quote /10 g) -> 100 | GOLDM 100 g (quote /10 g) -> 10 | GOLDGUINEA 8 g (quote /8 g) -> 1
#   GOLDPETAL 1 g (quote /1 g) -> 1 | SILVER 30 kg (quote /kg) -> 30 | SILVERM 5 kg -> 5 | SILVERMIC 1 kg -> 1
RELEVANT_MCX_TYPES = {"FUTCOM"}
# Gann Time Dates (2026-11-22) also reads these MCX futures; Top-Bottom's search stays on COMMODITY_POINT_VALUE only.
GANN_MCX_COMMODITIES = {"GOLD", "SILVER", "CRUDEOIL", "NATURALGAS", "COPPER", "ZINC", "ALUMINIUM", "LEAD"}
COMMODITY_POINT_VALUE: dict[str, int] = {
    "GOLD": 100, "GOLDM": 10, "GOLDGUINEA": 1, "GOLDPETAL": 1,
    "SILVER": 30, "SILVERM": 5, "SILVERMIC": 1,
}


@dataclass
class ScripMatch:
    token: str
    trading_symbol: str
    exch_seg: str


# The raw scrip master is ~35 MB of JSON (~150k rows) and parsing it peaks at
# roughly 200+ MB of Python objects. A scan runs several stocks concurrently and
# they all resolve their symbol on the very first call, before anything is
# cached — without single-flight every one of them would download + parse its
# own copy at the same moment (4x the peak), which exhausts a small (512 MB)
# host. So concurrent callers share ONE in-flight download.
_inflight: dict[int, "asyncio.Future[list[dict]]"] = {}


def _is_bse_index_future(row: dict) -> bool:
    return (row.get("exch_seg") == "BFO" and row.get("instrumenttype") == "FUTIDX"
            and row.get("name") in RELEVANT_BFO_INDEX_FUTURES)


def _is_relevant(row: dict) -> bool:
    return (
        (row.get("exch_seg") == "NSE" and row.get("instrumenttype") in RELEVANT_NSE_TYPES)
        or (row.get("exch_seg") == "NFO" and row.get("instrumenttype") in RELEVANT_NFO_TYPES)
        or _is_bse_index_future(row)
        or (row.get("exch_seg") == "MCX" and row.get("instrumenttype") in RELEVANT_MCX_TYPES
            and (row.get("name") in COMMODITY_POINT_VALUE or row.get("name") in GANN_MCX_COMMODITIES))
        or _is_currency_future(row)
    )


# USD/INR chart (2026-12-18): the monthly USD/INR futures on NSE's currency segment (CDS), e.g. "USDINR26DECFUT".
# Weekly contracts ("USDINR26D24FUT") and options are left out; only a couple of dozen rows are kept.
CURRENCY_FUTURES = {"USDINR"}
_MONTHLY_CURRENCY_FUTURE = re.compile(r"[A-Z]{6}\d{2}[A-Z]{3}FUT")


def _is_currency_future(row: dict) -> bool:
    return (
        row.get("exch_seg") == "CDS"
        and row.get("name") in CURRENCY_FUTURES
        and bool(_MONTHLY_CURRENCY_FUTURE.fullmatch(str(row.get("symbol", ""))))
    )


async def resolve_currency_future(name: str, today: "dt.date | None" = None) -> ScripMatch | None:
    """name e.g. 'USDINR' -> the front-month CDS future (the one with the most trading), rolled to the next
    month in the last 3 days before expiry. Angel One keeps no expired contracts, so this is the only series."""
    import datetime as dt

    today = today or dt.date.today()
    rows = await _fetch_scrip_master()
    live = sorted(
        (row for row in rows if _is_currency_future(row) and row.get("name") == name
         and _parse_expiry(row.get("expiry", "")).date() >= today),
        key=lambda row: _parse_expiry(row.get("expiry", "")),
    )
    if not live:
        return None
    pick = live[1] if len(live) > 1 and (_parse_expiry(live[0]["expiry"]).date() - today).days < 3 else live[0]
    return ScripMatch(token=pick["token"], trading_symbol=pick["symbol"], exch_seg="CDS")


def _keep_relevant(obj: dict) -> dict | None:
    """json object_hook: runs on every row AS IT IS PARSED, so the ~140k irrelevant rows are dropped at once
    instead of all being built first and filtered afterwards (that peaked at ~240 MB; this peaks at ~90 MB)."""
    if "exch_seg" in obj and not _is_relevant(obj):
        return None
    return obj


async def _download_and_filter() -> list[dict]:
    async with httpx.AsyncClient(timeout=60.0) as client:
        response = await client.get(SCRIP_MASTER_URL)
    response.raise_for_status()
    body = response.content
    del response  # the response object holds a second copy of the raw body
    rows = json.loads(body, object_hook=_keep_relevant)
    del body  # drop the 35 MB raw body as soon as it is parsed
    filtered = [row for row in rows if row is not None and _is_relevant(row)]
    del rows
    cache.set(CACHE_KEY, filtered, CACHE_TTL_SECONDS)
    return filtered


async def _fetch_scrip_master() -> list[dict]:
    cached = cache.get(CACHE_KEY)
    if cached is not None:
        return cached

    loop = asyncio.get_running_loop()
    key = id(loop)
    task = _inflight.get(key)
    if task is None or task.done():
        task = loop.create_task(_download_and_filter())
        _inflight[key] = task
    return await task


async def resolve_index(name: str) -> ScripMatch | None:
    """name e.g. 'NIFTY', 'BANKNIFTY' (Angel's index `name` field, not the tradingsymbol)."""
    rows = await _fetch_scrip_master()
    for row in rows:
        if row.get("instrumenttype") == "AMXIDX" and row.get("name") == name:
            return ScripMatch(token=row["token"], trading_symbol=row["symbol"], exch_seg="NSE")
    return None


# NSE cash-segment series, in preference order. "EQ" is the normal rolling
# segment; "BE"/"BZ" are the trade-to-trade/surveillance series — still real,
# fully tradable cash listings with the same historical-candle support, and
# the ONLY listing for stocks such as HEG, HFCL, STLTECH and INDIAGLYCO.
# Matching "-EQ" alone silently made ~240 NSE stocks unresolvable.
EQUITY_SERIES = ("EQ", "BE", "BZ")


async def resolve_equity(symbol: str) -> ScripMatch | None:
    """symbol e.g. 'RELIANCE' -> resolves its NSE cash listing (EQ, else BE/BZ)."""
    rows = await _fetch_scrip_master()
    by_series: dict[str, dict] = {}
    for row in rows:
        if row.get("instrumenttype") != "" or row.get("name") != symbol:
            continue
        series = str(row.get("symbol", "")).rpartition("-")[2]
        if series in EQUITY_SERIES:
            by_series.setdefault(series, row)

    for series in EQUITY_SERIES:
        row = by_series.get(series)
        if row is not None:
            return ScripMatch(token=row["token"], trading_symbol=row["symbol"], exch_seg="NSE")
    return None


async def resolve_equities(symbols: list[str]) -> dict[str, ScripMatch]:
    """Many symbols at once (live Heatmap, 2026-12-20: ~660 stocks) in ONE pass over the scrip master, the same
    EQ / BE / BZ preference as resolve_equity - instead of one full scan per symbol."""
    want = set(symbols)
    by_name: dict[str, dict[str, dict]] = {}
    for row in await _fetch_scrip_master():
        name = row.get("name")
        if row.get("instrumenttype") != "" or name not in want:
            continue
        series = str(row.get("symbol", "")).rpartition("-")[2]
        if series in EQUITY_SERIES:
            by_name.setdefault(name, {}).setdefault(series, row)
    out: dict[str, ScripMatch] = {}
    for name, rows in by_name.items():
        for series in EQUITY_SERIES:
            row = rows.get(series)
            if row is not None:
                out[name] = ScripMatch(token=row["token"], trading_symbol=row["symbol"], exch_seg="NSE")
                break
    return out


async def resolve_stock_future(symbol: str) -> ScripMatch | None:
    """
    symbol e.g. 'RELIANCE' -> resolves the NEAREST-EXPIRY NFO stock future
    (FUTSTK) contract for that underlying. Returns None if the symbol has no
    listed futures contract (not every NIFTY 200 stock has one) — callers
    must treat that as "unavailable for this symbol", never fabricate one.
    """
    import datetime as dt

    rows = await _fetch_scrip_master()
    candidates = [
        row for row in rows
        if row.get("exch_seg") == "NFO" and row.get("instrumenttype") == "FUTSTK" and row.get("name") == symbol
    ]
    if not candidates:
        return None

    def _expiry_key(row: dict) -> dt.datetime:
        try:
            return dt.datetime.strptime(row.get("expiry", ""), "%d%b%Y")
        except ValueError:
            return dt.datetime.max  # unparsable expiry sorts last, never picked over a real one

    nearest = min(candidates, key=_expiry_key)
    return ScripMatch(token=nearest["token"], trading_symbol=nearest["symbol"], exch_seg="NFO")


def _parse_expiry(raw: str) -> "dt.datetime":
    import datetime as dt

    try:
        return dt.datetime.strptime(raw, "%d%b%Y")
    except ValueError:
        return dt.datetime.max


@dataclass
class FutureContract:
    underlying: str  # scrip master "name" — e.g. "RELIANCE", "NIFTY"
    trading_symbol: str  # e.g. "RELIANCE29SEP26FUT"
    token: str
    exch_seg: str  # "NFO" (stock/index futures), "BFO" (SENSEX futures) or "MCX" (gold/silver futures)
    expiry: str  # ISO date "2026-09-29"
    is_index: bool  # True for FUTIDX (NIFTY/BANKNIFTY/...), False for FUTSTK
    lot_size: int  # real exchange lot size, straight from Angel One's own scrip master — never guessed
    commodity: bool = False  # True for MCX gold/silver futures
    point_value: int = 0  # commodities only: rupees per 1.00 price point per lot (see COMMODITY_POINT_VALUE)


async def search_futures(query: str, limit: int = 25) -> list[FutureContract]:
    """
    Every live NFO futures contract (stock or index) whose underlying name
    starts with `query` (case-insensitive) — used by the Top-Bottom
    Backtesting module's futures search box. Deliberately NEVER returns
    equity/cash, ETF, mutual fund, or option contracts: this module only
    ever operates on FUTSTK/FUTIDX rows from Angel One's own live scrip
    master, so no symbol here can be anything but a real, currently listed
    futures contract.
    """
    import datetime as dt  # noqa: F401 (re-imported for _parse_expiry's annotation)

    q = query.strip().upper()
    if not q:
        return []

    rows = await _fetch_scrip_master()
    matches = [
        row
        for row in rows
        if (
            (row.get("exch_seg") == "NFO" and row.get("instrumenttype") in RELEVANT_NFO_TYPES)
            or _is_bse_index_future(row)
            or (row.get("exch_seg") == "MCX" and row.get("instrumenttype") in RELEVANT_MCX_TYPES
                and row.get("name") in COMMODITY_POINT_VALUE)
        )
        and str(row.get("name", "")).upper().startswith(q)
    ]
    matches.sort(key=lambda r: (r["name"], _parse_expiry(r.get("expiry", ""))))
    return [
        FutureContract(
            underlying=row["name"],
            trading_symbol=row["symbol"],
            token=row["token"],
            exch_seg=row.get("exch_seg", "NFO"),
            expiry=_parse_expiry(row.get("expiry", "")).date().isoformat(),
            is_index=row.get("instrumenttype") == "FUTIDX",
            lot_size=int(float(row.get("lotsize") or 0)),
            commodity=row.get("exch_seg") == "MCX",
            point_value=COMMODITY_POINT_VALUE.get(row.get("name"), 0) if row.get("exch_seg") == "MCX" else 0,
        )
        for row in matches[:limit]
    ]


async def mcx_commodity_contracts(name: str) -> list[tuple[str, "dt.datetime"]]:
    """(token, expiry) of every live MCX futures contract of one commodity (GOLD, CRUDEOIL...), nearest first."""
    rows = await _fetch_scrip_master()
    out = [(r["token"], _parse_expiry(r.get("expiry", ""))) for r in rows
           if r.get("exch_seg") == "MCX" and r.get("instrumenttype") in RELEVANT_MCX_TYPES and r.get("name") == name]
    return sorted(out, key=lambda x: x[1])


async def future_contracts(name: str) -> list[FutureContract]:
    """Every live futures contract of exactly one underlying (RELIANCE, not RELIANCEPP...), nearest expiry first.
    Futures Charts (2026-12-28, owner: "alag alag stock laga du waha par futures me")."""
    n = name.strip().upper()
    if not n:
        return []
    rows = [c for c in await search_futures(n, limit=500) if c.underlying.upper() == n and not c.commodity]
    return sorted(rows, key=lambda c: c.expiry)


async def front_future(name: str, today: "dt.date | None" = None) -> FutureContract | None:
    """The front-month contract: the nearest one that has not expired yet (its expiry day included)."""
    import datetime as dt

    day = today or dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30))).date()
    return next((c for c in await future_contracts(name) if dt.date.fromisoformat(c.expiry) >= day), None)


async def get_future_contracts(underlying: str) -> list[FutureContract]:
    """All live expiries for one underlying (e.g. all RELIANCE FUT contracts), nearest first."""
    return await search_futures(underlying, limit=50)


async def resolve_future_contract(underlying: str, expiry: str) -> FutureContract | None:
    """expiry: ISO date string ('2026-09-29') matching one of the live contracts' expiry exactly."""
    for c in await get_future_contracts(underlying):
        if c.underlying.upper() == underlying.strip().upper() and c.expiry == expiry:
            return c
    return None
