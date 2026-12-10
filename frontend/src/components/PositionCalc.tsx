import { useEffect, useState } from "react";
import { useChart } from "../chart/ChartContext";
import { Money, Segmented, bad, inr, num, price } from "./calcFields";
import { OptionCalc } from "./OptionCalc";
import { sizePosition, sizeWarnings } from "./positionSize";

/**
 * Quantity calculator (2026-12-06): the "Qty calc" button in the header (every page) opens it - capital and risk %
 * (remembered on this device), entry, stop-loss and an optional target -> how many shares, and the steps to take.
 * Pure maths in positionSize.ts.
 *
 * 2026-12-08 (owner: "calculator ek dam professional dikhna chahiye"): a centred dialog over a blurred page (nothing
 * half-cut behind it), inputs on the left and the result on the right; the result card is always there (dashes until
 * the inputs are complete) and a wrong input is flagged under its own field.
 *
 * 2026-12-10 (owner: options calculator with a special hedging option): two tabs - Stocks (shares) and F&O (lots for
 * an option buy, a hedged sell or a future + hedge; OptionCalc.tsx). Capital and risk % are shared by both.
 */
const STORE = "scanner.positionCalc";
/** Window event the header button sends to open the panel. */
export const OPEN_QTY_CALC = "scanner:open-qty-calc";
const RISKS = [0.5, 1, 1.5, 2];
/** Capital shown with Indian grouping (1,00,000) while typing. */
const grouped = (s: string) => {
  const digits = s.replace(/[^\d]/g, "");
  return digits === "" ? "" : Number(digits).toLocaleString("en-IN");
};

type Tab = "stock" | "fno";
function load(): { capital: string; risk: string; tab: Tab } {
  try {
    const j = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    return { capital: typeof j.capital === "string" ? j.capital : "", risk: typeof j.risk === "string" ? j.risk : "1",
      tab: j.tab === "fno" ? "fno" : "stock" };
  } catch {
    return { capital: "", risk: "1", tab: "stock" };
  }
}

