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
import logging

from fastapi import APIRouter
from starlette.responses import StreamingResponse

from backend.services.provider_factory import get_live_market_data_service

logger = logging.getLogger(__name__)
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


# ---- live One Red entry alerts (2026-12-21, owner: "Entry ka trigger ... zaroor live hona chahiye ... alret tayar
# karo ... pop up bhi scanner me") ---------------------------------------------------------------------------------
# The evening One Red list (one_red.json) holds setups still waiting for their entry: above the red candle's high
# (+ 5 paise). In market hours this stream subscribes those stocks on Angel One's WebSocket - no REST calls - and the
# moment a price trades at or above a setup's entry it sends a "trigger". Triggers seen today are kept here for the
# day, so a page opened later still gets the ones that came while any page was watching (not ones from before that:
# the WebSocket feed has no day high, and Render may have been asleep).
ONE_RED_EVERY = 2.0
ONE_RED_MAX = 150  # tokens next to the Heatmap's (Angel One allows 1000 on one connection)
_ONE_RED_URL = "https://raw.githubusercontent.com/gouravvarfa/stockscanner/main/frontend/public/eod/one_red.json"
_one_red_list: dict = {"at": 0.0, "as_of": None, "pending": [], "watch": []}
_strat_close: dict = {"day": None, "q": {}}  # Live Strategies: today's closing prices, kept after 15:30
# One Red candles of the latest session, from Angel One (kept after the close). "day" = that session's date; "final" =
# built after the close (by a stream that saw it, or from a snapshot most stocks answered), so it is not built again.
_one_red_today: dict = {"day": None, "rows": [], "final": False}
ONE_RED_WATCH_MAX = 150
# 2026-12-29 (owner: "laurus lab update kyu nhi hua kal one red hogya hai"): a closed-market snapshot waits this long for
# Angel One - a cold start logs in and opens the WebSocket first; 10 s was too short and an empty list was then kept.
ONE_RED_SNAPSHOT_WAIT = 25
_one_red_hits: dict = {"day": None, "hits": {}}


BIG_RALLY = 10.0  # % - never hidden as sideways (owner, 2026-12-23: "badi rallies wale toh mat hatao"); see Scanner.tsx


def keep_grade(r: dict) -> bool:
    """Sideways stocks are left out of the live lists unless their rally is a big one."""
    return r.get("grade") != "side" or (r.get("rally_pct") or 0) >= BIG_RALLY


def one_red_pending(payload: dict) -> list[dict]:
    """Setups of the evening list still waiting for their entry (new or waiting), the strongest rallies first - only
    stocks of a strong or a leading sector (owner, 2026-12-21: "notification bhot aarahi hai ... hame bus strong sector
    or leading sector ke hi toh chahiye")."""
    rows = [r for r in payload.get("signals", []) if r.get("status") in ("new", "waiting") and r.get("entry")
            and (r.get("strong_sector") or r.get("leading_sector")) and keep_grade(r)]
    # sideways stocks are left out (owner, 2026-12-23: "ese one red nhi chahiye" on VBL); weekly / monthly have no grade
    rows.sort(key=lambda r: -(r.get("rally_pct") or 0))
    return [{"symbol": r["symbol"], "tf": r.get("tf", "1d"), "entry": float(r["entry"]), "stop": float(r["stop"]),
             "red_date": r.get("red_date"), "fno": bool(r.get("fno")), "leading_sector": bool(r.get("leading_sector")),
             "strong_sector": bool(r.get("strong_sector")), "sector": r.get("sector"), "grade": r.get("grade")} for r in rows]


def one_red_watch(payload: dict) -> list[dict]:
    """Rallies still running at the last close (strong / leading sectors): a red candle today makes a new One Red."""
    rows = [r for r in payload.get("watch", []) if (r.get("strong_sector") or r.get("leading_sector"))
            and keep_grade(r)]
    rows.sort(key=lambda r: -(r.get("rally_pct") or 0))
    return [{"symbol": r["symbol"], "greens": r.get("greens"), "rally_pct": r.get("rally_pct"), "fno": bool(r.get("fno")),
             "leading_sector": bool(r.get("leading_sector")), "strong_sector": bool(r.get("strong_sector")),
             "sector": r.get("sector"), "grade": r.get("grade")} for r in rows[:ONE_RED_WATCH_MAX]] + one_red_watch_hi(payload)


