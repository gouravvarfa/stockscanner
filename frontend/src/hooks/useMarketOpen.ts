import { useEffect, useState } from "react";
import { NSE_HOLIDAYS } from "../data/nseHolidays";

/**
 * Is the NSE session on (09:15-15:30 IST on a trading day), and in how many ms does that change (2026-12-29, owner:
 * "laurus lab update kyu nhi hua kal one red hogya hai"). The live streams (One Red, Live Strategies, Heatmap, Option
 * Simulator, Nifty movers) close when the server says the market is shut - and an app opened before 9:15 then stayed
 * without live data all day, as nothing opened them again. Put useMarketOpen() in the effect's deps: the effect runs
 * again when the session starts and when it ends (for the closing list). A few seconds of slack let the server's
 * clock agree.
 */
const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const OPEN_MS = (9 * 60 + 15) * 60_000 + 5_000;
const CLOSE_MS = (15 * 60 + 30) * 60_000 + 5_000;
const RECHECK_MS = 3 * 3600_000; // a long timer is re-armed, never trusted for a whole weekend

export function marketPhase(now = new Date()): { open: boolean; changeInMs: number } {
  const t = now.getTime() + IST_MS; // the IST wall clock, read with getUTC*
  const midnight = Math.floor(t / DAY_MS) * DAY_MS;
  for (let i = 0; i < 15; i++) {
    const day = midnight + i * DAY_MS;
    const d = new Date(day);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6 || NSE_HOLIDAYS.has(d.toISOString().slice(0, 10))) continue;
    if (t < day + OPEN_MS) return { open: false, changeInMs: day + OPEN_MS - t };
    if (t < day + CLOSE_MS) return { open: true, changeInMs: day + CLOSE_MS - t };
  }
  return { open: false, changeInMs: RECHECK_MS };
}

export function useMarketOpen(): boolean {
  const [open, setOpen] = useState(() => marketPhase().open);
  useEffect(() => {
    let timer: number | undefined;
    const arm = () => {
      window.clearTimeout(timer);
      const p = marketPhase();
      setOpen(p.open);
      timer = window.setTimeout(arm, Math.min(p.changeInMs, RECHECK_MS));
    };
    // timers sleep with the device (an iPad overnight): checked again whenever the app comes back into view
    const onVisible = () => { if (document.visibilityState === "visible") arm(); };
    arm();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);
  return open;
}
