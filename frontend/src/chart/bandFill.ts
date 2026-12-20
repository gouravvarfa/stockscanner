import type {
  IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, LineData, PrimitivePaneViewZOrder, SeriesAttachedParameter, Time,
} from "lightweight-charts";

/**
 * 2026-12-20 (owner: "bolinger band ke background me ... rsi jaise"): a soft fill between the Bollinger upper and lower
 * lines, drawn BEHIND the candles so they stay fully readable. Attached to the upper line; reads both lines' own data,
 * so live updates and zoom need nothing extra.
 */
export class BandFill implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private request: (() => void) | null = null;
  private readonly view: IPrimitivePaneView;

  private readonly upper: ISeriesApi<"Line">;
  private readonly lower: ISeriesApi<"Line">;
  private readonly color: string;

  constructor(upper: ISeriesApi<"Line">, lower: ISeriesApi<"Line">, color: string) {
    this.upper = upper;
    this.lower = lower;
    this.color = color;
    const renderer: IPrimitivePaneRenderer = {
      draw: () => undefined,
      drawBackground: (target) => target.useMediaCoordinateSpace(({ context }) => this.paint(context)),
    };
    this.view = { zOrder: (): PrimitivePaneViewZOrder => "bottom", renderer: () => renderer };
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this.chart = param.chart;
    this.request = param.requestUpdate;
  }

  detached(): void {
    this.chart = null;
    this.request = null;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view];
  }

  updateAllViews(): void {
    /* coordinates are read at draw time */
  }

  refresh(): void {
    this.request?.();
  }

  private paint(ctx: CanvasRenderingContext2D): void {
    const chart = this.chart;
    if (!chart) return;
    const up = this.upper.data() as readonly LineData<Time>[];
    const lo = this.lower.data() as readonly LineData<Time>[];
    const n = Math.min(up.length, lo.length);
    if (n < 2) return;
    const ts = chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    const xs: number[] = [];
    const top: number[] = [];
    const bottom: number[] = [];
    for (let i = 0; i < n; i += 1) {
      if (up[i].value === undefined || lo[i].value === undefined) continue;
      const x = ts.timeToCoordinate(up[i].time);
      const y1 = this.upper.priceToCoordinate(up[i].value);
      const y2 = this.lower.priceToCoordinate(lo[i].value);
      if (x === null || y1 === null || y2 === null) continue;
      if (range && (x < -50 || x > ts.width() + 50)) continue; // off screen
      xs.push(x); top.push(y1); bottom.push(y2);
    }
    if (xs.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(xs[0], top[0]);
    for (let i = 1; i < xs.length; i += 1) ctx.lineTo(xs[i], top[i]);
    for (let i = xs.length - 1; i >= 0; i -= 1) ctx.lineTo(xs[i], bottom[i]);
    ctx.closePath();
    ctx.fillStyle = this.color;
    ctx.fill();
  }
}
