import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { eodBust, eodFetch, useEodTick } from "../hooks/useEodTick";
import {
  getWeeklyJob,
  loadLastReport,
  saveLastReport,
  startWeeklyReport,
  type WeeklyJob,
  type WeeklyReport,
} from "../services/weeklySectorsApi";

/**
 * The Weekly Sectors report run, kept at app level (2026-11-22): the report keeps running - and its progress keeps
 * showing - when you open another page, and the running job's id is remembered on this device, so even a page refresh
 * picks it up again. Weekly Sectors and Heatmap both read the same report from here.
 */

const JOB_KEY = "weekly-sectors:job";
const POLL_MS = 1500;
const AUTO_GAP_MS = 45 * 60_000;
/** When this device last started an automatic run (kept across app restarts, 2026-12-08). */
/** A poll that fails this many times in a row (network blip, server restart) ends the watch. */
const POLL_RETRIES = 6;

interface WeeklyReportValue {
  report: WeeklyReport | null;
  job: WeeklyJob | null;
  running: boolean;
  error: string | null;
  /** asOf: YYYY-MM-DD, or "" for the latest close. */
  run: (asOf?: string, auto?: boolean) => Promise<void>;
  /** No-op since 2026-12-21: the report updates from the evening end-of-day file only (Refresh runs it on demand). */
  ensureFresh: () => void;
}

/** IST wall clock as a Date whose UTC fields are IST. */
const istNow = (now: Date) => new Date(now.getTime() + 330 * 60_000);
/** The latest NSE close (15:30 IST on a weekday) at or before now, as a real timestamp. */
export function lastClose(now = new Date()): Date {
  const d = istNow(now);
  for (let i = 0; i < 8; i++) {
    const day = d.getUTCDay();
    const close = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 15, 30) - 330 * 60_000;
    if (day !== 0 && day !== 6 && close <= now.getTime()) return new Date(close);
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return new Date(0);
}
/** NSE cash market hours (09:15-15:30 IST, weekdays). */
export function marketOpen(now = new Date()): boolean {
  const ist = istNow(now);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return ist.getUTCDay() !== 0 && ist.getUTCDay() !== 6 && mins >= 9 * 60 + 15 && mins < 15 * 60 + 30;
}
/** 2026-12-08 (owner: "bar bar update kyu hota hai"): automatic runs are rationed per DEVICE, not per app session -
 *  after the close one automatic run per close (the evening EOD job's /eod/weekly.json replaces it at ~19:00), and in
 *  market hours at most one every 45 minutes. Reopening the app no longer starts another run. */
export function autoRunDue(prevAuto: number, now = new Date()): boolean {
  if (now.getTime() - prevAuto < AUTO_GAP_MS) return false;
  // 2026-12-14 (owner: "bus ek bar update ho bar bar na ho"): one automatic run per close, in market hours too - the
  // Refresh button still runs it any time.
  if (prevAuto >= lastClose(now).getTime()) return false;
  return true;
}
/** 2026-11-24 (user: Heatmap and Weekly Sectors update by themselves): a report is stale when it was made before the
 *  last close, or - while the market is open - when it is over an hour old. */
export function isStale(generatedAt: string | undefined, now = new Date()): boolean {
  if (!generatedAt) return true;
  const made = new Date(generatedAt).getTime();
  if (!Number.isFinite(made)) return true;
  if (made < lastClose(now).getTime()) return true;
  return marketOpen(now) && now.getTime() - made > 60 * 60_000;
}

const WeeklyReportContext = createContext<WeeklyReportValue | undefined>(undefined);

function rememberJob(id: string | null): void {
  try {
    if (id) localStorage.setItem(JOB_KEY, id);
    else localStorage.removeItem(JOB_KEY);
  } catch {
    // storage blocked: the run still works, it just is not picked up again after a refresh
  }
}

