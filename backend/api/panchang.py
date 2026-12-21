"""Swiss Ephemeris panchang for the Trading Panchang page."""
from __future__ import annotations

import datetime as dt

from fastapi import APIRouter, HTTPException, Query

from backend.services.panchang_service import day_panchang

router = APIRouter(prefix="/api/panchang", tags=["panchang"])


@router.get("/day")
def panchang_day(day: str | None = None, lat: float = Query(19.076, ge=-66, le=66), lon: float = Query(72.8777, ge=-180, le=180)):
    day = day or (dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)).date().isoformat()
    try:
        dt.date.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "day must be YYYY-MM-DD")
    return day_panchang(day, round(lat, 3), round(lon, 3))
