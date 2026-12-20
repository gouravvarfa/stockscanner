import { TIMEFRAMES, type Timeframe } from "./chartTypes";

/** Compact segmented control; scrolls horizontally on narrow screens. */
export function TimeframeSelector({ value, onChange, options = TIMEFRAMES }: { value: Timeframe; onChange: (timeframe: Timeframe) => void; options?: Timeframe[] }) {
  return (
    <div className="timeframe-row" role="tablist" aria-label="Chart timeframe">
      {options.map((timeframe) => (
        <button
          key={timeframe}
          type="button"
          role="tab"
          aria-selected={value === timeframe}
          className={value === timeframe ? "timeframe-pill active" : "timeframe-pill"}
          onClick={() => onChange(timeframe)}
        >
          {timeframe}
        </button>
      ))}
    </div>
  );
}
