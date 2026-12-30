import asyncio

from backend.core import keep_awake


def test_off_render_nothing_runs(monkeypatch):
    monkeypatch.delenv("RENDER_EXTERNAL_URL", raising=False)
    assert keep_awake.start() is None


def test_on_render_pings_health(monkeypatch):
    calls = []

    class Client:
        def __init__(self, **kw): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        async def get(self, url): calls.append(url)

    monkeypatch.setenv("RENDER_EXTERNAL_URL", "https://x.onrender.com/")
    monkeypatch.setattr(keep_awake, "EVERY_SECONDS", 0)
    monkeypatch.setattr(keep_awake.httpx, "AsyncClient", Client)

    async def run():
        task = keep_awake.start()
        while not calls:
            await asyncio.sleep(0)
        task.cancel()

    asyncio.run(run())
    assert calls[0] == "https://x.onrender.com/api/health"
