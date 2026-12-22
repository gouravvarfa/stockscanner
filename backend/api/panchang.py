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


@router.get("/natal")
def panchang_natal(dob: str, tob: str = Query(..., pattern=r"^\d{1,2}:\d{2}$"), lat: float = Query(19.076, ge=-66, le=66),
                   lon: float = Query(72.8777, ge=-180, le=180), day: str | None = None):
    from backend.services.panchang_service import natal
    day = day or (dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)).date().isoformat()
    try:
        dt.date.fromisoformat(dob); dt.date.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "dates must be YYYY-MM-DD")
    return natal(dob, tob, round(lat, 3), round(lon, 3), day)


@router.get("/events")
def panchang_events(start: str | None = None, days: int = Query(90, ge=1, le=370)):
    from backend.services.panchang_service import events
    start = start or (dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)).date().isoformat()
    try:
        dt.date.fromisoformat(start)
    except ValueError:
        raise HTTPException(400, "start must be YYYY-MM-DD")
    return events(start, days)
