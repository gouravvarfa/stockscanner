import { useEffect, useState, type ReactNode } from "react";
import { searchFutures } from "../services/topBottomApi";
import { Money, Segmented, bad, inr, num, price } from "./calcFields";
import { optionWarnings, sizeOption, type FutSide, type OptSide, type OptionMode } from "./optionSize";

/**
 * F&O tab of the Quantity calculator (2026-12-10, owner: "option ke liye calculator, usme hedging wala ek special;
 * 1 crore hai, 1 percent risk lenge toh kitne lots"). Capital and risk % come from the shared Account section; the
 * lot size is looked up from the nearest future of the symbol (Angel One scrip master) and can be typed over.
 * Maths in optionSize.ts.
 */
const STORE = "scanner.optionCalc";

function load(): { symbol: string; lot: string; mode: OptionMode } {
  try {
    const j = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    const mode: OptionMode = j.mode === "spread" || j.mode === "futHedge" || j.mode === "condor" ? j.mode : "buy";
    return { symbol: typeof j.symbol === "string" ? j.symbol : "NIFTY", lot: typeof j.lot === "string" ? j.lot : "", mode };
  } catch {
    return { symbol: "NIFTY", lot: "", mode: "buy" };
  }
}

const fmtExpiry = (e: string) => {
  const d = new Date(e);
  return Number.isNaN(d.getTime()) ? e : d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
};

