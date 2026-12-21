/** Colourful strategy logos for the Live Strategies boxes (owner, 2026-12-21: "ek ache se logo banao jo ki colour full
 * ho company logo jaise par clear dikhe ki yah system one hai"). Each one a gradient tile with its own mark. */
const BADGES: Record<string, { from: string; to: string; mark: string; small?: boolean }> = {
  "Strategy One": { from: "#2563eb", to: "#7c3aed", mark: "S1" },
  GFS: { from: "#059669", to: "#10b981", mark: "GFS", small: true },
  "Advanced GFS": { from: "#7c3aed", to: "#db2777", mark: "AG" },
  "50 GFS": { from: "#ea580c", to: "#f59e0b", mark: "50" },
  PRD: { from: "#0891b2", to: "#06b6d4", mark: "PRD", small: true },
  NRD: { from: "#dc2626", to: "#f97316", mark: "NRD", small: true },
  "Minor GFS": { from: "#0d9488", to: "#22c55e", mark: "mG" },
  "Minor Advanced GFS": { from: "#9333ea", to: "#6366f1", mark: "mA" },
};

export function StrategyBadge({ name, size = 40 }: { name: string; size?: number }) {
  const b = BADGES[name] ?? { from: "#64748b", to: "#94a3b8", mark: name.slice(0, 2).toUpperCase() };
  const id = `sb-${name.replace(/[^a-z0-9]/gi, "")}`;
  return (
    <svg className="strategy-badge" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={b.from} />
          <stop offset="1" stopColor={b.to} />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="11" fill={`url(#${id})`} />
      <path d="M5 35 L13 30 L20 32 L35 23" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <text x="20" y="25" textAnchor="middle" fontFamily="Inter, Segoe UI, Arial, sans-serif" fontWeight="600"
        fontSize={b.small ? 11.5 : 15} fill="#fff" letterSpacing="0.2">{b.mark}</text>
    </svg>
  );
}
