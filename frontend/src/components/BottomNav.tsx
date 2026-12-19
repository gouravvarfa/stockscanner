import { NavLink, useNavigate } from "react-router-dom";
import { navigateSmoothly } from "../services/pageTransition";
import { DashboardIcon, TargetIcon, TrendIcon } from "./icons";

// Exactly the 4 primary destinations, per the mobile design spec — every
// other page (Top Bottom
// Backtesting, the raw Stock Scanner list) stays reachable through the
// hamburger menu / sidebar, not crowded into the bottom bar.
const BOTTOM_NAV_ITEMS = [
  { to: "/", label: "Scanner", end: true, icon: DashboardIcon },
  { to: "/strategies", label: "Backtesting", icon: TargetIcon },
  // Scan History and Settings left the menus (owner, 2026-12-19); One Red takes their place
  { to: "/one-red", label: "One Red", icon: TrendIcon },
];

/** Mobile-only fixed bottom navigation (hidden on desktop via CSS). */
export function BottomNav() {
  const navigate = useNavigate();
  return (
    <nav className="bottom-nav" aria-label="Primary">
      {BOTTOM_NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => (isActive ? "bottom-nav-link active" : "bottom-nav-link")}
            onClick={(e) => navigateSmoothly(e, navigate, item.to)}
          >
            <Icon width={20} height={20} />
            <span>{item.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}
