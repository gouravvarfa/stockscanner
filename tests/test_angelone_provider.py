import datetime as dt

import pytest

import backend.providers.angelone_provider as angelone_provider_module
from backend.providers.angelone_client import AngelOneApiError, AngelOneSession
from backend.providers.angelone_provider import AngelOneProvider
from backend.services import angelone_credential_store


@pytest.fixture(autouse=True)
def fake_credentials(monkeypatch):
    monkeypatch.setattr(
        angelone_credential_store,
        "get_credentials",
        lambda: angelone_credential_store.AngelOneCredentials(
            api_key="k", client_code="C1", pin="1234", totp_secret="SECRET"
        ),
    )


def _session(tag: str) -> AngelOneSession:
    return AngelOneSession(api_key="k", jwt_token=f"jwt-{tag}", feed_token="f", refresh_token="r", client_code="C1")


_PAST_DATE = (dt.datetime.now() - dt.timedelta(days=3)).strftime("%Y-%m-%dT%H:%M:%S") + "+05:30"
_SAMPLE_ROW = [_PAST_DATE, 1.0, 2.0, 0.5, 1.5, 100]


async def test_get_intraday_ohlc_succeeds_on_first_try_without_relogin(monkeypatch):
    login_calls = {"count": 0}
    candle_calls = {"count": 0}

    async def fake_login(*a, **kw):
        login_calls["count"] += 1
        return _session("initial")

    async def fake_get_candle_data(session, **kw):
        candle_calls["count"] += 1
        return [_SAMPLE_ROW]

    monkeypatch.setattr(angelone_provider_module, "login", fake_login)
    monkeypatch.setattr(angelone_provider_module, "get_candle_data", fake_get_candle_data)

    provider = AngelOneProvider()
    df = await provider.get_intraday_ohlc("NSE", "3045", "ONE_DAY", days_back=5)

    assert not df.empty
    assert login_calls["count"] == 1
    assert candle_calls["count"] == 1


async def test_invalidated_session_triggers_one_relogin_and_recovers(monkeypatch):
    """
    Real bug this guards against: Angel One invalidates the cached session
    when a second login happens elsewhere (app/web) — every subsequent call
    with the stale session used to fail identically forever, until the
    backend process was manually restarted. Now it must self-heal: detect
    the failure, force exactly one fresh re-login, and retry once.
    """
    login_calls = {"count": 0}
    candle_attempts: list[str] = []

    async def fake_login(*a, **kw):
        login_calls["count"] += 1
        return _session(f"login-{login_calls['count']}")

    async def fake_get_candle_data(session, **kw):
        candle_attempts.append(session.jwt_token)
        if session.jwt_token == "jwt-login-1":
            # The stale/invalidated first session always fails.
            raise AngelOneApiError("Angel One returned a non-JSON response (HTTP 403).", "data", retryable=True)
        return [_SAMPLE_ROW]

    monkeypatch.setattr(angelone_provider_module, "login", fake_login)
    monkeypatch.setattr(angelone_provider_module, "get_candle_data", fake_get_candle_data)
    monkeypatch.setattr(angelone_provider_module, "RATE_LIMIT_PAUSE_S", 0)

    provider = AngelOneProvider()
    df = await provider.get_intraday_ohlc("NSE", "3045", "ONE_DAY", days_back=5)

    assert not df.empty
    assert login_calls["count"] == 2  # initial login + exactly one forced re-login
    # a 403 first gets one pause-and-retry on the SAME session (it is usually just the rate limit); only when that
    # fails too is the session treated as dead and replaced (2026-11-23)
    assert candle_attempts == ["jwt-login-1", "jwt-login-1", "jwt-login-2"]


async def test_failure_after_relogin_still_surfaces_the_real_error(monkeypatch):
    # If credentials are genuinely bad (not just a stale session), the
    # second attempt fails too and the real error must propagate, not be
    # silently swallowed.
    async def fake_login(*a, **kw):
        return _session("dead")

    async def fake_get_candle_data(session, **kw):
        raise AngelOneApiError("Invalid credentials", "auth", retryable=False)

    monkeypatch.setattr(angelone_provider_module, "login", fake_login)
    monkeypatch.setattr(angelone_provider_module, "get_candle_data", fake_get_candle_data)

    provider = AngelOneProvider()
    with pytest.raises(AngelOneApiError, match="Invalid credentials"):
        await provider.get_intraday_ohlc("NSE", "3045", "ONE_DAY", days_back=5)


async def test_relogin_reuses_ensure_session_and_persists_new_session(monkeypatch):
    # After a successful recovery, the NEW session must be the one cached
    # for subsequent calls (not silently reverted to the dead one).
    login_calls = {"count": 0}

    async def fake_login(*a, **kw):
        login_calls["count"] += 1
        return _session(f"login-{login_calls['count']}")

    call_log: list[str] = []

    async def fake_get_candle_data(session, **kw):
        call_log.append(session.jwt_token)
        if session.jwt_token == "jwt-login-1":
            raise AngelOneApiError("stale session", "data", retryable=True)
        return [_SAMPLE_ROW]

    monkeypatch.setattr(angelone_provider_module, "login", fake_login)
    monkeypatch.setattr(angelone_provider_module, "get_candle_data", fake_get_candle_data)

    provider = AngelOneProvider()
    await provider.get_intraday_ohlc("NSE", "3045", "ONE_DAY", days_back=5)
    assert provider._session.jwt_token == "jwt-login-2"

    # A second, unrelated call must reuse the now-healthy cached session —
    # no further login should happen.
    await provider.get_intraday_ohlc("NSE", "9999", "ONE_DAY", days_back=5)
    assert login_calls["count"] == 2


