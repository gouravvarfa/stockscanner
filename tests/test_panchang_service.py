from fastapi.testclient import TestClient

from backend.main import app


def test_panchang_day_matches_reference():
    d = TestClient(app).get("/api/panchang/day", params={"day": "2026-12-22"}).json()
    assert abs(d["sunrise"] - (7 * 60 + 8)) < 3
    assert d["nakshatra"][0]["name"] == "Krittika" and abs(d["nakshatra"][0]["until"] - (10 * 60 + 46)) < 3
    assert d["tithi"][0]["name"] == "Shukla Trayodashi"
    jup = next(p for p in d["planets"] if p["name"] == "Jupiter")
    assert jup["rashi"] == "Simha" and jup["retro"]
