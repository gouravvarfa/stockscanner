"""Keep the Render service awake (2026-12-30, owner: "render par all time apan code se usko wakeup hi rehnede").

Render's free plan puts a web service to sleep after 15 minutes without an incoming request, and the next visitor
then waits for a cold start. While the service runs, this task calls its own public URL (RENDER_EXTERNAL_URL, set by
Render) every 10 minutes; that request comes in through Render's front door, so it counts as traffic. Off Render (the
laptop, tests) the variable is missing and nothing runs.
"""
from __future__ import annotations

import asyncio
import logging
import os

import httpx

log = logging.getLogger(__name__)
EVERY_SECONDS = 10 * 60


async def _loop(url: str) -> None:
    async with httpx.AsyncClient(timeout=30) as client:
        while True:
            await asyncio.sleep(EVERY_SECONDS)
            try:
                await client.get(url)
            except Exception as exc:  # noqa: BLE001 - a missed ping is retried next round
                log.warning("keep-awake ping failed: %s", exc)


def start() -> asyncio.Task | None:
    base = os.environ.get("RENDER_EXTERNAL_URL", "").rstrip("/")
    if not base:
        return None
    return asyncio.create_task(_loop(f"{base}/api/health"), name="keep-awake")
