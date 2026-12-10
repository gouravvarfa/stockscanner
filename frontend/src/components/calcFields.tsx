/** Shared inputs of the Quantity calculator (stocks tab and F&O tab). */
export const inr = (v: number, d = 0) => `₹${v.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
export const price = (v: number) => inr(v, v < 100 ? 2 : v % 1 ? 2 : 0);
export const num = (s: string) => (s.trim() === "" ? NaN : Number(s.replace(/[,₹\s]/g, "")));
export const bad = (v: string, n: number) => v.trim() !== "" && !(n > 0);

export function Money({ label, value, onChange, placeholder, error, optional, autoFocus, prefix = "₹", help }: {
  label: string; value: string; onChange: (v: string) => void; placeholder: string; error?: string | null;
  optional?: boolean; autoFocus?: boolean; prefix?: string | null; help?: React.ReactNode;
}) {
  return (
    <label className={`pc-field${error ? " pc-bad" : ""}`}>
      <span className="pc-label">{label}{optional && <em> · optional</em>}</span>
      <span className="pc-input">
        {prefix && <i aria-hidden>{prefix}</i>}
        <input inputMode="decimal" autoComplete="off" placeholder={placeholder} value={value} autoFocus={autoFocus}
          onChange={(e) => onChange(e.target.value)} />
      </span>
      {error ? <span className="pc-err">{error}</span> : help ? <span className="pc-help">{help}</span> : null}
    </label>
  );
}

/** A small segmented control (strategy, CE/PE, Buy/Sell). */
export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: React.ReactNode }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="pc-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className={value === o.value ? "active" : ""} aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}