export function PositionCalc() {
  const [open, setOpen] = useState(false);
  const [saved] = useState(load);
  const [capital, setCapital] = useState(saved.capital.replace(/[^\d.]/g, "").split(".")[0]);
  const [risk, setRisk] = useState(saved.risk);
  const [tab, setTab] = useState<Tab>(saved.tab);
  const [entry, setEntry] = useState("");
  const [stop, setStop] = useState("");
  const [target, setTarget] = useState("");
  const { state: chart } = useChart();
  const symbol = chart.isOpen ? chart.symbol : null;
  

  useEffect(() => {
    localStorage.setItem(STORE, JSON.stringify({ capital, risk, tab }));
  }, [capital, risk, tab]);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_QTY_CALC, show);
    return () => window.removeEventListener(OPEN_QTY_CALC, show);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    const body = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = body; };
  }, [open]);

  if (!open) return null;

  const cap = num(capital);
  const riskPct = num(risk);
  const e = num(entry);
  const s = num(stop);
  const t = num(target);
  const res = sizePosition({ capital: cap, riskPct, entry: e, stop: Number.isFinite(s) ? s : null, target: Number.isFinite(t) ? t : null });
  const warnings = res.ok ? sizeWarnings(res, riskPct) : [];
  const name = symbol ?? "the stock";
  const budget = cap > 0 && riskPct > 0 ? (cap * riskPct) / 100 : null;
  // errors under the field itself (only once the field has something in it)
  const capErr = bad(capital, cap) ? "Enter a valid amount." : null;
  const riskErr = bad(risk, riskPct) ? "Enter a valid %." : null;
  const entryErr = bad(entry, e) ? "Enter a valid price." : null;
  const stopErr = bad(stop, s) ? "Enter a valid price." : e > 0 && s > 0 && s >= e ? "Must be below the entry price." : null;
  const targetErr = bad(target, t) ? "Enter a valid price." : e > 0 && t > 0 && t <= e ? "Must be above the entry price." : null;
  const missing = !(cap > 0) ? "capital" : !(riskPct > 0) ? "risk %" : !(e > 0) ? "entry price" : null;
  const reset = () => { setEntry(""); setStop(""); setTarget(""); };
  const dash = "—";
  const account = (
    <>
            <div className="pc-section-title">Account</div>
            <Money label="Capital" value={grouped(capital)} onChange={(v) => setCapital(v.replace(/[^\d]/g, ""))} placeholder="5,00,000" error={capErr} />
            <div className={`pc-field${riskErr ? " pc-bad" : ""}`}>
              <span className="pc-label">Risk per trade</span>
              <div className="pc-risk" role="group" aria-label="Risk per trade">
                {RISKS.map((r) => (
                  <button key={r} type="button" className={riskPct === r ? "active" : ""} aria-pressed={riskPct === r} onClick={() => setRisk(String(r))}>{r}%</button>
                ))}
                <span className={`pc-input pc-custom${RISKS.includes(riskPct) ? "" : " active"}`}>
                  <input inputMode="decimal" aria-label="Custom risk %" placeholder="Other" value={RISKS.includes(riskPct) ? "" : risk}
                    onChange={(ev) => setRisk(ev.target.value)} />
                  <i aria-hidden>%</i>
                </span>
              </div>
              {riskErr ? <span className="pc-err">{riskErr}</span>
                : <span className="pc-help">{budget != null ? <>You risk <b>{inr(budget)}</b> on this trade</> : "Most traders keep it at 1-2%"}</span>}
            </div>
    </>
  );

  return (
    <div className="pc-overlay" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) setOpen(false); }}>
      <div className="pc-dialog" role="dialog" aria-modal="true" aria-labelledby="pc-title">
        <header className="pc-head">
          <span className="pc-icon" aria-hidden>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="4" y="2.5" width="16" height="19" rx="2.5" /><path d="M8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01" />
            </svg>
          </span>
          <div className="pc-titles">
            <h2 id="pc-title">Quantity calculator</h2>
            <p>{tab === "fno" ? "Lots for an option or a hedged F&O trade, from your capital and risk" : symbol ? `Position size for ${symbol}` : "Position size from your capital and risk per trade"}</p>
          </div>
          <button type="button" className="pc-close" onClick={() => setOpen(false)} aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </header>

        <div className="pc-tabs">
          <Segmented label="Calculator" value={tab} onChange={setTab} options={[
            { value: "stock", label: "Stocks (shares)" },
            { value: "fno", label: <>F&amp;O · Options <span className="pc-tag">Hedge</span></> },
          ]} />
        </div>

        {tab === "fno" ? <OptionCalc account={account} capital={cap} riskPct={riskPct} /> : (
        <div className="pc-main">
          <section className="pc-form" aria-label="Inputs">
            {account}

            <div className="pc-section-title">Trade</div>
            <div className="pc-row">
              <Money label="Entry price" value={entry} onChange={setEntry} placeholder="Buy at" error={entryErr} autoFocus />
              <Money label="Stop-loss" optional value={stop} onChange={setStop} placeholder="Exit below" error={stopErr}
                help={stop.trim() === "" ? "Blank = whole amount at risk" : undefined} />
            </div>
            <Money label="Target" optional value={target} onChange={setTarget} placeholder="Sell at" error={targetErr} />
          </section>

          <section className="pc-out" aria-label="Result" aria-live="polite">
            <div className={`pc-result${res.ok ? "" : " pc-empty"}`}>
              <span className="pc-result-label">Quantity to buy</span>
              <b>{res.ok ? res.qty.toLocaleString("en-IN") : dash}<small> shares</small></b>
              <span className="pc-result-sub">
                {res.ok ? <>Investment {inr(res.cost)} · {res.costPct.toFixed(0)}% of capital</>
                  : missing ? `Enter the ${missing} to size the trade` : "Check the highlighted field"}
              </span>
            </div>
            <dl className="pc-stats">
              <div><dt>Risk budget</dt><dd>{budget != null ? inr(budget) : dash}</dd></div>
              <div><dt>Risk per share</dt><dd>{res.ok ? <>{price(res.perShare)} <small>{res.stopPct.toFixed(1)}%</small></> : dash}</dd></div>
              <div><dt>{res.ok && res.noStop ? "Max loss (no stop)" : "Loss if stop hits"}</dt><dd className={res.ok ? "pc-neg" : ""}>{res.ok ? inr(res.loss) : dash}</dd></div>
              <div>
                <dt>{res.ok && res.profit == null && !res.noStop ? "Profit at 2R" : "Profit at target"}</dt>
                <dd className={res.ok ? "pc-pos" : ""}>{res.ok && (res.profit != null || !res.noStop) ? <>{inr(res.profit ?? res.qty * 2 * res.perShare)}{res.rr != null && !res.noStop && <small> 1 : {res.rr.toFixed(1)}</small>}</> : dash}</dd>
              </div>
            </dl>

            {res.ok && (
              <div className="pc-plan">
                <div className="pc-section-title">Trade plan</div>
                <ol>
                  <li>Buy <b>{res.qty.toLocaleString("en-IN")}</b> shares of {name} near <b>{price(e)}</b>.</li>
                  {res.noStop ? (
                    <>
                      <li>No stop-loss: this quantity keeps the loss within {inr(res.riskBudget)} even if the price went to zero.</li>
                      {res.profit != null && <li>Exit at the target <b>{price(t)}</b> for about {inr(res.profit)}.</li>}
                      <li>Adding a stop-loss later (a recent swing low) lets you buy more for the same risk.</li>
                    </>
                  ) : (
                    <>
                      <li>Place a stop-loss order at <b>{price(s)}</b> right after buying. Max loss about {inr(res.loss)}.</li>
                      <li>At <b>{price(res.oneR)}</b> (1R) move the stop-loss to entry. The trade can no longer lose.</li>
                      {res.profit != null ? (
                        <li>Exit at the target <b>{price(t)}</b> for about {inr(res.profit)}, or trail the stop under each new swing low.</li>
                      ) : (
                        <li>Book profit near <b>{price(res.twoR)}</b> (2R), or trail the stop under each new swing low.</li>
                      )}
                      <li>Never move the stop-loss down.</li>
                    </>
                  )}
                </ol>
              </div>
            )}

            {warnings.length > 0 && (
              <ul className="pc-warn">
                {warnings.map((w) => <li key={w}>{w}</li>)}
              </ul>
            )}
          </section>
        </div>

        )}

        <footer className="pc-foot">
          <span>Capital and risk % are saved on this device. A sizing aid, not advice.</span>
          {tab === "stock" && <button type="button" className="pc-reset" onClick={reset} disabled={!entry && !stop && !target}>Clear trade</button>}
        </footer>
      </div>
    </div>
  );
}
