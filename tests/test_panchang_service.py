from fastapi.testclient import TestClient

from backend.main import app


def test_panchang_day_matches_reference():
    d = TestClient(app).get("/api/panchang/day", params={"day": "2026-12-22"}).json()
    assert abs(d["sunrise"] - (7 * 60 + 8)) < 3
    assert d["nakshatra"][0]["name"] == "Krittika" and abs(d["nakshatra"][0]["until"] - (10 * 60 + 46)) < 3
    assert d["tithi"][0]["name"] == "Shukla Trayodashi"
    jup = next(p for p in d["planets"] if p["name"] == "Jupiter")
    assert jup["rashi"] == "Simha" and jup["retro"]


def test_natal_and_events():
    c = TestClient(app)
    n = c.get("/api/panchang/natal", params={"dob": "1990-01-15", "tob": "08:30", "day": "2026-12-22"}).json()
    assert n["lagna"] == "Makara" and sum(n["ashtakavarga"]["sav"]) == 337
    assert n["dasha"]["current"]["maha"] == "Rahu"
    e = c.get("/api/panchang/events", params={"start": "2026-12-22", "days": 60}).json()
    titles = [x["title"] for x in e]
    assert "Purnima" in titles and "Mercury enters Dhanu" in titles
