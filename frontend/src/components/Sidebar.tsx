import type React from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { navigateSmoothly } from "../services/pageTransition";
import {
  CalendarIcon,
  AngleIcon,
  ChartBarIcon,
  DashboardIcon,
  HistoryIcon,
  SectorIcon,
  TargetIcon,
  HeatmapIcon,
  StarIcon,
  TrendIcon,
  ValueTagIcon,
} from "./icons";

/** Live Strategies menu icon: a pulse line (live). */
function PulseIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M3 12h4l2.5-6 4 12 2.5-6H21" />
    </svg>
  );
}

/** USD/INR menu icon: two arrows, one each way (an exchange rate). */
function CurrencyIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5" />
    </svg>
  );
}

type NavItem = { to: string; label: string; end?: boolean; icon: typeof DashboardIcon; tone: string };

// The menu (one flat list). Order set by the user (2026-11-23): Dashboard, Strategies, Cup Breakout, Value Buy, Weekly
// Sectors, Heatmap, Top Bottom, 15-Min Breakout, Gann Square, Angle Projection, Anniversary Dates, Astro Watch, then
// the rest, Settings last. `tone`: each item's
// own colour for its icon tile and its active tint (see design.css).
// 2026-12-19 owner: "ratio chart, stock scanner, scan history side bar se hata do", "or setting bhi hata do" - the pages
// stay reachable by their address; only the menu items are gone. 2026-12-20 owner: "top bottom scanner ko hata do abhi" - same.
export const NAV_ITEMS: NavItem[] = [
  // Setup Scanner left the menu (owner, 2026-12-21: "setup scanner hatado ... jo sabse uppar hai"): Live Strategies is the first page
  { to: "/", label: "Live Strategies", end: true, icon: PulseIcon, tone: "#15803d" }, // 2026-12-21 owner: Strategy One / GFS / Advanced GFS / 50 GFS live, PRD / NRD tabs
  { to: "/one-red", label: "One Red", icon: TrendIcon, tone: "#0369a1" },
  { to: "/option-simulator", label: "Option Simulator", icon: TargetIcon, tone: "#7c3aed" }, // 2026-12-21 owner: "ek proper option simulator banao" (paper trading) // 2026-12-17 owner: One Red backtest (index); 2026-12-19 + stocks 2nd in the menu (owner, 19 Dec 2026: "one red ko dusre number par lao")
  { to: "/futures-charts", label: "Futures Charts", icon: ChartBarIcon, tone: "#b45309" }, // 2026-12-28 owner: "alag alag stock laga du waha par futures me" (D · W · M panes, one stock each)
  { to: "/top-down", label: "Top Down Approach", icon: HeatmapIcon, tone: "#0e7490" }, // 2026-12-20 owner: top-down World -> India -> Sectors -> Signals, by RSI
  { to: "/bull-market", label: "Bull Market", icon: TrendIcon, tone: "#15803d" }, // 2027-01-01 owner: "sara banao or alag se side bar me bull market ka rakho name"
  { to: "/strategies", label: "Backtesting", icon: TargetIcon, tone: "#0f766e" },
  { to: "/cup-breakout", label: "Cup Breakout", icon: SectorIcon, tone: "#ca8a04" },
  { to: "/value-buy", label: "Value Buy", icon: ValueTagIcon, tone: "#0d9488" },
  { to: "/weekly-sectors", label: "Weekly Sectors", icon: TrendIcon, tone: "#16a34a" },
  { to: "/sector-rotation", label: "Sector Rotation", icon: HeatmapIcon, tone: "#0e7490" },
  { to: "/usd-inr", label: "USD/INR", icon: CurrencyIcon, tone: "#2563eb" }, // 2026-12-18 owner: "side bar me alag se add karna"
  { to: "/heatmap", label: "Heatmap", icon: HeatmapIcon, tone: "#65a30d" },
  { to: "/range-analysis", label: "Range Analysis", icon: ChartBarIcon, tone: "#0891b2" },
  { to: "/top-bottom", label: "Top Bottom Backtesting", icon: TrendIcon, tone: "#ea580c" },
  { to: "/breakout-15", label: "15-Min Breakout", icon: TrendIcon, tone: "#0284c7" },
  { to: "/gann-time", label: "Gann Square", icon: CalendarIcon, tone: "#0f5e9c" },
  { to: "/gann-angles", label: "Angle Projection", icon: AngleIcon, tone: "#4f46e5" },
  { to: "/numerology", label: "Numerology", icon: StarIcon, tone: "#b45309" }, // 2026-12-16 owner: "angel projection ke niche rakho"
  { to: "/anniversary-dates", label: "Anniversary Dates", icon: HistoryIcon, tone: "#b45309" },
  { to: "/event-days", label: "Event Days", icon: HistoryIcon, tone: "#0369a1" },
  { to: "/trading-panchang", label: "Trading Panchang", icon: StarIcon, tone: "#ea580c" },
  { to: "/astro-watch", label: "Astro Watch", icon: StarIcon, tone: "#d97706" },
];

const SUB_PAGES: Record<string, string> = {
  "/strategies/system-one": "System One",
  "/strategies/gfs": "GFS",
  "/strategies/advanced-gfs": "Advanced GFS",
  "/strategies/gfs-50": "50 GFS",
};

/** Breadcrumb for the top bar, e.g. ["Top Bottom Backtesting"] or ["Backtesting", "GFS", "All Stocks"]. */
export function navTrail(pathname: string): string[] {
  const path = pathname.replace(/\/+$/, "") || "/";
  for (const item of NAV_ITEMS) {
    const hit = item.to === "/" ? path === "/" : path === item.to || path.startsWith(item.to + "/");
    if (!hit) continue;
    const trail = [item.label];
    const sub = Object.keys(SUB_PAGES).find((p) => path === p || path.startsWith(p + "/"));
    if (sub) trail.push(SUB_PAGES[sub]);
    if (sub && path.endsWith("/stocks")) trail.push("All Stocks");
    return trail;
  }
  return [];
}

/**
 * On desktop this is the always-visible left rail. On mobile (see the `.app-sidebar` responsive rules) it
 * becomes an off-canvas panel toggled by the hamburger button in Header — `open`/`onClose` are only
 * meaningful there; desktop ignores them.
 */
export function Sidebar({ open, onClose }: { open?: boolean; onClose?: () => void }) {
  const navigate = useNavigate();
  return (
    <>
      {open && <div className="sidebar-backdrop" onClick={onClose} aria-hidden="true" />}
      <aside className={open ? "app-sidebar open" : "app-sidebar"}>
        <div className="sidebar-brand">
          <img src="/logo-mark.png" alt="" className="brand-mark" width={36} height={36} />
          <span className="brand-name">Scanner</span>
          <span className="brand-tag">NSE strategy scanner</span>
        </div>
        <nav className="sidebar-nav" aria-label="Main">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => (isActive ? "sidebar-link active" : "sidebar-link")}
                style={{ "--tone": item.tone } as React.CSSProperties}
                onClick={(e) => {
                  onClose?.();
                  navigateSmoothly(e, navigate, item.to);
                }}
              >
                <span className="nav-tile">
                  <Icon />
                </span>
                <span className="nav-label">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
        <div className="sidebar-foot">
          <span className="sidebar-foot-dot" />
          NSE · BSE · MCX
        </div>
      </aside>
    </>
  );
}