export function WeeklyReportProvider({ children }: { children: ReactNode }) {
  const [report, setReport] = useState<WeeklyReport | null>(() => loadLastReport());
  const [job, setJob] = useState<WeeklyJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const watching = useRef<string | null>(null);
  // the running job was started automatically: if it fails, keep the report on screen without a red error
  const autoRun = useRef(false);

  const finish = useCallback((j: WeeklyJob) => {
    setJob(j);
    rememberJob(null);
    watching.current = null;
    if (j.status === "done" && j.result) {
      setReport(j.result);
      saveLastReport(j.result);
    } else if (j.status === "failed") {
      if (!autoRun.current) setError(j.error ?? "The report could not be built.");
    }
  }, []);

  const watch = useCallback(
    (jobId: string) => {
      if (timer.current) clearTimeout(timer.current);
      watching.current = jobId;
      let misses = 0;
      const tick = async () => {
        if (watching.current !== jobId) return;
        try {
          const next = await getWeeklyJob(jobId);
          if (watching.current !== jobId) return;
          misses = 0;
          if (next.status === "running") {
            setJob(next);
            timer.current = setTimeout(tick, POLL_MS);
          } else finish(next);
        } catch (e) {
          if (watching.current !== jobId) return;
          // a network blip or a server restart: keep polling for a while before giving up
          if (++misses < POLL_RETRIES) {
            timer.current = setTimeout(tick, 3000 * misses);
            return;
          }
          watching.current = null;
          rememberJob(null);
          setJob(null);
          if (!autoRun.current) setError(e instanceof Error ? e.message : String(e));
        }
      };
      timer.current = setTimeout(tick, 400);
    },
    [finish],
  );

  const run = useCallback(
    async (asOf = "", auto = false) => {
      autoRun.current = auto;
      setError(null);
      try {
        const j = await startWeeklyReport(asOf);
        if (j.status !== "running") return finish(j);
        setJob(j);
        rememberJob(j.job_id);
        watch(j.job_id);
      } catch (e) {
        if (!auto) setError(e instanceof Error ? e.message : String(e));
      }
    },
    [finish, watch],
  );

  // 2026-12-21 (owner: "heat map update kyu horaha hai ... eod se bus sector update hojaye bhot hai"): no automatic runs
  // any more - the report comes from the evening job's /eod/weekly.json (below), the Heatmap's colours move with the
  // live stream in market hours, and Refresh still runs it on demand. Kept as a no-op so callers need no change.
  const ensureFresh = useCallback(() => undefined, []);

  // 2026-11-26: the evening job builds the report from NSE end-of-day data (/eod/weekly.json), so it is up to date
  // even when nobody opened the app. Used when it is newer than the report on this device. Read again whenever the
  // tab comes back and every 15 minutes (2026-12-08: it was read once per app session, so an open app never saw it).
  const eodTick = useEodTick();
  useEffect(() => {
    let alive = true;
    eodFetch(`weekly.json?${eodBust()}`, { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .then((eod: WeeklyReport | null) => {
        if (!alive || !eod?.generated_at) return;
        setReport((cur) => {
          // 2026-12-22 (owner: "update stuck nhi hona chahiye"): the evening job's report wins unless this device holds
          // one for a LATER market day. Comparing build times let an old manual run (built later, on older members)
          // hide every EOD update, e.g. LAURUSLABS missing from Pharma.
          const dayOf = (r: WeeklyReport) => String(r.as_of || r.end_date || "").slice(0, 10);
          if (cur && dayOf(cur) > dayOf(eod)) return cur;
          if (cur && dayOf(cur) === dayOf(eod) && cur.generated_at === eod.generated_at) return cur;
          saveLastReport(eod);
          return eod;
        });
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [eodTick]);

  // A run that was still going when this page was last open (or refreshed): pick it up again.
  useEffect(() => {
    let id: string | null = null;
    try {
      id = localStorage.getItem(JOB_KEY);
    } catch {
      id = null;
    }
    if (id) {
      setJob({ job_id: id, as_of: "", status: "running", done: 0, total: 0, phase: "Reconnecting to the running report…", current: "", error: null });
      watch(id);
    }
    return () => {
      if (timer.current) clearTimeout(timer.current);
      watching.current = null;
    };
  }, [watch]);

  return (
    <WeeklyReportContext.Provider value={{ report, job, running: job?.status === "running", error, run, ensureFresh }}>
      {children}
    </WeeklyReportContext.Provider>
  );
}

export function useWeeklyReport(): WeeklyReportValue {
  const ctx = useContext(WeeklyReportContext);
  if (!ctx) throw new Error("useWeeklyReport must be used within WeeklyReportProvider");
  return ctx;
}
