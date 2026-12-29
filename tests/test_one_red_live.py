from backend.api import live


def _payload():
    return {"data_as_of": "2026-12-18", "signals": [
        {"symbol": "BEL", "tf": "1d", "status": "new", "entry": 300.05, "stop": 290.0, "rally_pct": 9.0, "strong_sector": True},
        {"symbol": "HAL", "tf": "1w", "status": "waiting", "entry": 4000.0, "stop": 3800.0, "rally_pct": 15.0, "leading_sector": True},
        {"symbol": "IRFC", "tf": "1d", "status": "new", "entry": 150.0, "stop": 140.0, "rally_pct": 30.0},
        {"symbol": "TCS", "tf": "1d", "status": "triggered", "entry": 3000.0, "stop": 2900.0, "rally_pct": 20.0},
    ]}


def test_pending_keeps_only_strong_or_leading_sector_setups_waiting_for_their_entry_biggest_rally_first():
    pending = live.one_red_pending(_payload())
    assert [p["symbol"] for p in pending] == ["HAL", "BEL"]
    assert pending[1]["entry"] == 300.05 and pending[1]["stop"] == 290.0


def test_trigger_fires_once_when_price_reaches_the_entry():
    pending = live.one_red_pending(_payload())
    hits: dict = {}
    assert live.one_red_new_triggers(pending, {"BEL": (300.0, 295.0)}, hits) == []  # below the entry
    fresh = live.one_red_new_triggers(pending, {"BEL": (300.05, 295.0), "HAL": (3990.0, None)}, hits)
    assert [t["key"] for t in fresh] == ["BEL:1d"] and fresh[0]["ltp"] == 300.05
    # already triggered today: never sent again, even if the price stays above or comes back
    assert live.one_red_new_triggers(pending, {"BEL": (305.0, 295.0)}, hits) == []
    assert set(hits) == {"BEL:1d"}


def test_a_stock_without_a_live_price_never_triggers():
    pending = live.one_red_pending(_payload())
    assert live.one_red_new_triggers(pending, {}, {}) == []


class _FakeService:
    def __init__(self):
        self.acquired: list[str] = []
        self.released: list[str] = []
        self.calls = 0

    async def acquire_many(self, symbols):
        self.acquired = list(symbols)

    async def release_many(self, symbols):
        self.released = list(symbols)

    def quotes(self, symbols=None):
        self.calls += 1
        return {"BEL": (299.0 if self.calls == 1 else 301.0, 295.0)}


async def test_stream_subscribes_the_setups_and_sends_a_trigger(monkeypatch):
    import json

    from backend.live import market_hours

    service = _FakeService()
    monkeypatch.setattr(live, "get_live_market_data_service", lambda: service)
    monkeypatch.setattr(market_hours, "market_state", lambda now=None: "MARKET_OPEN")
    monkeypatch.setattr(live, "ONE_RED_EVERY", 0)

    async def fake_list():
        return "2026-12-18", live.one_red_pending(_payload())

    monkeypatch.setattr(live, "one_red_list", fake_list)
    monkeypatch.setattr(live, "_one_red_hits", {"day": None, "hits": {}})

    response = await live.stream_one_red()
    events = []
    gen = response.body_iterator
    async for chunk in gen:
        text = chunk if isinstance(chunk, str) else chunk.decode()
        event = text.split("\n")[0].removeprefix("event: ")
        events.append((event, json.loads(text.split("data: ", 1)[1])))
        if event == "triggers":
            break
    await gen.aclose()

    assert service.acquired == ["BEL", "HAL"]
    assert events[0][0] == "status" and events[0][1]["setups"] == 2
    trig = [e for e in events if e[0] == "triggers"][0][1]["t"]
    assert [t["symbol"] for t in trig] == ["BEL"] and trig[0]["ltp"] == 301.0
    assert service.released == ["BEL", "HAL"]  # closing the page drops the subscriptions


def test_forming_lists_watch_stocks_trading_red():
    from backend.api.live import one_red_forming, one_red_watch

    watch = one_red_watch({"watch": [{"symbol": "A", "greens": 4, "rally_pct": 9.0, "strong_sector": True},
                                     {"symbol": "B", "greens": 3, "rally_pct": 7.0, "leading_sector": True},
                                     {"symbol": "C", "greens": 5, "rally_pct": 12.0}]})
    assert [w["symbol"] for w in watch] == ["A", "B"]
    rows = one_red_forming(watch, {"A": (98.0, 97.0), "B": (105.0, 100.0)}, {"A": (100.0, 101.0, 97.5), "B": (101.0, 106.0, 100.5)})
    assert [r["symbol"] for r in rows] == ["A"]
    assert rows[0]["entry"] == 101.05 and rows[0]["stop"] == 97.5


