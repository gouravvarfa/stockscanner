from __future__ import annotations

import logging

from backend.core.runtime import rss_mb, tune_malloc

tune_malloc()  # before any worker thread exists (see backend/core/runtime.py)
from contextlib import asynccontextmanager

# Verify TLS against the operating system's trust store instead of certifi's
# bundle alone. Antivirus HTTPS scanning (e.g. Avast Web Shield) re-signs traffic
# with a root that is installed in Windows but unknown to certifi, which makes
# every Angel One call fail with CERTIFICATE_VERIFY_FAILED. Verification stays on.
try:
    import truststore

    truststore.inject_into_ssl()
except ImportError:  # optional: without it, certifi's bundle is used
    pass

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.api import angelone as angelone_api
from backend.providers import angelone_client
from backend.api import breakout15 as breakout15_api
from backend.api import one_red as one_red_api
from backend.api import panchang as panchang_api
from backend.api import margin as margin_api
from backend.api import options as options_api
from backend.api import chart as chart_api
from backend.api import config as config_api
from backend.api import history as history_api
from backend.api import live as live_api
from backend.api import logs as logs_api
from backend.api import ranking as ranking_api
from backend.api import range_analysis as range_analysis_api
from backend.api import nifty_contrib as nifty_contrib_api
from backend.api import sector_strength as sector_strength_api
from backend.api import scan as scan_api
from backend.api import scan_jobs as scan_jobs_api
from backend.api import scanner as scanner_api
from backend.api import advanced_gfs_backtest as advanced_gfs_backtest_api
from backend.api import gfs50_backtest as gfs50_backtest_api
from backend.api import gfs_backtest as gfs_backtest_api
from backend.api import gann_time as gann_time_api
from backend.api import system_one_backtest as system_one_backtest_api
from backend.api import top_bottom as top_bottom_api
from backend.api import tradingview as tradingview_api
from backend.core import keep_awake, log_buffer
from backend.core.config import settings
from backend.core.database import init_db
from backend.services import provider_factory

logging.basicConfig(level=settings.log_level)
log_buffer.install()


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    await provider_factory.startup()
    pinger = keep_awake.start()
    try:
        yield
    finally:
        if pinger:
            pinger.cancel()
        await provider_factory.shutdown()
        await angelone_client.aclose_http()


app = FastAPI(title="NIFTY 200 Scanner", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5180",
        "http://127.0.0.1:5180",
        "http://localhost:5174",
        "http://127.0.0.1:5174",
        "https://stockscanner-1-c0hl.onrender.com",
        "https://stockscanner-efea.onrender.com",
    ],
    # Vercel frontend deployments (production + preview URLs)
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(scan_api.router)
app.include_router(scan_jobs_api.router)
app.include_router(ranking_api.router)
app.include_router(history_api.router)
app.include_router(config_api.router)
app.include_router(scanner_api.router)
app.include_router(angelone_api.router)
app.include_router(tradingview_api.router)
app.include_router(logs_api.router)
app.include_router(chart_api.router)
app.include_router(top_bottom_api.router)
app.include_router(system_one_backtest_api.router)
app.include_router(gfs_backtest_api.router)
app.include_router(advanced_gfs_backtest_api.router)
app.include_router(gfs50_backtest_api.router)
app.include_router(gann_time_api.router)
app.include_router(live_api.router)
app.include_router(panchang_api.router)
app.include_router(margin_api.router)

app.include_router(breakout15_api.router)
app.include_router(one_red_api.router)
app.include_router(options_api.router)
app.include_router(range_analysis_api.router)
app.include_router(nifty_contrib_api.router)
app.include_router(sector_strength_api.router)

@app.get("/api/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/api/memory")
def memory() -> dict:
    """Resident memory of the server process (Render has 512 MB); None where /proc is not available."""
    from backend.services.scan_job_manager import job_manager
    running = [j.scan_type for j in job_manager._jobs.values() if j.status == "running"]
    return {"memory_mb": rss_mb(), "limit_mb": 512, "running_scans": running}




