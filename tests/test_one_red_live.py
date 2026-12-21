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