def test_weekly_forming_combines_the_running_week_with_today():
    from backend.api.live import one_red_forming, one_red_watch_hi

    payload = {"watch_hi": [{"symbol": "W", "tf": "1w", "period": "2026-12-19/2026-12-25", "strong_sector": True,
                             "cur": {"greens": 4, "rally_pct": 15.0, "rally_from": "2026-11-20", "open": 100.0, "high": 104.0, "low": 99.0},
                             "nxt": {"greens": 5, "rally_pct": 18.0, "rally_from": "2026-11-20"}}]}
    same = one_red_watch_hi(payload, "2026-12-22")
    assert same[0]["p_open"] == 100.0 and same[0]["greens"] == 4
    rows = one_red_forming(same, {"W": (98.0, 101.0)}, {"W": (101.0, 102.0, 97.0)})
    assert rows[0]["tf"] == "1w" and rows[0]["entry"] == 104.05 and rows[0]["stop"] == 97.0
    nxt = one_red_watch_hi(payload, "2026-12-28")
    assert nxt[0]["p_open"] is None and nxt[0]["greens"] == 5


# ---- the day's One Reds while the market is shut (2026-12-29, owner: "laurus lab update kyu nhi hua kal one red hogya
# hai"): the evening file came at 5 AM, so the evening page lives on Angel One's closing candles ----------------------
def test_last_session_day_is_the_session_that_has_opened():
    import datetime as dt

    from backend.live.market_hours import IST

    at = lambda s: dt.datetime.fromisoformat(s).replace(tzinfo=IST)  # noqa: E731
    assert live._last_session_day(at("2026-12-29T08:30")) == "2026-12-28"  # Tuesday before the open: Monday
    assert live._last_session_day(at("2026-12-29T10:00")) == "2026-12-29"
    assert live._last_session_day(at("2026-12-28T20:00")) == "2026-12-28"  # Monday evening: Monday
    assert live._last_session_day(at("2026-12-26T12:00")) == "2026-12-24"  # Saturday: Thursday (25th is Christmas)
    assert live._last_session_day(at("2026-12-28T08:00")) == "2026-12-24"  # Monday before the open


class _SnapService:
    """Angel One after the close: the candles of `day` for the stocks in `ohlc` (all of them, or none on a cold start)."""

    def __init__(self, ohlc: dict, quotes: dict, day: str = "2026-12-28"):
        self._ohlc, self._quotes, self._day = ohlc, quotes, day
        self.acquired: list[str] = []
        self.released: list[str] = []

    async def acquire_many(self, symbols):
        self.acquired = list(symbols)

    async def release_many(self, symbols):
        self.released = list(symbols)

    def quotes(self, symbols=None):
        return {s: q for s, q in self._quotes.items() if symbols is None or s in symbols}

    def ohlc(self, symbols):
        return {s: v for s, v in self._ohlc.items() if s in symbols}

    def ohlc_days(self, symbols):
        return {s: self._day for s in self._ohlc if s in symbols}


def _snapshot_setup(monkeypatch, as_of="2026-12-24"):
    watch = [{"symbol": "LAURUSLABS", "greens": 3, "rally_pct": 8.1, "strong_sector": True, "grade": "ath"},
             {"symbol": "SUNPHARMA", "greens": 4, "rally_pct": 7.0, "strong_sector": True}]

    async def fake_list():
        live._one_red_list.update(watch=watch)
        return as_of, []

    monkeypatch.setattr(live, "one_red_list", fake_list)
    monkeypatch.setattr(live, "_one_red_list", {"at": 0.0, "as_of": as_of, "pending": [], "watch": watch})
    monkeypatch.setattr(live, "_one_red_today", {"day": None, "rows": [], "final": False})
    monkeypatch.setattr(live, "ONE_RED_SNAPSHOT_WAIT", 1)


async def test_snapshot_after_the_close_lists_the_rallies_that_closed_red(monkeypatch):
    _snapshot_setup(monkeypatch)
    service = _SnapService({"LAURUSLABS": (2900.0, 2904.9, 2800.0), "SUNPHARMA": (1800.0, 1830.0, 1795.0)},
                           {"LAURUSLABS": (2840.0, 2916.0), "SUNPHARMA": (1825.0, 1790.0)})
    await live.one_red_snapshot(service, "2026-12-28")
    today = live._one_red_today
    assert today["day"] == "2026-12-28" and today["final"] is True
    assert [(r["symbol"], r["entry"], r["stop"]) for r in today["rows"]] == [("LAURUSLABS", 2904.95, 2800.0)]
    assert service.released == service.acquired == ["LAURUSLABS", "SUNPHARMA"]


