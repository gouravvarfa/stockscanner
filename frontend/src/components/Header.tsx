import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { useScan } from "../context/ScanContext";
import { MenuIcon, MoonIcon, SunIcon } from "./icons";
import { ensureAngelOneConnected, getConnectionState, onConnectionChange } from "../services/angeloneAutoConnect";
import { navTrail } from "./Sidebar";
import { OPEN_QTY_CALC } from "./PositionCalc";
import { OPEN_WHATS_NEW, useHasUnseen } from "./WhatsNew";
import { useChart } from "../chart/ChartContext";

// USD/INR chart (2026-12-18): one click opens the front-month USD/INR future in the chart drawer. When USD/INR rises
// the Nifty has mostly fallen, and the other way round, so it sits in the header beside the market status.
function UsdInrButton() {
  const { openChart } = useChart();
  return (
    <button
      type="button"
      className="market-status qty-button header-desktop-only"
      onClick={() => openChart("USDINR", {
        strategy: "USD/INR", daily_rsi: null, weekly_rsi: null, monthly_rsi: null, signal_date: null,
        indicators: { rsi: true, volume: false, bollinger: false },
      })}
      title="USD/INR chart (front-month NSE currency future)"
      aria-label="Open the USD/INR chart"
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5" />
      </svg>
      <span>USD/INR</span>
    </button>
  );
}

function useConnectionState() {
  const [s, setS] = useState(getConnectionState());
  useEffect(() => onConnectionChange(setS), []);
  return s;
}

const IST_OFFSET_MINUTES = 5.5 * 60;

function getIstNow(): Date {
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  return new Date(utcMs + IST_OFFSET_MINUTES * 60000);
}

// NSE cash-market hours: 09:15-15:30 IST, Monday-Friday. A simple, honest
// computation from the real current time — not a live feed of holidays, so
// it can be wrong on exchange holidays, but never fabricates a status.
function isMarketOpen(ist: Date): boolean {
  const day = ist.getDay();
  if (day === 0 || day === 6) return false;
  const minutes = ist.getHours() * 60 + ist.getMinutes();
  return minutes >= 9 * 60 + 15 && minutes <= 15 * 60 + 30;
}

function useTheme() {
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      return (localStorage.getItem("scanner-theme") as "light" | "dark") ?? "light";
    } catch {
      return "light";
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("scanner-theme", theme);
    } catch {
      /* private browsing / storage blocked — theme just won't persist */
    }
  }, [theme]);

  return { theme, toggle: () => setTheme((t) => (t === "light" ? "dark" : "light")) };
}

export function Header({ onToggleSidebar }: { onToggleSidebar: () => void }) {
  const [ist, setIst] = useState(getIstNow());
  const { theme, toggle } = useTheme();
  const { scanning } = useScan();
  const unseen = useHasUnseen();

  useEffect(() => {
    const id = setInterval(() => setIst(getIstNow()), 30_000);
    return () => clearInterval(id);
  }, []);

  const open = isMarketOpen(ist);
  const trail = navTrail(useLocation().pathname);
  const conn = useConnectionState();
  const connOk = conn.phase === "connected";
  const connBusy = conn.phase === "checking" || conn.phase === "waking" || conn.phase === "connecting";
  const timeLabel = ist.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });

  return (
    <header className="app-header">
      <div className="header-left">
        <button className="icon-button hamburger-button" onClick={onToggleSidebar} title="Menu" aria-label="Open menu">
          <MenuIcon width={18} height={18} />
        </button>
        <img src="/logo-mark.png" alt="" className="header-brand-logo" width={24} height={24} />
        <span className="header-brand-mobile">Scanner</span>
        {trail.length > 0 && (
          <nav className="header-crumbs" aria-label="Breadcrumb">
            {trail.map((t, i) => (
              <span key={t} className={i === trail.length - 1 ? "crumb current" : "crumb"} aria-current={i === trail.length - 1 ? "page" : undefined}>
                {t}
              </span>
            ))}
          </nav>
        )}
        {scanning && (
          <span className="scanning-indicator">
            <span className="spinner" />
            Scanning A Group…
          </span>
        )}
      </div>
      <div className="header-right">
        <button
          type="button"
          className="market-status"
          onClick={() => void ensureAngelOneConnected()}
          title={conn.message + (connOk ? "" : " - click to retry")}
          style={{ cursor: "pointer", border: "none", background: "transparent", font: "inherit", color: "inherit" }}
        >
          <span className={connOk ? "dot" : "dot closed"} style={connOk ? undefined : { background: connBusy ? "#f59e0b" : "#ef4444" }} />
          <span className="conn-text">{connOk ? "Connected" : connBusy ? (conn.phase === "waking" ? "Server waking…" : "Connecting…") : "Disconnected"}</span>
        </button>
        <div className="market-status">
          <span className={open ? "dot" : "dot closed"} />
          <span>{open ? "Market Open" : "Market Closed"}</span>
          <span className="time">{timeLabel} (IST)</span>
        </div>
        <UsdInrButton />
        <button
          type="button"
          className="market-status qty-button"
          onClick={() => window.dispatchEvent(new Event(OPEN_QTY_CALC))}
          title="Quantity calculator: how many shares to buy for your risk"
          aria-label="Open the quantity calculator"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 7h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15v3M8 18h4" />
          </svg>
          <span>Qty calc</span>
        </button>
        <button
          type="button"
          className="icon-button wn-btn"
          onClick={() => window.dispatchEvent(new Event(OPEN_WHATS_NEW))}
          title="What's new"
          aria-label={unseen ? "What's new (new updates)" : "What's new"}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
          </svg>
          {unseen && <span className="wn-dot" />}
        </button>
        <button
          className="icon-button header-desktop-only"
          onClick={toggle}
          title="Toggle theme"
          aria-label="Toggle theme"
        >
          {theme === "light" ? <MoonIcon width={16} height={16} /> : <SunIcon width={16} height={16} />}
        </button>
      </div>
    </header>
  );
}
