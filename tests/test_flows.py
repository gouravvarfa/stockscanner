"""FII / DII money flow (backend/eod/flows.py): NSE / NSDL / participant-OI parsing, totals, keeping old values."""
import datetime as dt

import httpx

from backend.eod import flows

NSE = [{"buyValue": "22763.41", "category": "DII", "date": "18-Dec-2026", "netValue": "-150.79", "sellValue": "22914.2"},
       {"buyValue": "34773.36", "category": "FII/FPI", "date": "18-Dec-2026", "netValue": "4126.17", "sellValue": "30647.19"}]
NSDL = ("<table id='rpt'><tr><td>Monthly FPI Net Investments (Calendar Year - 2026)</td></tr>"
        "<tr><td>January</td><td>-35962</td><td>-7308</td></tr><tr><td>November</td><td>156489</td><td>4745</td></tr>"
        "<tr><td>December **</td><td>30684</td><td>-1825</td></tr></table><p>** up to 18 Dec 2026</p>")
OI = ('""Participant wise Open Interest"",,\nClient Type,Future Index Long,Future Index Short,x\n'
      "Client,171363,72725,1\nDII,45936,28938,1\nFII,46339,141284,1\n")


def test_parsers():
    d = flows.parse_nse(NSE)
    assert d == {"date": "2026-12-18", "dii_buy": 22763.41, "dii_sell": 22914.2, "dii_net": -150.79,
                 "fii_buy": 34773.36, "fii_sell": 30647.19, "fii_net": 4126.17}
    f = flows.parse_nsdl_months(NSDL)
    assert f["year"] == 2026 and f["months"] == {"2026-01": -35962, "2026-11": 156489, "2026-12": 30684} and f["upto"] == "18 Dec 2026"
    o = flows.parse_oi(OI)
    assert o["fii_long"] == 46339 and o["fii_short"] == 141284 and o["client_long"] == 171363 and o["fii_long_pct"] == 24.7
    assert flows._num("(355.86)") == -355.86 and flows.parse_nse([]) is None


def test_summary_week_month_year():
    days = [{"date": f"2026-11-{d:02d}", "fii_net": 100.0, "dii_net": -10.0} for d in (27, 30)] + \
           [{"date": f"2026-12-{d:02d}", "fii_net": 50.0, "dii_net": 20.0} for d in (1, 2, 3, 4)]
    s = flows.summary(days, dt.date(2026, 12, 4))
    assert s["fii"] == {"day": 50.0, "week": 300.0, "month": 200.0, "year": 400.0}
    assert s["dii"]["week"] == 70.0 and s["dii"]["month"] == 80.0 and s["first"] == "2026-11-27"


def test_build_adds_the_day_and_keeps_old_values_when_a_source_fails():
    def handler(req: httpx.Request):
        u = str(req.url)
        if u.endswith("fiidiiTradeReact"):
            return httpx.Response(200, json=NSE)
        if "nsdl" in u:
            return httpx.Response(500)
        if "18122026" in u:
            return httpx.Response(200, text=OI)
        return httpx.Response(404)
    prev = {"daily": [{"date": "2026-12-17", "fii_net": -1.0, "dii_net": 2.0}], "fpi": {"year": 2026, "months": {"2026-01": 5}}}
    with httpx.Client(transport=httpx.MockTransport(handler)) as c:
        out = flows.build(prev, c, dt.date(2026, 12, 18), oi_pause=0)
    assert [d["date"] for d in out["daily"]] == ["2026-12-17", "2026-12-18"]
    assert out["fpi"] == prev["fpi"]  # NSDL down: last values kept
    assert [r["date"] for r in out["oi"]] == ["2026-12-18"] and "2026-12-17" not in out["oi_none"]  # too recent to give up on
    assert out["summary"]["fii"]["week"] == 4125.17
    assert "2026-11-02" in out["oi_none"]  # an old missing day is not asked for again


def test_build_fetches_each_missing_past_year_once():
    posted = []

    def handler(req: httpx.Request):
        if "nsdl" in str(req.url):
            if req.method == "POST":
                y = dict(x.split("=") for x in req.content.decode().split("&"))["ddl"]
                posted.append(y)
                return httpx.Response(200, text=NSDL.replace("2026", y).replace("<td>December **</td>", "<td>December</td>"))
            return httpx.Response(200, text=NSDL.replace("<table", '<input name="__VIEWSTATE" value="v"><table'))
        return httpx.Response(404)
    full = {f"2022-{m:02d}": 1 for m in range(1, 13)}
    with httpx.Client(transport=httpx.MockTransport(handler)) as c:
        out = flows.build({"fpi": {"months": full}}, c, dt.date(2026, 12, 18), oi_pause=0)
    assert sorted(posted) == ["2021", "2023", "2024", "2025"]  # 2022 already complete
    assert out["fpi"]["months"]["2025-11"] == 156489 and out["fpi"]["months"]["2022-05"] == 1