def one_red_watch_hi(payload: dict, today: str | None = None) -> list[dict]:
    """Weekly / monthly rallies (evening file's watch_hi): the current period's rally and its open / high / low so
    far when today is in the same week / month as the file's last day, else the rally for a new period."""
    import pandas as pd

    from backend.eod.one_red_scan import HIGHER

    day = pd.Timestamp(today or _ist_today())
    out = []
    for r in payload.get("watch_hi", []):
        cfg = HIGHER.get(r.get("tf"))
        if not cfg:
            continue
        same = str(day.to_period(cfg["period"])) == r.get("period")
        x = r.get("cur") if same else r.get("nxt")
        if not x:
            continue
        out.append({"symbol": r["symbol"], "tf": r["tf"], "greens": x["greens"], "rally_pct": x["rally_pct"],
                    "rally_from": x["rally_from"], "turnover_cr": r.get("turnover_cr"), "a_group": bool(r.get("a_group")),
                    "fno": bool(r.get("fno")), "leading_sector": bool(r.get("leading_sector")),
                    "strong_sector": bool(r.get("strong_sector")), "sector": r.get("sector"),
                    "p_open": x.get("open") if same else None, "p_high": x.get("high") if same else None,
                    "p_low": x.get("low") if same else None})
    out.sort(key=lambda w: -(w["rally_pct"] or 0))
    return out[:ONE_RED_WATCH_MAX]


def one_red_forming(watch: list[dict], quotes: dict, ohlc: dict) -> list[dict]:
    """(owner, 2026-12-21: "one red angel one se leliya karo ... market ke dauran hi") Watch stocks whose candle is red
    right now (live price below today's open): the One Red of today if it closes red - entry above today's high,
    stop at today's low (the same rules as the evening scan)."""
    out = []
    for w in watch:
        q, x = quotes.get(w["symbol"]), ohlc.get(w["symbol"])
        if q is None or x is None:
            continue
        o, h, l = x
        if w.get("p_open"):  # a week / month already running: combine it with today's candle
            o, h, l = w["p_open"], max(h, w["p_high"]), min(l, w["p_low"])
        ltp = q[0]
        if ltp >= o:
            continue
        entry = round(h + 0.05, 2)
        w = {k: v for k, v in w.items() if k not in ("p_open", "p_high", "p_low")}
        out.append({"tf": "1d", **w, "ltp": ltp, "open": o, "high": h, "low": l, "entry": entry, "stop": round(l, 2),
                    "risk_pct": round((entry - l) / entry * 100, 2)})
    return out


def one_red_new_triggers(pending: list[dict], quotes: dict[str, tuple[float, float | None]], hits: dict) -> list[dict]:
    """Setups whose live price reached the entry and are not in `hits` yet (each is added to it)."""
    import datetime as dt

    from backend.live.market_hours import IST

    fresh = []
    for p in pending:
        key = f"{p['symbol']}:{p['tf']}"
        q = quotes.get(p["symbol"])
        if key in hits or q is None or q[0] < p["entry"]:
            continue
        hit = {**p, "key": key, "ltp": q[0], "at": dt.datetime.now(IST).strftime("%H:%M:%S")}
        hits[key] = hit
        fresh.append(hit)
    return fresh


async def one_red_list() -> tuple[str | None, list[dict]]:
    """(data_as_of, pending setups) from the evening file on GitHub, kept 10 minutes."""
    import time

    import httpx

    if _one_red_list["pending"] and time.time() - _one_red_list["at"] < 600:
        return _one_red_list["as_of"], _one_red_list["pending"]
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            data = (await client.get(_ONE_RED_URL)).json()
        pending = one_red_pending(data)
        watch = one_red_watch(data)
    except Exception:  # noqa: BLE001 - keep the last good list
        return _one_red_list["as_of"], _one_red_list["pending"]
    _one_red_list.update(at=time.time(), as_of=data.get("data_as_of"), pending=pending, watch=watch)
    return _one_red_list["as_of"], pending