async def test_include_partial_keeps_todays_still_forming_daily_bar(monkeypatch):
    """2026-09-28 (chart-only live 1D): the default (include_partial=False,
    every existing caller — the scanner via market_data_router, Expiry
    Level 1/5) must keep dropping today's still-forming daily bar exactly
    as before; only an explicit include_partial=True (chart_service.py's
    1D/1W/1M paths) keeps it."""
    today_ist = dt.datetime.now(angelone_provider_module.IST)
    today_row_date = today_ist.strftime("%Y-%m-%dT09:15:00") + "+05:30"
    rows = [_SAMPLE_ROW, [today_row_date, 5.0, 6.0, 4.5, 5.5, 200]]

    async def fake_get_candle_data(session, **kw):
        return rows

    async def fake_login(*a, **kw):
        return _session("s")

    monkeypatch.setattr(angelone_provider_module, "login", fake_login)
    monkeypatch.setattr(angelone_provider_module, "get_candle_data", fake_get_candle_data)

    provider = AngelOneProvider()
    confirmed_only = await provider.get_intraday_ohlc("NSE", "3045", "ONE_DAY", days_back=5)
    with_today = await provider.get_intraday_ohlc("NSE", "3045", "ONE_DAY", days_back=5, include_partial=True)

    assert len(with_today) == len(confirmed_only) + 1
    assert float(with_today["close"].iloc[-1]) == 5.5


async def test_persistent_rate_limit_relogs_in_at_most_once_per_gap(monkeypatch):
    # 2026-12-21: live, every request still 403 after its pause re-logged in - about one login a minute
    login_calls = {"count": 0}

    async def fake_login(*a, **kw):
        login_calls["count"] += 1
        return _session(f"login-{login_calls['count']}")

    async def always_403(session, **kw):
        raise AngelOneApiError("Angel One returned a non-JSON response (HTTP 403).", "data", retryable=True)

    monkeypatch.setattr(angelone_provider_module, "login", fake_login)
    monkeypatch.setattr(angelone_provider_module, "get_candle_data", always_403)
    monkeypatch.setattr(angelone_provider_module, "RATE_LIMIT_PAUSE_S", 0)

    provider = AngelOneProvider()
    for _ in range(4):
        with pytest.raises(AngelOneApiError):
            await provider.get_intraday_ohlc("NSE", "3045", "ONE_DAY", days_back=5)
    assert login_calls["count"] == 2  # the first login + one re-login, not one per request


async def test_background_call_waits_while_a_chart_call_is_in_flight(monkeypatch):
    import asyncio

    from backend.providers.angelone_provider import priority_requests

    order: list[str] = []
    chart_started = asyncio.Event()
    release_chart = asyncio.Event()

    async def fake_login(*a, **kw):
        return _session("s")

    async def fake_get_candle_data(session, **kw):
        tag = kw["symbol_token"]
        order.append(f"start {tag}")
        if tag == "CHART":
            chart_started.set()
            await release_chart.wait()
        order.append(f"end {tag}")
        return [_SAMPLE_ROW]

    monkeypatch.setattr(angelone_provider_module, "login", fake_login)
    monkeypatch.setattr(angelone_provider_module, "get_candle_data", fake_get_candle_data)
    provider = AngelOneProvider()

    async def chart():
        with priority_requests():
            await provider.get_intraday_ohlc("NSE", "CHART", "ONE_DAY", days_back=5)

    chart_task = asyncio.create_task(chart())
    await chart_started.wait()
    job_task = asyncio.create_task(provider.get_intraday_ohlc("NSE", "JOB", "ONE_DAY", days_back=5))
    await asyncio.sleep(0.05)
    assert "start JOB" not in order  # held back while the chart call runs
    release_chart.set()
    await asyncio.gather(chart_task, job_task)
    assert order == ["start CHART", "end CHART", "start JOB", "end JOB"]


async def test_background_wait_is_capped(monkeypatch):
    import asyncio

    async def fake_login(*a, **kw):
        return _session("s")

    async def fake_get_candle_data(session, **kw):
        return [_SAMPLE_ROW]

    monkeypatch.setattr(angelone_provider_module, "login", fake_login)
    monkeypatch.setattr(angelone_provider_module, "get_candle_data", fake_get_candle_data)
    monkeypatch.setattr(angelone_provider_module, "PRIORITY_WAIT_MAX_S", 0.05)
    provider = AngelOneProvider()
    provider._priority_idle.clear()  # a chart call that never finishes
    df = await asyncio.wait_for(provider.get_intraday_ohlc("NSE", "JOB", "ONE_DAY", days_back=5), 2)
    assert not df.empty
