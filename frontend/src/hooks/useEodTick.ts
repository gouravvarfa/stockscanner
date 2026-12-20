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

/** 2026-12-16 (owner: "internet system par na ho toh bhi update ho"): the evening job runs in GitHub Actions and commits
 *  /eod/*.json to main; they are read straight from GitHub (public repo, CORS open, ~5 min CDN cache), so a new day
 *  shows without a site deploy. The copy shipped with the site (/eod/...) is the fallback. */
const EOD_RAW = "https://raw.githubusercontent.com/gouravvarfa/stockscanner/main/frontend/public/eod/";
export async function eodFetch(path: string, init?: RequestInit, missingIsFinal = false): Promise<Response> {
  try {
    const r = await fetch(EOD_RAW + path, init);
    if (r.ok || (missingIsFinal && r.status === 404)) return r; // a 404 on GitHub: the site has no such file either
  } catch {
    /* GitHub unreachable: use the site's copy */
  }
  return fetch(`/eod/${path}`, init);
}
