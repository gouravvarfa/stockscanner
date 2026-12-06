import { useEffect, useState } from "react";
import { useChart } from "../chart/ChartContext";
import { sizePosition, sizeWarnings } from "./positionSize";

/**
 * Quantity calculator (2026-12-06): the "Qty calc" button in the header (every page) opens a side
 * panel - capital and risk % (remembered on this device), entry, stop-loss and an optional target -> how many shares,
 * and the steps to take. Pure maths in positionSize.ts.
 */
const STORE = "scanner.positionCalc";
/** Window event the header button sends to open the panel. */
export const OPEN_QTY_CALC = "scanner:open-qty-calc";
const RISKS = [0.5, 1, 1.5, 2];
const inr = (v: number, d = 0) => `₹${v.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const price = (v: number) => inr(v, v < 100 ? 2 : v % 1 ? 2 : 0);
const num = (s: string) => (s.trim() === "" ? NaN : Number(s.replace(/[,₹\s]/g, "")));

function load(): { capital: string; risk: string } {
  try {
    const j = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    return { capital: typeof j.capital === "string" ? j.capital : "", risk: typeof j.risk === "string" ? j.risk : "1" };
  } catch {
    return { capital: "", risk: "1" };
  }
}

export function PositionCalc() {
  const [open, setOpen] = useState(false);
  const [saved] = useState(load);
  const [capital, setCapital] = useState(saved.capital);
  const [risk, setRisk] = useState(saved.risk);
  const [entry, setEntry] = useState("");
  const [stop, setStop] = useState("");
  const [target, setTarget] = useState("");
  const { state: chart } = useChart();
  const symbol = chart.isOpen ? chart.symbol : null;

  useEffect(() => {
    localStorage.setItem(STORE, JSON.stringify({ capital, risk }));
  }, [capital, risk]);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_QTY_CALC, show);
    return () => window.removeEventListener(OPEN_QTY_CALC, show);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const riskPct = num(risk);
  const t = num(target);
  const res = sizePosition({ capital: num(capital), riskPct, entry: num(entry), stop: num(stop), target: Number.isFinite(t) ? t : null });
  const warnings = res.ok ? sizeWarnings(res, riskPct) : [];
  const name = symbol ?? "the stock";

  return (
    <>
      {open && <div className="pc-backdrop" onClick={() => setOpen(false)} />}
      <aside className={`pc-panel${open ? " pc-open" : ""}`} aria-hidden={!open} aria-label="Quantity calculator">
        <div className="pc-head">
          <div>
            <h2>Quantity calculator</h2>
            <span className="muted small">{symbol ? `For ${symbol}` : "How many shares to buy for your risk"}</span>
          </div>
          <button type="button" className="pc-close" onClick={() => setOpen(false)} aria-label="Close">×</button>
        </div>

        <div className="pc-body">
          <div className="pc-grid">
            <label className="pc-field pc-wide">
              <span>Capital (₹)</span>
              <input inputMode="decimal" placeholder="e.g. 500000" value={capital} onChange={(e) => setCapital(e.target.value)} />
            </label>
            <div className="pc-field pc-wide">
              <span>Risk per trade (%)</span>
              <div className="pc-risk">
                {RISKS.map((r) => (
                  <button key={r} type="button" className={num(risk) === r ? "active" : ""} onClick={() => setRisk(String(r))}>{r}%</button>
                ))}
                <input inputMode="decimal" aria-label="Risk %" value={risk} onChange={(e) => setRisk(e.target.value)} />
              </div>
            </div>
            <label className="pc-field">
              <span>Entry price</span>
              <input inputMode="decimal" placeholder="Buy at" value={entry} onChange={(e) => setEntry(e.target.value)} />
            </label>
            <label className="pc-field">
              <span>Stop-loss</span>
              <input inputMode="decimal" placeholder="Exit below" value={stop} onChange={(e) => setStop(e.target.value)} />
            </label>
            <label className="pc-field pc-wide">
              <span>Target <em>(optional)</em></span>
              <input inputMode="decimal" placeholder="Sell at" value={target} onChange={(e) => setTarget(e.target.value)} />
            </label>
          </div>

          {!res.ok ? (
            <p className="pc-hint">{res.reason}</p>
          ) : (
            <>
              <div className="pc-result">
                <span className="pc-result-label">Buy</span>
                <b>{res.qty.toLocaleString("en-IN")} shares</b>
                <span className="muted small">{inr(res.cost)} · {res.costPct.toFixed(0)}% of capital</span>
              </div>
              <dl className="pc-stats">
                <div><dt>Risk budget</dt><dd>{inr(res.riskBudget)}</dd></div>
                <div><dt>Risk per share</dt><dd>{price(res.perShare)} <small>({res.stopPct.toFixed(1)}%)</small></dd></div>
                <div><dt>Loss if stop hits</dt><dd className="wk-down">{inr(res.loss)}</dd></div>
                <div>
                  <dt>{res.profit != null ? "Profit at target" : "Profit at 2x risk"}</dt>
                  <dd className="wk-up">{inr(res.profit ?? res.qty * 2 * res.perShare)}{res.rr != null && <small> (1 : {res.rr.toFixed(1)})</small>}</dd>
                </div>
              </dl>

              <div className="act-box pc-steps">
                <div className="act-head"><span className="act-name">What to do</span></div>
                <ol>
                  <li>Buy <b>{res.qty.toLocaleString("en-IN")}</b> shares of {name} near <b>{price(num(entry))}</b>.</li>
                  <li>Right after buying, place a stop-loss (SL) order at <b>{price(num(stop))}</b>. If it hits, you lose about {inr(res.loss)}.</li>
                  <li>When the price reaches <b>{price(res.oneR)}</b> (gain = risk), move the stop-loss up to your entry: then the trade cannot lose.</li>
                  {res.profit != null ? (
                    <li>Sell at the target <b>{price(num(target))}</b> for about {inr(res.profit)}, or trail the stop-loss under each new swing low.</li>
                  ) : (
                    <li>Book profit near <b>{price(res.twoR)}</b> (2x the risk, about {inr(res.qty * 2 * res.perShare)}), or trail the stop-loss under each new swing low.</li>
                  )}
                  <li>Never move the stop-loss down.</li>
                </ol>
              </div>

              {warnings.length > 0 && (
                <ul className="pc-warn">
                  {warnings.map((w) => <li key={w}>{w}</li>)}
                </ul>
              )}
            </>
          )}
          <p className="muted small pc-note">Capital and risk % are remembered on this device. A sizing aid, not advice.</p>
        </div>
      </aside>
    </>
  );
}
