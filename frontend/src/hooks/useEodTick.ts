import { useEffect, useState } from "react";

/**
 * A counter that goes up when the end-of-day files may have changed (2026-12-08, user: "update hote hai turant kyo
 * nhi show hote"): the app stays open all day, but every /eod/*.json was read only once, when the page (or, for the
 * Weekly Sectors report, the whole app) first opened - the evening job's new data showed only after a reload.
 * Now: whenever the tab comes back into view (at most once a minute) and every 15 minutes while it is open.
 * Put it in the deps of the effect that fetches the file.
 */
const EVERY_MS = 15 * 60_000;
const MIN_GAP_MS = 60_000;

export function useEodTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let last = Date.now();
    const bump = () => {
      if (Date.now() - last < MIN_GAP_MS) return;
      last = Date.now();
      setTick((t) => t + 1);
    };
    const onVisible = () => { if (document.visibilityState === "visible") bump(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    const id = window.setInterval(bump, EVERY_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.clearInterval(id);
    };
  }, []);
  return tick;
}

/** Cache-busting query for an end-of-day file: a new value on every read, so no cache layer can serve an old copy. */
export const eodBust = () => `t=${Date.now()}`;
