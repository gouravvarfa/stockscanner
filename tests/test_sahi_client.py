import asyncio
import json

import httpx

from backend.services import sahi_client as sc


def test_totp_matches_rfc6238_vector():
    # RFC 6238 SHA-1 test key "12345678901234567890", T=59 -> 94287082 (8 digits)
    import base64
    secret = base64.b32encode(b"12345678901234567890").decode()
    assert sc.totp(secret, at=59, digits=8) == "94287082"


def test_parse_chain_converts_paise_and_percent_iv():
    d = {"last_price": 2555205, "strikes": [{"strike": 2570000, "ce": {"last_trade_price": 3035, "prev_close_price": 17130,
         "volume_today": 10, "open_interest": 200, "prev_open_interest": 150, "implied_volatility": 14.66,
         "greeks": {"delta": 0.248, "gamma": 0.0016, "theta": -30.1, "vega": 4.37}}, "pe": None}]}
    p = sc.parse_chain(d)
    assert p["spot"] == 25552.05
    ce = p["strikes"][25700.0]["CE"]
    assert ce[:5] == [30.35, 171.3, 10.0, 200.0, 150.0]
    assert ce[5] == 0.1466 and ce[6] == 0.248
    assert p["strikes"][25700.0]["PE"] is None


def test_chain_mints_once_and_caches(monkeypatch, tmp_path):
    monkeypatch.setattr(sc, "TOKEN_FILE", tmp_path / "t.json")
    monkeypatch.setattr(sc, "ENV_FILE", tmp_path / "none")
    monkeypatch.setenv("SAHI_KEY_ID", "k")
    monkeypatch.setenv("SAHI_SECRET", "s")
    monkeypatch.setenv("SAHI_TOTP_SECRET", "JBSWY3DPEHPK3PXP")
    calls = {"mint": 0, "chain": 0}

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path.endswith("/apikeys/token"):
            calls["mint"] += 1
            return httpx.Response(200, json={"access_token": "tok", "expires_in": 3600})
        calls["chain"] += 1
        assert req.headers["Authorization"] == "Bearer tok"
        assert req.url.params["underlying_id"] == "10854"
        return httpx.Response(200, json={"data": {"last_price": 100, "strikes": []}})

    c = sc.SahiClient(transport=httpx.MockTransport(handler))

    async def run():
        a = await c.chain("NIFTY", "2026-12-22")
        b = await c.chain("NIFTY", "2026-12-22")
        return a, b

    a, b = asyncio.run(run())
    assert a == b == {"spot": 1.0, "strikes": {}}
    assert calls == {"mint": 1, "chain": 1}
    assert json.loads((tmp_path / "t.json").read_text())["token"] == "tok"


def test_untraded_leg_is_no_data():
    d = {"last_price": 100, "strikes": [{"strike": 2000000, "ce": {"last_trade_price": 0, "open_interest": 0}, "pe": {}}]}
    assert sc.parse_chain(d)["strikes"][20000.0] == {"CE": None, "PE": None}