def _session_done_today() -> bool:
    """Today was a trading day and its session is over (after 15:30 IST, not a weekend or NSE holiday)."""
    import datetime as dt

    from backend.live import market_hours
    now = dt.datetime.now(market_hours.IST)
    if now.weekday() >= 5 or now.time() < market_hours.MARKET_CLOSE_TIME:
        return False
    holiday = getattr(market_hours, "is_nse_holiday", None)
    try:
        return not (holiday and holiday(now.date()))
    except Exception:  # noqa: BLE001
        return True


def _ist_today() -> str:
    import datetime as dt

    from backend.live.market_hours import IST

    return dt.datetime.now(IST).date().isoformat()


def _today_hits() -> dict:
    import datetime as dt

    from backend.live.market_hours import IST

    today = dt.datetime.now(IST).date().isoformat()
    if _one_red_hits["day"] != today:
        _one_red_hits.update(day=today, hits={})
    return _one_red_hits["hits"]


def _last_session_day(now=None) -> str:
    """The latest NSE session that has opened (yyyy-mm-dd): today from 09:15 on a trading day, else the trading day
    before it - the session that Angel One's open / high / low belong to while the market is shut."""
    import datetime as dt

    from backend.config.nse_holidays import ALL_NSE_HOLIDAYS
    from backend.live import market_hours

    now = now or dt.datetime.now(market_hours.IST)
    if now.tzinfo is not None:
        now = now.astimezone(market_hours.IST)
    d = now.date()
    if now.time() < market_hours.MARKET_OPEN_TIME:
        d -= dt.timedelta(days=1)
    while not market_hours.is_trading_day(d, ALL_NSE_HOLIDAYS):
        d -= dt.timedelta(days=1)
    return d.isoformat()


async def one_red_snapshot(service, day: str) -> None:
    """The final One Red list of session `day` while the market is shut (2026-12-29, owner: "laurus lab update kyu
    nhi hua kal one red hogya hai"): the evening file comes hours after the close, so until then the rallies of the
    last file that closed red on `day` are the new One Reds - their candles from Angel One's WebSocket, which sends
    a snapshot on subscribe even when the market is shut. Kept as final only when most stocks answered with a candle
    of that day: a cold start that ran out of time leaves it to the next page instead of keeping an empty list."""
    as_of, _ = await one_red_list()
    if as_of and as_of >= day:  # the evening file already holds that session: nothing forms on top of it
        _one_red_today.update(day=day, rows=[], final=True)
        return
    watch = _one_red_list.get("watch") or []
    syms = sorted({w["symbol"] for w in watch})
    if not syms:
        return
    await service.acquire_many(syms)
    try:
        got: dict = {}
        for _ in range(ONE_RED_SNAPSHOT_WAIT):
            await asyncio.sleep(1.0)
            days = service.ohlc_days(syms) if hasattr(service, "ohlc_days") else {}
            got = {s: v for s, v in service.ohlc(syms).items() if days.get(s, day) == day}
            if len(got) >= len(syms) * 0.8:
                break
        rows = one_red_forming(watch, service.quotes(syms), got)
    finally:
        await service.release_many(syms)
    full = len(got) >= len(syms) * 0.8
    if full or rows or _one_red_today["day"] != day:
        _one_red_today.update(day=day, rows=rows, final=full)


