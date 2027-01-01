"""python -m backend.eod backfill|update  (data folder: $SCANNER_EOD_DIR or ~/.scanner_eod)"""
import datetime as dt
import logging
import os
import sys
from pathlib import Path

from backend.eod.bhavcopy import BhavcopyCache

ROOT = Path(os.environ.get("SCANNER_EOD_DIR", Path.home() / ".scanner_eod"))


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    cmd = sys.argv[1] if len(sys.argv) > 1 else "update"
    cache = BhavcopyCache(ROOT)
    today = dt.date.today()
    if cmd == "backfill":
        years = int(sys.argv[2]) if len(sys.argv) > 2 else 10
        got = cache.fetch_range(today - dt.timedelta(days=int(years * 365.25) + 10), today)
    elif cmd == "daily":
        # the evening job: today's file, then the scan, results into the site's public folder
        # 2026-12-16 (cloud job): from the last day already stored, so a gap of any length (data restored from an older
        # copy, missed evenings) is filled - never less than the last 10 days
        have = cache.days()
        start = min(today - dt.timedelta(days=10), have[-1] if have else today - dt.timedelta(days=10))
        got = cache.fetch_range(start, today)
        cache.fetch_index_range(start, today)
        cache.refresh_symbol_changes(ROOT)
        from backend.eod import scan, store
        hist = store.build(ROOT)
        from backend.eod import sectors
        info = sectors.classify(ROOT, hist)
        cup, vb = scan.run(hist, sector_info=info)
        setup = scan.run_setup(hist, info)
        out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("frontend/public/eod")
        scan.write(out, cup, vb, hist, setup)
        try:  # Weekly Sectors / Heatmap report (2026-11-26); a failure here never stops the rest of the evening job
            from backend.eod import weekly
            weekly.write(out, ROOT, hist)
        except Exception:  # noqa: BLE001
            logging.exception("weekly sectors report from EOD data failed")
        try:  # Market event days (2026-12-05)
            from backend.eod import events
            events.write(out, hist)
        except Exception:  # noqa: BLE001
            logging.exception("market events failed")
        try:  # Sector Rotation (2026-12-07)
            from backend.eod import rotation
            rotation.write(out, hist)
        except Exception:  # noqa: BLE001
            logging.exception("sector rotation failed")
        try:  # One Red scanner: the first red candle after a big rally (2026-12-19)
            from backend.eod import one_red_scan
            one_red_scan.write(out, hist, info)
        except Exception:  # noqa: BLE001
            logging.exception("one red scan failed")
        try:  # Nifty movers: points each Nifty 50 stock moved the index, last 30 sessions (2026-12-24)
            from backend.services import nifty_contrib
            nifty_contrib.write(out, ROOT, hist)
        except Exception:  # noqa: BLE001
            logging.exception("nifty movers failed")
        try:  # Live strategy preview base: RSI states of strong / leading sector stocks (2026-12-21)
            from backend.eod import live_base
            live_base.write(out, hist, info)
        except Exception:  # noqa: BLE001
            logging.exception("live strategy base failed")
        try:  # Range Analysis across the market: each month's range move of every liquid stock (2027-01-01)
            from backend.eod import range_months
            range_months.write(out, hist, info)
        except Exception:  # noqa: BLE001
            logging.exception("range months failed")
        try:  # Bull Market: the 3 monthly checks, past bull phases, sectors and stocks (2027-01-01)
            from backend.eod import bull_market
            bull_market.write(out, ROOT, hist, info)
        except Exception:  # noqa: BLE001
            logging.exception("bull market failed")
        try:  # Numerology tested on the market (2026-12-16)
            from backend.eod import numerology
            numerology.write(out, hist)
        except Exception:  # noqa: BLE001
            logging.exception("numerology stats failed")
        try:  # FII / DII money flow (2026-12-20)
            from backend.eod import flows
            flows.write(out)
        except Exception:  # noqa: BLE001
            logging.exception("fii / dii flows failed")
        try:  # Market Weather - world / India / sectors by RSI (2026-12-20)
            from backend.eod import world
            world.write(out, ROOT, hist, info)
        except Exception:  # noqa: BLE001
            logging.exception("market weather failed")
        print(f"daily: {got} new day files; data to {cup['data_as_of']}; {len(cup['results'])} cups, {len(vb['strategies']['Value Buy'])} value buy -> {out}")
        return
    elif cmd == "scan":
        from backend.eod import scan, store
        hist = store.load(ROOT) if (ROOT / "history.pkl").exists() and "--rebuild" not in sys.argv else store.build(ROOT)
        from backend.eod import sectors
        info = sectors.classify(ROOT, hist)
        cup, vb = scan.run(hist, sector_info=info)
        setup = scan.run_setup(hist, info)
        out = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "out"
        scan.write(out, cup, vb, hist, setup)
        try:  # Weekly Sectors / Heatmap report (2026-11-26); a failure here never stops the rest of the evening job
            from backend.eod import weekly
            weekly.write(out, ROOT, hist)
        except Exception:  # noqa: BLE001
            logging.exception("weekly sectors report from EOD data failed")
        try:  # Market event days (2026-12-05)
            from backend.eod import events
            events.write(out, hist)
        except Exception:  # noqa: BLE001
            logging.exception("market events failed")
        try:  # Sector Rotation (2026-12-07)
            from backend.eod import rotation
            rotation.write(out, hist)
        except Exception:  # noqa: BLE001
            logging.exception("sector rotation failed")
        try:  # One Red scanner: the first red candle after a big rally (2026-12-19)
            from backend.eod import one_red_scan
            one_red_scan.write(out, hist, info)
        except Exception:  # noqa: BLE001
            logging.exception("one red scan failed")
        try:  # Nifty movers: points each Nifty 50 stock moved the index, last 30 sessions (2026-12-24)
            from backend.services import nifty_contrib
            nifty_contrib.write(out, ROOT, hist)
        except Exception:  # noqa: BLE001
            logging.exception("nifty movers failed")
        try:  # Live strategy preview base: RSI states of strong / leading sector stocks (2026-12-21)
            from backend.eod import live_base
            live_base.write(out, hist, info)
        except Exception:  # noqa: BLE001
            logging.exception("live strategy base failed")
        try:  # Range Analysis across the market: each month's range move of every liquid stock (2027-01-01)
            from backend.eod import range_months
            range_months.write(out, hist, info)
        except Exception:  # noqa: BLE001
            logging.exception("range months failed")
        try:  # Bull Market: the 3 monthly checks, past bull phases, sectors and stocks (2027-01-01)
            from backend.eod import bull_market
            bull_market.write(out, ROOT, hist, info)
        except Exception:  # noqa: BLE001
            logging.exception("bull market failed")
        try:  # Numerology tested on the market (2026-12-16)
            from backend.eod import numerology
            numerology.write(out, hist)
        except Exception:  # noqa: BLE001
            logging.exception("numerology stats failed")
        try:  # FII / DII money flow (2026-12-20)
            from backend.eod import flows
            flows.write(out)
        except Exception:  # noqa: BLE001
            logging.exception("fii / dii flows failed")
        try:  # Market Weather - world / India / sectors by RSI (2026-12-20)
            from backend.eod import world
            world.write(out, ROOT, hist, info)
        except Exception:  # noqa: BLE001
            logging.exception("market weather failed")
        print(f"scan: {cup['stocks_scanned']} stocks, {len(cup['results'])} cups, {len(vb['strategies']['Value Buy'])} value buy -> {out}")
        return
    else:
        got = cache.fetch_range(today - dt.timedelta(days=10), today)
    print(f"{cmd}: {got} new day files; {len(cache.days())} days cached in {ROOT}")


if __name__ == "__main__":
    main()
