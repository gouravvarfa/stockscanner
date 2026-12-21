import { FNO_SYMBOLS } from "../data_fno";

export type Market = "all" | "fno" | "equity";

/** F&O stocks apart from cash-only ones (owner, 2026-12-21: "cup or value buy me futures ke alag se stocks dikhe jaisa
 * hamne one red me kiya hai") - the same All / F&O / Equity tabs as One Red. */
export const isFno = (symbol: string) => FNO_SYMBOLS.has(symbol.toUpperCase());
export const inMarket = (symbol: string, m: Market) => m === "all" || (m === "fno") === isFno(symbol);

export function MarketTabs({ value, onChange, symbols }: { value: Market; onChange: (m: Market) => void; symbols: string[] }) {
  const fno = symbols.filter(isFno).length;
  const n = { all: symbols.length, fno, equity: symbols.length - fno };
  return (
    <div className="aw-seg or-market" role="tablist" aria-label="F&O or equity">
      {(["all", "fno", "equity"] as const).map((k) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} className={value === k ? "active" : ""} onClick={() => onChange(k)}>
          {k === "all" ? "All" : k === "fno" ? "F&O" : "Equity"} <span className="or-market-n">{n[k]}</span>
        </button>
      ))}
    </div>
  );
}