@router.get("/one-red")
async def stream_one_red() -> StreamingResponse:
    from backend.live import market_hours

    service = get_live_market_data_service()

    def msg(event: str, payload: dict) -> str:
        return f"event: {event}\ndata: {json.dumps(payload, separators=(',', ':'))}\n\n"

    async def event_generator():
        state = market_hours.market_state()
        day = _last_session_day()
        if state != "MARKET_OPEN":
            # Render restarted / slept, or no page was watching at 15:30: build the list once from Angel One
            if (_one_red_today["day"] != day or not _one_red_today.get("final")) and hasattr(service, "ohlc"):
                try:
                    await one_red_snapshot(service, day)
                except Exception:  # noqa: BLE001 - the closed status still goes out
                    logger.exception("one red closed snapshot failed")
            if _one_red_today["day"] == day:
                yield msg("forming", {"rows": _one_red_today["rows"], "final": True, "day": day})
            yield msg("status", {"market": state})
            return
        as_of, pending = await one_red_list()
        watch = _one_red_list.get("watch") or []
        pending = [p for p in pending if p["symbol"] in {x["symbol"] for x in pending[:ONE_RED_MAX]}]
        if not pending and not watch:  # rallies alone still make today's One Reds
            yield msg("status", {"market": state, "error": "One Red list unavailable"})
            return
        symbols = sorted({p["symbol"] for p in pending} | {w["symbol"] for w in watch})
        await service.acquire_many(symbols)
        sent: dict[str, float] = {}
        sent_forming: list | None = None  # the first round always sends the list, an empty one too
        try:
            hits = _today_hits()
            yield msg("status", {"market": state, "as_of": as_of, "setups": len(pending), "symbols": len(symbols)})
            if hits:
                yield msg("triggers", {"t": list(hits.values()), "earlier": True})
            while True:
                await asyncio.sleep(ONE_RED_EVERY)
                quotes = service.quotes(symbols)
                fresh = one_red_new_triggers(pending, quotes, _today_hits())
                if fresh:
                    yield msg("triggers", {"t": fresh})
                changed = {s: q[0] for s, q in quotes.items() if sent.get(s) != q[0]}
                if changed:
                    sent.update(changed)
                    yield msg("quotes", {"q": changed})
                ohlc = service.ohlc([w["symbol"] for w in watch]) if hasattr(service, "ohlc") else {}
                # a file that already holds this session (a holiday NSE's clock here does not know) forms nothing
                forming = [] if as_of and as_of >= day else one_red_forming(watch, quotes, ohlc)
                _one_red_today.update(day=day, rows=forming, final=False)
                if [(f["symbol"], f["tf"], f["entry"], f["stop"]) for f in forming] != sent_forming:
                    sent_forming = [(f["symbol"], f["tf"], f["entry"], f["stop"]) for f in forming]
                    yield msg("forming", {"rows": forming, "day": day})
                if market_hours.market_state() != "MARKET_OPEN":
                    _one_red_today["final"] = True  # the session's last prices, a couple of seconds old
                    yield msg("forming", {"rows": forming, "final": True, "day": day})
                    yield msg("status", {"market": market_hours.market_state()})
                    return
        finally:
            await service.release_many(symbols)

    return StreamingResponse(event_generator(), media_type="text/event-stream")


# ---- live strategy preview (2026-12-21, owner: "Strategy One, GFS, Advanced GFS, 50 GFS ... live ... leading or strong
# sector ke chahiye ... inka bhi alret aye ... slow kuch bhi nhi hona chahiye") ---------------------------------------
# The browser does the strategy maths itself (eod/live_base.json holds each stock's RSI state); this stream only sends
# the live prices of those stocks - strong and leading sector members, all of them Heatmap stocks too, so they add no
# new subscriptions to Angel One's WebSocket when the Heatmap is open. No REST calls, no scan.
STRATEGIES_EVERY = 2.0
STRATEGIES_MAX = 400
_LIVE_BASE_URL = "https://raw.githubusercontent.com/gouravvarfa/stockscanner/main/frontend/public/eod/live_base.json"
_live_base_syms: dict = {"at": 0.0, "as_of": None, "list": [], "minor": []}
MINOR_DAILY_MIN = 55.0  # Minor GFS candidates: daily RSI at the last close (the rule needs 60+ live)
MINOR_SEND_EVERY = 10.0