async def test_a_cold_start_without_candles_is_not_kept_as_final(monkeypatch):
    _snapshot_setup(monkeypatch)
    await live.one_red_snapshot(_SnapService({}, {}), "2026-12-28")
    assert live._one_red_today["final"] is False  # the next page asks Angel One again
    service = _SnapService({"LAURUSLABS": (2900.0, 2904.9, 2800.0), "SUNPHARMA": (1800.0, 1830.0, 1795.0)},
                           {"LAURUSLABS": (2840.0, 2916.0), "SUNPHARMA": (1825.0, 1790.0)})
    await live.one_red_snapshot(service, "2026-12-28")
    assert live._one_red_today["final"] is True and [r["symbol"] for r in live._one_red_today["rows"]] == ["LAURUSLABS"]


async def test_candles_of_another_day_are_not_taken_for_the_session(monkeypatch):
    # 09:05 pre-open: Angel One already sends the new day's opening price - not Monday's candle
    _snapshot_setup(monkeypatch)
    service = _SnapService({"LAURUSLABS": (2850.0, 2850.0, 2850.0), "SUNPHARMA": (1830.0, 1830.0, 1830.0)},
                           {"LAURUSLABS": (2849.0, 2840.0)}, day="2026-12-29")
    await live.one_red_snapshot(service, "2026-12-28")
    assert live._one_red_today["rows"] == [] and live._one_red_today["final"] is False


async def test_nothing_forms_once_the_evening_file_holds_the_session(monkeypatch):
    _snapshot_setup(monkeypatch, as_of="2026-12-28")
    service = _SnapService({"LAURUSLABS": (2900.0, 2904.9, 2800.0)}, {"LAURUSLABS": (2840.0, 2916.0)})
    await live.one_red_snapshot(service, "2026-12-28")
    assert live._one_red_today == {"day": "2026-12-28", "rows": [], "final": True}
    assert service.acquired == []  # no subscriptions needed


async def test_closed_stream_rebuilds_a_list_left_from_the_morning(monkeypatch):
    import json

    from backend.live import market_hours

    _snapshot_setup(monkeypatch)
    # a page was open at 10:30 only: the list of that moment, not built after the close
    live._one_red_today.update(day="2026-12-28", rows=[{"symbol": "OLD", "tf": "1d"}], final=False)
    service = _SnapService({"LAURUSLABS": (2900.0, 2904.9, 2800.0), "SUNPHARMA": (1800.0, 1830.0, 1795.0)},
                           {"LAURUSLABS": (2840.0, 2916.0), "SUNPHARMA": (1825.0, 1790.0)})
    monkeypatch.setattr(live, "get_live_market_data_service", lambda: service)
    monkeypatch.setattr(market_hours, "market_state", lambda now=None: "MARKET_CLOSED")
    monkeypatch.setattr(live, "_last_session_day", lambda now=None: "2026-12-28")

    response = await live.stream_one_red()
    events = []
    async for chunk in response.body_iterator:
        text = chunk if isinstance(chunk, str) else chunk.decode()
        events.append((text.split("\n")[0].removeprefix("event: "), json.loads(text.split("data: ", 1)[1])))

    forming = events[0][1]
    assert events[0][0] == "forming" and forming["final"] is True and forming["day"] == "2026-12-28"
    assert [r["symbol"] for r in forming["rows"]] == ["LAURUSLABS"]
    assert events[-1] == ("status", {"market": "MARKET_CLOSED"})


async def test_open_stream_sends_the_list_at_once_and_marks_it_final_at_the_close(monkeypatch):
    import json

    from backend.live import market_hours

    _snapshot_setup(monkeypatch)
    service = _SnapService({"LAURUSLABS": (2900.0, 2904.9, 2800.0), "SUNPHARMA": (1800.0, 1830.0, 1795.0)},
                           {"LAURUSLABS": (2840.0, 2916.0), "SUNPHARMA": (1825.0, 1790.0)})
    states = iter(["MARKET_OPEN", "MARKET_OPEN", "MARKET_CLOSED", "MARKET_CLOSED"])
    monkeypatch.setattr(live, "get_live_market_data_service", lambda: service)
    monkeypatch.setattr(market_hours, "market_state", lambda now=None: next(states))
    monkeypatch.setattr(live, "_last_session_day", lambda now=None: "2026-12-28")
    monkeypatch.setattr(live, "ONE_RED_EVERY", 0)

    response = await live.stream_one_red()
    events = []
    async for chunk in response.body_iterator:
        text = chunk if isinstance(chunk, str) else chunk.decode()
        events.append((text.split("\n")[0].removeprefix("event: "), json.loads(text.split("data: ", 1)[1])))

    names = [e[0] for e in events]
    assert names[0] == "status" and "forming" in names  # rallies alone (no waiting setup) still stream
    first = next(e[1] for e in events if e[0] == "forming")
    assert first["day"] == "2026-12-28" and [r["symbol"] for r in first["rows"]] == ["LAURUSLABS"]
    last_forming = [e[1] for e in events if e[0] == "forming"][-1]
    assert last_forming["final"] is True and events[-1] == ("status", {"market": "MARKET_CLOSED"})
    assert live._one_red_today["final"] is True and live._one_red_today["day"] == "2026-12-28"
