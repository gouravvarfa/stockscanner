import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useChart } from "../chart/ChartContext";
import { useOneRedLive, type OneRedTrigger } from "../context/OneRedLiveContext";
import { useLiveStrategies, type StrategyAlert } from "../context/LiveStrategiesContext";

const TF_LABEL: Record<string, string> = { "1d": "Daily", "1w": "Weekly", "1M": "Monthly" };
const CHART_TF: Record<string, "1D" | "1W" | "1M"> = { "1d": "1D", "1w": "1W", "1M": "1M" };
const price = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const AUTO_CLOSE_MS = 10_000; // owner, 2026-12-21: "pop 10 sec bad apne app chalejaye"

/** The alert sound (owner, 2026-12-21: "pop ka sound or change karo"): a soft electric-piano "ding-ding" - two notes a
 *  fifth apart (A5 then E6) over a quiet A4, each an FM tine (a sine whose brightness fades as it rings) with a gentle
 *  stereo-free echo. Made in the browser, no sound file; silent when the browser blocks audio until the page is first clicked. */
const ALERT_SOUND = false;
function chime() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const out = ctx.createGain();
    out.gain.value = 0.38;
    const echo = ctx.createDelay();
    echo.delayTime.value = 0.19;
    const echoGain = ctx.createGain();
    echoGain.gain.value = 0.18;
    out.connect(ctx.destination);
    out.connect(echo).connect(echoGain).connect(ctx.destination);
    const tine = (hz: number, at: number, len: number, level: number) => {
      const t = ctx.currentTime + at;
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modGain = ctx.createGain();
      const amp = ctx.createGain();
      car.frequency.value = hz;
      mod.frequency.value = hz * 2;
      modGain.gain.setValueAtTime(hz * 1.6, t);            // bright strike ...
      modGain.gain.exponentialRampToValueAtTime(hz * 0.02, t + 0.35); // ... mellowing into a pure tone
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.exponentialRampToValueAtTime(level, t + 0.006);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + len);
      mod.connect(modGain).connect(car.frequency);
      car.connect(amp).connect(out);
      car.start(t); mod.start(t);
      car.stop(t + len + 0.05); mod.stop(t + len + 0.05);
    };
    tine(880, 0, 0.9, 0.55); // A5
    tine(440, 0, 1.2, 0.18); // A4 under it
    tine(1318.5, 0.13, 1.3, 0.5); // E6
    setTimeout(() => void ctx.close(), 2000);
  } catch {
    /* no audio: the popup still shows */
  }
}

const MAX_CARDS = 3;
const rsi = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(1));
/** D · W · M for the RSI strategies, D · 1H · 15m for Minor GFS */
const rsiLine = (a: StrategyAlert) => (a.m15 !== undefined ? `D ${rsi(a.d)} · 1H ${rsi(a.h)} · 15m ${rsi(a.m15)}` : `D ${rsi(a.d)} · W ${rsi(a.w)} · M ${rsi(a.m)}`);

function strategyNotice(a: StrategyAlert) {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    new Notification(`${a.strategy}: ${a.symbol}`, {
      body: `Qualifies live now · RSI ${rsiLine(a)}${a.ltp != null ? ` · price ${price(a.ltp)}` : ""}`,
      tag: `live-strategy-${a.key}`, silent: true,
    });
  } catch {
    /* the popup is enough */
  }
}

function desktopNotice(t: OneRedTrigger) {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    new Notification(`One Red entry: ${t.symbol}`, {
      body: `${TF_LABEL[t.tf] ?? t.tf} · price ${price(t.ltp)} crossed the entry ${price(t.entry)} · stop ${price(t.stop)}`,
      tag: `one-red-${t.key}`, silent: true,
    });
  } catch {
    /* some browsers allow notifications only from a service worker - the popup is enough */
  }
}

/**
 * The live One Red entry popups (2026-12-21, owner: "alret tayar karo ... pop up bhi scanner me"): bottom-right, on
 * every page, one card per setup whose price reached its entry while the app was open - with a chime and, when the
 * browser allows it, a desktop notification. Each card opens the chart, goes to the One Red list, or closes; it closes
 * by itself after 10 seconds.
 */