async def live_base_symbols() -> tuple[str | None, list[str]]:
    """(data_as_of, symbols) of the evening live strategy base on GitHub, kept 10 minutes."""
    import time

    import httpx

    if _live_base_syms["list"] and time.time() - _live_base_syms["at"] < 600:
        return _live_base_syms["as_of"], _live_base_syms["list"]
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            data = (await client.get(_LIVE_BASE_URL)).json()
        stocks = data.get("stocks", {})
        syms = sorted(stocks)[:STRATEGIES_MAX]
        minor = [s for s in syms if ((stocks[s].get("d") or {}).get("rsi") or 0) >= MINOR_DAILY_MIN]
    except Exception:  # noqa: BLE001 - keep the last good list
        return _live_base_syms["as_of"], _live_base_syms["list"]
    _live_base_syms.update(at=time.time(), as_of=data.get("data_as_of"), list=syms, minor=minor)
    return _live_base_syms["as_of"], syms


def minor_round(quotes: dict, sent: dict) -> dict | None:
    """One stream round of the Minor GFS engine: start / repair its fetch, close bars from the prices, and the
    message to send when something changed (at most every MINOR_SEND_EVERY seconds while it is still loading)."""
    import datetime as dt
    import time

    import pandas as pd

    from backend.live.market_hours import IST
    from backend.live.minor_gfs import engine

    now = dt.datetime.now(IST).replace(tzinfo=None)
    engine.ensure(_live_base_syms.get("minor") or [], now.date())
    engine.on_quotes(quotes, pd.Timestamp(now))
    status = engine.status()
    if engine.version == sent["version"] and status == sent["status"]:
        return None
    if status["loading"] and time.time() - sent["at"] < MINOR_SEND_EVERY:
        return None
    sent.update(version=engine.version, at=time.time(), status=status)
    return {**status, "states": engine.payload()}


@router.get("/strategies")
async def stream_strategies() -> StreamingResponse:
    from backend.live import market_hours

    service = get_live_market_data_service()

    def msg(event: str, payload: dict) -> str:
        return f"event: {event}\ndata: {json.dumps(payload, separators=(',', ':'))}\n\n"

    async def event_generator():
        state = market_hours.market_state()
        if state != "MARKET_OPEN":
            # 2026-12-22 (owner: "live stretegies bhi nhi aayi"): after the close send today's closing prices (Angel One
            # snapshot, once per day), so the lists show today's close instead of the evening base of the day before
            try:
                if _strat_close["day"] != _ist_today() and _session_done_today():
                    _, syms = await live_base_symbols()
                    if syms:
                        await service.acquire_many(syms)
                        try:
                            for _ in range(10):
                                await asyncio.sleep(1.0)
                                if len(service.quotes(syms)) >= len(syms) * 0.8:
                                    break
                            q = {k: v[0] for k, v in service.quotes(syms).items() if v and v[0]}
                        finally:
                            await service.release_many(syms)
                        if q:
                            _strat_close.update(day=_ist_today(), q=q)
            except Exception:  # noqa: BLE001 - the closed status still goes out
                logger.exception("live strategies closing snapshot failed")
            if _strat_close["day"] == _ist_today():
                yield msg("quotes", {"q": _strat_close["q"], "final": True, "day": _strat_close["day"]})
            yield msg("status", {"market": state})
            return
        as_of, symbols = await live_base_symbols()
        if not symbols:
            yield msg("status", {"market": state, "error": "stock list unavailable"})
            return
        await service.acquire_many(symbols)
        sent: dict[str, float] = {}
        minor_sent = {"version": -1, "at": 0.0, "status": None}
        try:
            yield msg("status", {"market": state, "as_of": as_of, "symbols": len(symbols)})
            while True:
                await asyncio.sleep(STRATEGIES_EVERY)
                quotes = service.quotes(symbols)
                changed = {}
                for sym, (ltp, _prev) in quotes.items():
                    if sent.get(sym) != ltp:
                        sent[sym] = ltp
                        changed[sym] = ltp
                if changed:
                    yield msg("quotes", {"q": changed})
                # Minor GFS (2026-12-21): hourly / 15-minute RSI states of the candidates
                event = minor_round(quotes, minor_sent)
                if event is not None:
                    yield msg("intraday", event)
                if market_hours.market_state() != "MARKET_OPEN":
                    yield msg("status", {"market": market_hours.market_state()})
                    return
        finally:
            await service.release_many(symbols)

    return StreamingResponse(event_generator(), media_type="text/event-stream")
