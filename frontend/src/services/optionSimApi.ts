const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";

export type ChainRow = { strike: number; CE?: string; PE?: string };
export type Chain = { name: string; expiry: string; expiries: string[]; lot: number; index: boolean; strikes: ChainRow[] };
/** SAHI's leg (rupees): [ltp, prev close, volume, OI, previous OI, IV (fraction), delta, gamma, theta, vega] */
export type SahiLeg = [number | null, number | null, number | null, number | null, number | null, number | null, number | null, number | null, number | null, number | null];
export type SahiSnap = { spot: number | null; rows: Record<string, [SahiLeg | null, SahiLeg | null]> };
export type Underlyings = { indices: string[]; stocks: string[] };

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`);
  if (!res.ok) throw new Error((await res.text().catch(() => "")) || `HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

export const optionSimApi = {
  underlyings: () => get<Underlyings>("/api/options/underlyings"),
  chain: (name: string, expiry?: string) =>
    get<Chain>(`/api/options/chain?name=${encodeURIComponent(name)}${expiry ? `&expiry=${encodeURIComponent(expiry)}` : ""}`),
  streamUrl: (name: string, expiry: string, center: number | null, extra: string[]) =>
    `${API_BASE}/api/options/stream?name=${encodeURIComponent(name)}&expiry=${encodeURIComponent(expiry)}&width=70`
    + (center != null ? `&center=${center}` : "") + (extra.length ? `&extra=${encodeURIComponent(extra.join(","))}` : ""),
};