export function OptionCalc({ account, capital, riskPct }: { account: ReactNode; capital: number; riskPct: number }) {
  const [saved] = useState(load);
  const [symbol, setSymbol] = useState(saved.symbol);
  const [lot, setLot] = useState(saved.lot);
  const [lotInfo, setLotInfo] = useState<string | null>(null);
  const [mode, setMode] = useState<OptionMode>(saved.mode);
  const [side, setSide] = useState<OptSide>("CE");
  const [futSide, setFutSide] = useState<FutSide>("BUY");
  const [premium, setPremium] = useState("");
  const [stop, setStop] = useState("");
  const [target, setTarget] = useState("");
  const [sellStrike, setSellStrike] = useState("");
  const [sellPrem, setSellPrem] = useState("");
  const [hedgeStrike, setHedgeStrike] = useState("");
  const [hedgePrem, setHedgePrem] = useState("");
  const [futPrice, setFutPrice] = useState("");
  const [pSellStrike, setPSellStrike] = useState("");
  const [pSellPrem, setPSellPrem] = useState("");
  const [pHedgeStrike, setPHedgeStrike] = useState("");
  const [pHedgePrem, setPHedgePrem] = useState("");

  useEffect(() => localStorage.setItem(STORE, JSON.stringify({ symbol, lot, mode })), [symbol, lot, mode]);

  // the lot size of the symbol's nearest future (typed over by hand when the lookup has nothing)
  useEffect(() => {
    const q = symbol.trim().toUpperCase();
    if (q.length < 2) { setLotInfo(null); return; }
    let alive = true;
    const t = setTimeout(() => {
      searchFutures(q)
        .then((list) => {
          if (!alive) return;
          const mine = list.filter((c) => c.underlying.toUpperCase() === q && c.lot_size > 0)
            .sort((a, b) => new Date(a.expiry).getTime() - new Date(b.expiry).getTime());
          if (!mine.length) { setLotInfo("Lot size not found - type it in."); return; }
          setLot(String(mine[0].lot_size));
          setLotInfo(`${q} ${fmtExpiry(mine[0].expiry)} future · lot ${mine[0].lot_size}`);
        })
        .catch(() => { if (alive) setLotInfo("Could not look up the lot size - type it in."); });
    }, 450);
    return () => { alive = false; clearTimeout(t); };
  }, [symbol]);

  const L = num(lot);
  const input = {
    mode, capital, riskPct, lotSize: L,
    premium: num(premium), stop: Number.isFinite(num(stop)) ? num(stop) : null, target: Number.isFinite(num(target)) ? num(target) : null,
    side, sellStrike: num(sellStrike), sellPremium: num(sellPrem), hedgeStrike: num(hedgeStrike),
    hedgePremium: hedgePrem.trim() === "" ? NaN : num(hedgePrem), futSide, futPrice: num(futPrice),
    putSellStrike: num(pSellStrike), putSellPremium: num(pSellPrem), putHedgeStrike: num(pHedgeStrike),
    putHedgePremium: pHedgePrem.trim() === "" ? NaN : num(pHedgePrem),
  };
  const res = sizeOption(input);
  const warnings = res.ok ? optionWarnings(res, input) : [];
  const dash = "—";
  const hedgeType = mode === "futHedge" ? (futSide === "BUY" ? "PE" : "CE") : side;
  const name = symbol.trim().toUpperCase() || "the symbol";

  return (
    <div className="pc-main">
      <section className="pc-form" aria-label="Inputs">
        {account}

        <div className="pc-section-title">Contract</div>
        <div className="pc-row">
          <label className="pc-field">
            <span className="pc-label">Symbol</span>
            <span className="pc-input">
              <input autoComplete="off" placeholder="NIFTY, BANKNIFTY, RELIANCE" value={symbol}
                onChange={(e) => setSymbol(e.target.value.toUpperCase())} />
            </span>
          </label>
          <Money label="Lot size" prefix={null} value={lot} onChange={setLot} placeholder="e.g. 75" error={bad(lot, L) ? "Enter a valid lot size." : null} />
        </div>
        {lotInfo && <span className="pc-help pc-lotinfo">{lotInfo}</span>}

        <div className="pc-section-title">Strategy</div>
        <Segmented label="Strategy" value={mode} onChange={setMode} options={[
          { value: "buy", label: "Option buy" },
          { value: "spread", label: "Hedged sell" },
          { value: "futHedge", label: "Future + hedge" },
          { value: "condor", label: "Non-directional" },
        ]} />

        {mode === "buy" && (
          <>
            <Segmented label="Option type" value={side} onChange={setSide} options={[{ value: "CE", label: "Call (CE)" }, { value: "PE", label: "Put (PE)" }]} />
            <div className="pc-row">
              <Money label="Premium" value={premium} onChange={setPremium} placeholder="Buy at" error={bad(premium, num(premium)) ? "Enter a valid premium." : null} />
              <Money label="Stop-loss" optional value={stop} onChange={setStop} placeholder="Premium exit"
                error={num(stop) > 0 && num(premium) > 0 && num(stop) >= num(premium) ? "Must be below the premium." : null}
                help={stop.trim() === "" ? "Blank = whole premium at risk" : undefined} />
            </div>
            <Money label="Target" optional value={target} onChange={setTarget} placeholder="Premium target" />
          </>
        )}

        {mode === "spread" && (
          <>
            <Segmented label="Option type" value={side} onChange={setSide} options={[
              { value: "CE", label: "Call spread (CE)" }, { value: "PE", label: "Put spread (PE)" }]} />
            <div className="pc-row">
              <Money label={`Sell ${side} strike`} value={sellStrike} onChange={setSellStrike} placeholder="e.g. 24000" />
              <Money label="Sell premium" value={sellPrem} onChange={setSellPrem} placeholder="Credit" />
            </div>
            <div className="pc-row">
              <Money label={`Hedge: buy ${side} strike`} value={hedgeStrike} onChange={setHedgeStrike}
                placeholder={side === "CE" ? "Higher strike" : "Lower strike"} />
              <Money label="Hedge premium" value={hedgePrem} onChange={setHedgePrem} placeholder="Paid" />
            </div>
          </>
        )}

        {mode === "condor" && (
          <>
            <span className="pc-help pc-lotinfo">Iron Condor: sell a CE above and a PE below, buy further CE and PE as hedges. Same sold strike on both = Iron Fly.</span>
            <div className="pc-leg">Call side (above the market)</div>
            <div className="pc-row">
              <Money label="Sell CE strike" value={sellStrike} onChange={setSellStrike} placeholder="e.g. 26200" />
              <Money label="Sell CE premium" value={sellPrem} onChange={setSellPrem} placeholder="Credit" />
            </div>
            <div className="pc-row">
              <Money label="Hedge: buy CE strike" value={hedgeStrike} onChange={setHedgeStrike} placeholder="Higher strike" />
              <Money label="Hedge CE premium" value={hedgePrem} onChange={setHedgePrem} placeholder="Paid" />
            </div>
            <div className="pc-leg">Put side (below the market)</div>
            <div className="pc-row">
              <Money label="Sell PE strike" value={pSellStrike} onChange={setPSellStrike} placeholder="e.g. 25800" />
              <Money label="Sell PE premium" value={pSellPrem} onChange={setPSellPrem} placeholder="Credit" />
            </div>
            <div className="pc-row">
              <Money label="Hedge: buy PE strike" value={pHedgeStrike} onChange={setPHedgeStrike} placeholder="Lower strike" />
              <Money label="Hedge PE premium" value={pHedgePrem} onChange={setPHedgePrem} placeholder="Paid" />
            </div>
          </>
        )}

        {mode === "futHedge" && (
          <>
            <Segmented label="Future side" value={futSide} onChange={setFutSide} options={[
              { value: "BUY", label: "Buy future + buy PE" }, { value: "SELL", label: "Sell future + buy CE" }]} />
            <Money label={`Future ${futSide === "BUY" ? "buy" : "sell"} price`} value={futPrice} onChange={setFutPrice} placeholder="e.g. 24050" />
            <div className="pc-row">
              <Money label={`Hedge: buy ${hedgeType} strike`} value={hedgeStrike} onChange={setHedgeStrike}
                placeholder={futSide === "BUY" ? "At / below future" : "At / above future"} />
              <Money label="Hedge premium" value={hedgePrem} onChange={setHedgePrem} placeholder="Paid" />
            </div>
          </>
        )}
      </section>

      <section className="pc-out" aria-label="Result" aria-live="polite">
        <div className={`pc-result${res.ok ? "" : " pc-empty"}`}>
          <span className="pc-result-label">Lots to trade</span>
          <b>{res.ok ? res.lots.toLocaleString("en-IN") : dash}<small> {res.ok && res.lots === 1 ? "lot" : "lots"}</small></b>
          <span className="pc-result-sub">
            {res.ok ? <>Quantity {res.qty.toLocaleString("en-IN")} · lot size {Math.round(L)}</> : res.reason}
          </span>
        </div>
        <dl className="pc-stats">
          <div><dt>Risk budget</dt><dd>{capital > 0 && riskPct > 0 ? inr((capital * riskPct) / 100) : dash}</dd></div>
          <div><dt>Max loss per lot</dt><dd>{res.ok ? inr(res.lossPerLot) : dash}</dd></div>
          <div><dt>Max loss (all lots)</dt><dd className={res.ok ? "pc-neg" : ""}>{res.ok ? inr(res.maxLoss) : dash}</dd></div>
          <div>
            <dt>{res.ok && res.maxProfit == null ? "Max profit" : "Max profit"}</dt>
            <dd className={res.ok ? "pc-pos" : ""}>{res.ok ? (res.maxProfit != null ? inr(res.maxProfit) : "Open") : dash}</dd>
          </div>
          <div><dt>{res.ok && res.capitalIsMargin ? "Margin (approx.)" : "Premium paid"}</dt>
            <dd>{res.ok ? <>{inr(res.capitalNeeded)} <small>{res.capitalPct.toFixed(0)}%</small></> : dash}</dd></div>
          <div><dt>Breakeven</dt><dd>{res.ok && res.breakeven != null
            ? (res.breakevenLow != null ? <>{price(res.breakevenLow)} – {price(res.breakeven)}</> : price(res.breakeven)) : dash}</dd></div>
        </dl>

        {res.ok && mode !== "buy" && (
          <div className="pc-hedge">
            <span className="pc-section-title">Why the hedge</span>
            <p>
              {mode === "condor"
                ? <>A naked strangle (both sides sold, no hedge) has <b>no limit</b> on the loss on either side. With the {price(num(hedgeStrike))} CE and {price(num(pHedgeStrike))} PE bought as hedges, one lot can lose at most <b>{inr(res.lossPerLot)}</b> - only one side can lose at a time. Full profit while {name} stays between {price(num(pSellStrike))} and {price(num(sellStrike))}.</>
                : mode === "spread"
                ? <>A naked {side} sell has <b>no limit</b> on the loss. With the {price(num(hedgeStrike))} {side} bought as the hedge, one lot can lose at most <b>{inr(res.lossPerLot)}</b>.</>
                : <>A naked future can keep losing. With the {price(num(hedgeStrike))} {hedgeType} bought as the hedge, one lot can lose at most <b>{inr(res.lossPerLot)}</b>, however far the market moves.</>}
            </p>
          </div>
        )}

        {res.ok && res.lots > 0 && (
          <div className="pc-plan">
            <div className="pc-section-title">Trade plan</div>
            <ol>
              {mode === "buy" && <>
                <li>Buy <b>{res.lots} {res.lots === 1 ? "lot" : "lots"}</b> ({res.qty.toLocaleString("en-IN")} qty) of the {name} {side} near <b>{price(num(premium))}</b>.</li>
                {input.stop != null
                  ? <li>Place a stop-loss at <b>{price(input.stop)}</b> on the premium. Max loss about {inr(res.maxLoss)}.</li>
                  : <li>No stop-loss: the most you can lose is the premium paid, {inr(res.maxLoss)}.</li>}
                {res.maxProfit != null && <li>Exit at the target <b>{price(num(target))}</b> for about {inr(res.maxProfit)}.</li>}
              </>}
              {mode === "spread" && <>
                <li>Buy the hedge first: <b>{res.lots} {res.lots === 1 ? "lot" : "lots"}</b> of {name} <b>{price(num(hedgeStrike))} {side}</b>.</li>
                <li>Then sell <b>{res.lots} {res.lots === 1 ? "lot" : "lots"}</b> of {name} <b>{price(num(sellStrike))} {side}</b>. Net credit {price(res.netCredit ?? 0)} per unit.</li>
                <li>Max profit {inr(res.maxProfit ?? 0)} if {name} stays {side === "CE" ? "below" : "above"} {price(num(sellStrike))}; breakeven {price(res.breakeven ?? 0)}.</li>
                <li>Exit both legs together. Never keep the sold leg without its hedge.</li>
              </>}
              {mode === "condor" && <>
                <li>Buy both hedges first: <b>{res.lots} {res.lots === 1 ? "lot" : "lots"}</b> each of {name} <b>{price(num(hedgeStrike))} CE</b> and <b>{price(num(pHedgeStrike))} PE</b>.</li>
                <li>Then sell <b>{res.lots} {res.lots === 1 ? "lot" : "lots"}</b> each of <b>{price(num(sellStrike))} CE</b> and <b>{price(num(pSellStrike))} PE</b>. Net credit {price(res.netCredit ?? 0)} per unit.</li>
                <li>Max profit {inr(res.maxProfit ?? 0)} if {name} stays between {price(num(pSellStrike))} and {price(num(sellStrike))}; breakevens {price(res.breakevenLow ?? 0)} and {price(res.breakeven ?? 0)}.</li>
                <li>If one side is tested, close that side's sold leg and its hedge together. Never keep a sold leg without its hedge.</li>
              </>}
              {mode === "futHedge" && <>
                <li>Buy the hedge first: <b>{res.lots} {res.lots === 1 ? "lot" : "lots"}</b> of {name} <b>{price(num(hedgeStrike))} {hedgeType}</b>.</li>
                <li>Then {futSide === "BUY" ? "buy" : "sell"} <b>{res.lots} {res.lots === 1 ? "lot" : "lots"}</b> of the {name} future near <b>{price(num(futPrice))}</b>.</li>
                <li>Worst case about {inr(res.maxLoss)}, whatever happens. Breakeven {price(res.breakeven ?? 0)}.</li>
                <li>Close the future and the hedge together.</li>
              </>}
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
  );
}