export function OneRedAlerts() {
  const { alerts, dismiss } = useOneRedLive();
  const strat = useLiveStrategies();
  const { openChart } = useChart();
  const navigate = useNavigate();
  const announced = useRef(new Set<string>());

  useEffect(() => {
    const fresh = alerts.filter((a) => !announced.current.has(a.key));
    const freshS = strat.alerts.filter((a) => !announced.current.has(`s:${a.key}`));
    if (!fresh.length && !freshS.length) return;
    for (const a of fresh) {
      announced.current.add(a.key);
      desktopNotice(a);
    }
    for (const a of freshS) {
      announced.current.add(`s:${a.key}`);
      strategyNotice(a);
    }
    // owner, 23 Dec 2026: "jo ring hai notification me usse band karo" - popups stay, no sound
    if (ALERT_SOUND) chime();
  }, [alerts, strat.alerts]);

  // each card closes 10 s after it came - its own timer, not restarted when another card arrives
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const sDismiss = strat.dismiss;
  useEffect(() => {
    const live = new Set([...alerts.map((a) => a.key), ...strat.alerts.map((a) => `s:${a.key}`)]);
    for (const a of alerts) if (!timers.current.has(a.key)) timers.current.set(a.key, setTimeout(() => dismiss(a.key), AUTO_CLOSE_MS));
    for (const a of strat.alerts) {
      const k = `s:${a.key}`;
      if (!timers.current.has(k)) timers.current.set(k, setTimeout(() => sDismiss(a.key), AUTO_CLOSE_MS));
    }
    for (const [k, t] of timers.current) if (!live.has(k)) { clearTimeout(t); timers.current.delete(k); }
  }, [alerts, strat.alerts, dismiss, sDismiss]);
  useEffect(() => () => { for (const t of timers.current.values()) clearTimeout(t); }, []);

  if (!alerts.length && !strat.alerts.length) return null;
  // at most MAX_CARDS cards at a time (one on a phone, by CSS) so a burst of alerts never covers the screen; the rest
  // wait their turn, and "Clear all" closes them together
  const total = alerts.length + strat.alerts.length;
  const shownS = strat.alerts.slice(0, MAX_CARDS);
  const shownR = alerts.slice(0, Math.max(0, MAX_CARDS - shownS.length));
  const clearAll = () => { strat.alerts.forEach((a) => sDismiss(a.key)); alerts.forEach((a) => dismiss(a.key)); };
  return (
    <div className="ora-stack" role="region" aria-label="Live alerts" aria-live="polite">
      {total > 1 && (
        <div className="ora-more">
          <span><b>{total}</b> new alerts</span>
          <button type="button" onClick={clearAll}>Clear all</button>
        </div>
      )}
      {shownS.map((a) => (
        <div key={`s:${a.key}`} className="ora-card ora-card-strategy">
          <div className="ora-head">
            <span className="ora-dot" aria-hidden="true" />
            <span className="ora-kicker">{a.strategy} · qualifies live</span>
            <span className="ora-time">{a.at}</span>
            <button type="button" className="ora-x" aria-label={`Close the ${a.symbol} alert`} onClick={() => sDismiss(a.key)}>×</button>
          </div>
          <div className="ora-sym">{a.symbol}</div>
          <div className="ora-text">
            RSI <b>{rsiLine(a)}</b>
            {a.ltp != null ? ` · ${price(a.ltp)}` : ""}{a.sector ? ` · ${a.sector}` : ""}{a.fno ? " · F&O" : ""}
          </div>
          <div className="ora-actions">
            <button
              type="button"
              className="ora-btn ora-btn-main"
              onClick={() => {
                openChart(a.symbol, {
                  strategy: a.strategy, daily_rsi: a.d, weekly_rsi: a.w, monthly_rsi: a.m, signal_date: null,
                  timeframe: a.m15 !== undefined ? "15m" : "1D", divergence_timeframe: "Daily", multi: a.m15 !== undefined ? ["15m", "1H", "1D"] : undefined,
                  explanation: `${a.strategy} qualifies live at ${a.at}: RSI ${rsiLine(a)}.`,
                });
                sDismiss(a.key);
              }}
            >
              Open chart
            </button>
            <button type="button" className="ora-btn" onClick={() => { navigate(a.m15 !== undefined ? `/?minor=${encodeURIComponent(a.strategy)}#minor` : `/?tab=${encodeURIComponent(a.strategy)}`); sDismiss(a.key); }}>Live list</button>
          </div>
        </div>
      ))}
      {shownR.map((a) => (
        <div key={a.key} className="ora-card">
          <div className="ora-head">
            <span className="ora-dot" aria-hidden="true" />
            <span className="ora-kicker">One Red entry · {TF_LABEL[a.tf] ?? a.tf}</span>
            <span className="ora-time">{a.at.slice(0, 5)}</span>
            <button type="button" className="ora-x" aria-label={`Close the ${a.symbol} alert`} onClick={() => dismiss(a.key)}>×</button>
          </div>
          <div className="ora-sym">{a.symbol}</div>
          <div className="ora-text">
            Price <b>{price(a.ltp)}</b> crossed the entry {price(a.entry)}. Stop {price(a.stop)}
            {a.sector ? ` · ${a.sector}` : ""}{a.fno ? " · F&O" : ""}
          </div>
          <div className="ora-actions">
            <button
              type="button"
              className="ora-btn ora-btn-main"
              onClick={() => {
                openChart(a.symbol, {
                  strategy: "One Red", daily_rsi: null, weekly_rsi: null, monthly_rsi: null, signal_date: a.red_date ?? null,
                  timeframe: CHART_TF[a.tf] ?? "1D", divergence_timeframe: TF_LABEL[a.tf] ?? "Daily",
                  explanation: `One Red entry triggered at ${a.at.slice(0, 5)}: price ${price(a.ltp)} crossed ${price(a.entry)}. Stop ${price(a.stop)}.`,
                });
                dismiss(a.key);
              }}
            >
              Open chart
            </button>
            <button type="button" className="ora-btn" onClick={() => { navigate("/one-red"); dismiss(a.key); }}>One Red list</button>
          </div>
        </div>
      ))}
    </div>
  );
}
