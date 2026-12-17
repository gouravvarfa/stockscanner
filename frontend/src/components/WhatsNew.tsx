import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";

/**
 * "What's new" announcement (2026-12-17, owner: "kuch new function add kare na ek proffesional pop aana chahiye ki yah
 * add hua hai screen par").
 * When a release is added to the top of RELEASES, every device shows it once in a centred dialog (a bottom sheet on a
 * phone). The header's "What's new" button reopens it any time and carries a dot until the newest release is seen.
 * To announce a new feature: add an entry at the TOP of RELEASES with a new id (the date, plus a letter for a second
 * release on the same day).
 */

export type Feature = { title: string; text: string; to?: string; tag?: "New" | "Improved" | "Fixed" };
export type Release = { id: string; date: string; title: string; features: Feature[] };

export const RELEASES: Release[] = [
  {
    id: "2026-12-17b",
    date: "17 Dec 2026",
    title: "One Red backtest",
    features: [
      { tag: "New", title: "One Red backtest", text: "Two or more green candles, then one red: buy above the red high, stop at its low, target 1:2. Test it on Nifty or Bank Nifty for any dates.", to: "/one-red" },
      { tag: "New", title: "Every timeframe", text: "1, 3, 5, 10, 15, 30 minute, 1 hour, daily and weekly. Minute timeframes are built from real 1-minute candles, so the order of entry, stop and target is exact.", to: "/one-red" },
      { tag: "New", title: "Results in rupees", text: "Win %, points, rupees after costs at 1% risk on ₹1 crore, max drawdown, a year-by-year table, all intraday timeframes side by side and the full trade list (CSV).", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-17",
    date: "17 Dec 2026",
    title: "Numerology is here",
    features: [
      { tag: "New", title: "Numerology page", text: "Your Life Path, Mulank, Bhagyank, name numbers, personal year, month and day, life stages and the Lo Shu grid — all from your date of birth and name.", to: "/numerology" },
      { tag: "New", title: "Download a PDF report", text: "One button makes a full A4 report of all your numbers, profiles, cycles, Lo Shu grid and action plan. Choose \"Save as PDF\" in the print window.", to: "/numerology" },
      { tag: "New", title: "A guide on every number", text: "Tap any number to read what it means in simple English — your personality, strengths, what to watch, affirmations and a daily plan.", to: "/numerology" },
      { tag: "New", title: "Numerology and the market", text: "See which stocks' numbers match yours and which days suit you, with a 20-year test of whether numbers really move the market.", to: "/numerology" },
    ],
  },
  {
    id: "2026-12-16",
    date: "16 Dec 2026",
    title: "Data that updates by itself",
    features: [
      { tag: "Improved", title: "Evening data from the cloud", text: "The end-of-day NSE data now updates every evening on its own, even when your computer is off." },
    ],
  },
  {
    id: "2026-12-14",
    date: "14 Dec 2026",
    title: "Scans and Cup Breakout",
    features: [
      { tag: "Improved", title: "Scans run when you click", text: "A scan starts only from its button, and the weekly report updates once per weekly close — not again and again." },
      { tag: "Fixed", title: "Cup Breakout: recent breakouts", text: "A stock shows as a Recent Breakout only while the price is still above the breakout level.", to: "/cup-breakout" },
    ],
  },
];

export const OPEN_WHATS_NEW = "scanner:open-whats-new";
const SEEN_KEY = "scanner.whatsNew.seen";
const latest = RELEASES[0];

function readSeen(): string | null {
  try { return localStorage.getItem(SEEN_KEY); } catch { return null; }
}
function markSeen() {
  try { localStorage.setItem(SEEN_KEY, latest.id); } catch { /* storage blocked */ }
  window.dispatchEvent(new Event(SEEN_KEY));
}

/** True while the newest release has not been seen on this device (for the header dot). */
export function useHasUnseen() {
  const [unseen, setUnseen] = useState(() => readSeen() !== latest.id);
  useEffect(() => {
    const on = () => setUnseen(readSeen() !== latest.id);
    window.addEventListener(SEEN_KEY, on);
    return () => window.removeEventListener(SEEN_KEY, on);
  }, []);
  return unseen;
}

function Spark() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
    </svg>
  );
}

export function WhatsNew({ hold = false }: { hold?: boolean }) {
  const [open, setOpen] = useState(false);
  const [showOld, setShowOld] = useState(false);
  const navigate = useNavigate();

  // Show the newest release once per device, a moment after the app opens (not while a new version is loading).
  useEffect(() => {
    if (hold || readSeen() === latest.id) return;
    const t = window.setTimeout(() => setOpen(true), 1200);
    return () => window.clearTimeout(t);
  }, [hold]);
  useEffect(() => {
    const on = () => { setShowOld(false); setOpen(true); };
    window.addEventListener(OPEN_WHATS_NEW, on);
    return () => window.removeEventListener(OPEN_WHATS_NEW, on);
  }, []);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  if (!open) return null;
  function close() { markSeen(); setOpen(false); }
  const go = (to: string) => { close(); navigate(to); };

  return createPortal(
    <div className="wn-overlay" onClick={close}>
      <div className="wn-dialog" role="dialog" aria-modal="true" aria-labelledby="wn-title" onClick={(e) => e.stopPropagation()}>
        <div className="wn-head">
          <span className="wn-icon"><Spark /></span>
          <div>
            <p className="wn-eyebrow">What's new · {latest.date}</p>
            <h2 id="wn-title">{latest.title}</h2>
          </div>
          <button type="button" className="wn-x" onClick={close} aria-label="Close">×</button>
        </div>
        <div className="wn-body">
          <ul className="wn-list">
            {latest.features.map((f) => (
              <li key={f.title}>
                <div className="wn-item-top">
                  {f.tag && <span className={`wn-tag wn-tag-${f.tag.toLowerCase()}`}>{f.tag}</span>}
                  <b>{f.title}</b>
                </div>
                <p>{f.text}</p>
                {f.to && <button type="button" className="wn-link" onClick={() => go(f.to!)}>Open →</button>}
              </li>
            ))}
          </ul>
          {RELEASES.length > 1 && (
            <div className="wn-old">
              <button type="button" className="wn-old-toggle" onClick={() => setShowOld((v) => !v)} aria-expanded={showOld}>
                {showOld ? "Hide earlier updates" : "Earlier updates"}
              </button>
              {showOld && RELEASES.slice(1).map((r) => (
                <div key={r.id} className="wn-old-rel">
                  <p className="wn-old-date">{r.date} · {r.title}</p>
                  <ul>{r.features.map((f) => <li key={f.title}><b>{f.title}</b> — {f.text}</li>)}</ul>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="wn-foot">
          <span className="muted small">You can open this again from "What's new" at the top.</span>
          <button type="button" className="primary-button" onClick={close}>Got it</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
