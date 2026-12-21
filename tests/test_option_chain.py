"""Option Simulator: option contracts from Angel One's instrument file, and the live price stream."""
import datetime as dt
import json

from backend.services import option_chain as oc


def _row(name, expiry, strike, kind, token, itype="OPTIDX", lot="75"):
    return {"token": token, "symbol": f"{name}{expiry[:5]}{expiry[-2:]}{int(strike)}{kind}", "name": name, "expiry": expiry,
            "strike": f"{strike * 100:.6f}", "lotsize": lot, "instrumenttype": itype, "exch_seg": "NFO", "tick_size": "5.0"}


def _body():
    return json.dumps([
        _row("NIFTY", "22DEC2026", 26000, "CE", "1"), _row("NIFTY", "22DEC2026", 26000, "PE", "2"),
        _row("NIFTY", "22DEC2026", 26050, "CE", "3"), _row("NIFTY", "22DEC2026", 26050, "PE", "4"),
        _row("NIFTY", "29DEC2026", 26000, "CE", "5"),
        _row("NIFTY", "30JUN2027", 26000, "CE", "6"),  # too far out
        _row("FINNIFTY", "29DEC2026", 27000, "CE", "7"),  # not offered
        _row("RELIANCE", "29DEC2026", 1500, "CE", "8", itype="OPTSTK", lot="500"),
        {"token": "9", "symbol": "NIFTY26DECFUT", "name": "NIFTY", "expiry": "29DEC2026", "strike": "-1", "lotsize": "75",
         "instrumenttype": "FUTIDX", "exch_seg": "NFO"},
        {"token": "99926000", "symbol": "Nifty 50", "name": "NIFTY", "expiry": "", "strike": "0", "lotsize": "1",
         "instrumenttype": "AMXIDX", "exch_seg": "NSE"},
    ], separators=(",", ":")).encode()  # Angel One's file is compact, keys in this order


def test_keeps_near_index_and_stock_options_only():
    rows = oc._parse(_body(), dt.date(2026, 12, 21))
    assert {r.token for r in rows} == {"1", "2", "3", "4", "5", "8"}
    idx = oc.OptionIndex(rows)
    assert idx.underlyings() == {"indices": ["NIFTY"], "stocks": ["RELIANCE"]}
    ch = idx.chain("NIFTY")
    assert ch["expiry"] == "2026-12-22" and ch["expiries"] == ["2026-12-22", "2026-12-29"] and ch["lot"] == 75
    assert ch["strikes"][0]["strike"] == 26000.0 and set(ch["strikes"][0]) == {"strike", "CE", "PE"}
    assert idx.chain("RELIANCE")["lot"] == 500 and idx.chain("NOPE") is None


def test_window_is_centred_on_the_nearest_strike():
    strikes = [{"strike": float(s)} for s in range(25000, 27001, 50)]
    w = oc.window(strikes, 26012.0, 2)
    assert [x["strike"] for x in w] == [25900.0, 25950.0, 26000.0, 26050.0, 26100.0]


async def test_stream_subscribes_spot_and_window_and_releases(monkeypatch):
    from backend.api import options
    from backend.live import market_hours
    from backend.providers.angelone_scrip_master import ScripMatch

    idx = oc.OptionIndex(oc._parse(_body(), dt.date(2026, 12, 21)))

    class Svc:
        acquired: list = []
        released: list = []

        async def acquire_many(self, symbols, premapped=None):
            Svc.acquired.append((list(symbols), sorted((premapped or {}))))

        async def release_many(self, symbols):
            Svc.released = list(symbols)

        def details(self, symbols):
            return {"NIFTY": (0.0, None, None)}

        def quotes(self, symbols=None):
            return {"NIFTY": (26010.0, 25950.0), idx.chain("NIFTY")["strikes"][0]["CE"]: (120.5, 110.0)}

    async def fake_index():
        return idx

    async def fake_spot(name, is_index):
        return ScripMatch(token="99926000", trading_symbol="Nifty 50", exch_seg="NSE")

    monkeypatch.setattr(options, "get_live_market_data_service", lambda: Svc())
    monkeypatch.setattr(market_hours, "market_state", lambda now=None: "MARKET_OPEN")
    monkeypatch.setattr(oc, "get_index", fake_index)
    monkeypatch.setattr(options, "_spot_match", fake_spot)
    gen = (await options.stream(name="nifty", expiry=None, center=None, width=2, extra="")).body_iterator
    events = []
    async for chunk in gen:
        text = chunk if isinstance(chunk, str) else chunk.decode()
        events.append((text.split("\n")[0].removeprefix("event: "), json.loads(text.split("data: ", 1)[1])))
        if events[-1][0] == "quotes":
            break
    await gen.aclose()
    assert Svc.acquired[0] == (["NIFTY"], ["NIFTY"])
    assert len(Svc.acquired[1][0]) == 4  # CE and PE of both strikes in the window
    assert events[0][1]["contracts"] == 4
    assert events[1][1]["q"]["NIFTY"] == [26010.0, 25950.0, 0.0, None, None]
    assert sorted(Svc.released) == sorted(["NIFTY"] + Svc.acquired[1][0])
