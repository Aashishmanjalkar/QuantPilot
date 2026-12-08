"use client";

import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  LineType,
  createChart,
  createSeriesMarkers,
  type CandlestickData,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Time,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";
import type { BacktestResult, Strategy } from "@quantpilot/shared";
import {
  rsiPoints,
  type BreakoutSeries,
  toCandles,
  tradeMarks,
  type Candle,
  type Interval,
  type PriceBar,
  type RsiSeries,
} from "@/lib/candles";

type Condition = Strategy["entry"];

const RSI_PANE = 1;
const PANE_SEPARATOR_PX = 1;

const INTERVALS: { value: Interval; label: string; title: string }[] = [
  { value: "D", label: "1D", title: "Daily candles" },
  { value: "W", label: "1W", title: "Weekly candles" },
  { value: "M", label: "1M", title: "Monthly candles" },
];

type Palette = {
  text: string;
  muted: string;
  grid: string;
  border: string;
  up: string;
  down: string;
  upVolume: string;
  downVolume: string;
  buy: string;
  sell: string;
  rsi: [string, string];
};

/** Chart colors come from the theme's CSS variables, so both themes stay in sync. */
function readPalette(): Palette {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    text: v("--secondary"),
    muted: v("--muted"),
    grid: v("--grid"),
    border: v("--border-strong"),
    up: v("--candle-up"),
    down: v("--candle-down"),
    upVolume: v("--candle-up-volume"),
    downVolume: v("--candle-down-volume"),
    buy: v("--positive"),
    sell: v("--negative"),
    rsi: [v("--rsi-line"), v("--rsi-line-2")],
  };
}

const price = (v: number) =>
  v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function CandleChart({
  ticker,
  bars,
  trades,
  rsi,
  breakouts,
  entry,
  exit,
}: {
  ticker: string;
  bars: PriceBar[];
  trades: BacktestResult["trades"];
  /** RSI series from the result, aligned with `bars`; empty hides the RSI pane. */
  rsi: RsiSeries[];
  /** Breakout channel levels from the result, aligned with `bars`; drawn on the price pane. */
  breakouts: BreakoutSeries[];
  entry: Condition;
  exit: Condition;
}) {
  // Long backtests read better weekly, as TradingView defaults wide ranges to.
  const [interval, setChartInterval] = useState<Interval>(bars.length > 500 ? "W" : "D");
  const candles = useMemo(() => toCandles(bars, interval), [bars, interval]);
  const marks = useMemo(() => tradeMarks(trades, candles, interval), [trades, candles, interval]);
  const rsiLines = useMemo(
    () =>
      rsi.map((s) => {
        const points = rsiPoints(bars, s.values, interval);
        return { period: s.period, points, byTime: new Map(points.map((x) => [x.time, x.value])) };
      }),
    [rsi, bars, interval],
  );

  const channelLines = useMemo(
    () =>
      breakouts.map((s) => ({
        lookback: s.lookback,
        direction: s.direction,
        points: rsiPoints(bars, s.values, interval),
      })),
    [breakouts, bars, interval],
  );

  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candleSeries = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeries = useRef<ISeriesApi<"Histogram"> | null>(null);
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const shownCandles = useRef<Candle[]>([]);
  const placeRsiLabelRef = useRef<() => void>(() => {});
  const [hovered, setHovered] = useState<Candle | null>(null);
  const [themeTick, setThemeTick] = useState(0);
  const [rsiTop, setRsiTop] = useState<number | null>(null);

  // Create the chart once; theme changes restyle it in place.
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const c = createChart(el, {
      autoSize: true,
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { scaleMargins: { top: 0.08, bottom: 0.24 } },
      timeScale: { rightOffset: 4, barSpacing: 8, borderVisible: true },
    });
    const cs = c.addSeries(CandlestickSeries, { borderVisible: false, priceLineVisible: true });
    const vs = c.addSeries(HistogramSeries, {
      priceScaleId: "volume",
      priceFormat: { type: "volume" },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    c.priceScale("volume").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    chart.current = c;
    candleSeries.current = cs;
    volumeSeries.current = vs;
    markers.current = createSeriesMarkers(cs, []);

    const style = () => {
      const p = readPalette();
      c.applyOptions({
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: p.text,
          fontFamily: getComputedStyle(el).fontFamily,
          fontSize: 12,
          panes: { separatorColor: p.border, separatorHoverColor: p.grid },
        },
        grid: { vertLines: { color: p.grid }, horzLines: { color: p.grid } },
        rightPriceScale: { borderColor: p.border },
        timeScale: { borderColor: p.border },
        crosshair: {
          vertLine: { color: p.muted, labelBackgroundColor: p.muted },
          horzLine: { color: p.muted, labelBackgroundColor: p.muted },
        },
      });
      cs.applyOptions({
        upColor: p.up,
        downColor: p.down,
        wickUpColor: p.up,
        wickDownColor: p.down,
      });
    };
    style();
    const observer = new MutationObserver(() => {
      style();
      setThemeTick((n) => n + 1); // volume and marker colors are per point
    });
    observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });

    // The RSI readout sits at the top of the RSI pane, which moves on resize or drag.
    const placeRsiLabel = () => {
      const [main, rsiPane] = c.panes();
      setRsiTop(main && rsiPane ? main.getHeight() + PANE_SEPARATOR_PX : null);
    };
    const resize = new ResizeObserver(() => requestAnimationFrame(placeRsiLabel));
    resize.observe(el);
    placeRsiLabelRef.current = placeRsiLabel;

    // `logical` is the bar index under the cursor; outside the data there is no bar.
    c.subscribeCrosshairMove((param) => {
      placeRsiLabel();
      const i = param.time !== undefined ? param.logical : undefined;
      setHovered(i !== undefined ? (shownCandles.current[i] ?? null) : null);
    });

    return () => {
      observer.disconnect();
      resize.disconnect();
      c.remove();
      chart.current = null;
    };
  }, []);

  // Data, volume colors and trade markers follow the interval and theme.
  useEffect(() => {
    const cs = candleSeries.current;
    const vs = volumeSeries.current;
    if (!cs || !vs || !markers.current) return;
    const p = readPalette();
    shownCandles.current = candles;
    cs.setData(
      candles.map((c): CandlestickData<Time> => ({
        time: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      })),
    );
    vs.setData(
      candles.map((c) => ({
        time: c.time,
        value: c.volume,
        color: c.close >= c.open ? p.upVolume : p.downVolume,
      })),
    );
    markers.current.setMarkers(
      marks.map((m) =>
        m.side === "buy"
          ? { time: m.time, position: "belowBar", shape: "arrowUp", color: p.buy, text: "Buy" }
          : {
              time: m.time,
              position: "aboveBar",
              shape: "arrowDown",
              color: p.sell,
              text: m.stop ? "Stop" : "Sell",
            },
      ),
    );
    chart.current?.timeScale().fitContent();
  }, [candles, marks, themeTick]);

  // RSI pane: one line per period, with the entry and exit levels the strategy trades on.
  useEffect(() => {
    const c = chart.current;
    if (!c || rsiLines.length === 0) return;
    const p = readPalette();
    const created = rsiLines.map((line, i) => {
      const series = c.addSeries(
        LineSeries,
        {
          color: p.rsi[i % p.rsi.length],
          lineWidth: 2,
          priceLineVisible: false,
          crosshairMarkerRadius: 3,
          autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
        },
        RSI_PANE,
      );
      series.setData(line.points);
      const levels = [
        { cond: entry, color: p.buy, title: "Buy" },
        { cond: exit, color: p.sell, title: "Sell" },
      ];
      for (const l of levels) {
        if (l.cond.indicator !== "rsi" || l.cond.period !== line.period) continue;
        series.createPriceLine({
          price: l.cond.threshold,
          color: l.color,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: l.title,
        });
      }
      return series;
    });
    const panes = c.panes();
    panes[0]?.setStretchFactor(3);
    panes[RSI_PANE]?.setStretchFactor(1);
    c.priceScale("right", RSI_PANE).applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
    requestAnimationFrame(() => placeRsiLabelRef.current());
    return () => {
      // On unmount the chart may already be removed (and its series with it).
      if (chart.current !== c) return;
      for (const s of created) c.removeSeries(s);
    };
  }, [rsiLines, entry, exit, themeTick]);

  // Breakout channels: the level the close had to cross, on the price pane.
  useEffect(() => {
    const c = chart.current;
    if (!c || channelLines.length === 0) return;
    const p = readPalette();
    const created = channelLines.map((line) => {
      const series = c.addSeries(LineSeries, {
        color: line.direction === "up" ? p.buy : p.sell,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        lineType: LineType.WithSteps,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: `${line.lookback}D ${line.direction === "up" ? "high" : "low"}`,
      });
      series.setData(line.points);
      return series;
    });
    return () => {
      // On unmount the chart may already be removed (and its series with it).
      if (chart.current !== c) return;
      for (const s of created) c.removeSeries(s);
    };
  }, [channelLines, themeTick]);

  const shown = hovered ?? candles[candles.length - 1];
  const prev = shown ? candles[candles.indexOf(shown) - 1] : undefined;
  const change = shown && prev ? shown.close - prev.close : null;
  const tone = change === null ? "" : change >= 0 ? "up" : "down";
  const intervalLabel = INTERVALS.find((i) => i.value === interval)?.label;

  return (
    <div className="candle-wrap">
      <div className="candle-toolbar">
        <div className="seg" role="group" aria-label="Candle interval">
          {INTERVALS.map((i) => (
            <button
              key={i.value}
              type="button"
              title={i.title}
              aria-pressed={interval === i.value}
              onClick={() => setChartInterval(i.value)}
            >
              {i.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="seg-btn"
          title="Show the whole backtest"
          onClick={() => chart.current?.timeScale().fitContent()}
        >
          Fit
        </button>
      </div>
      <div className="candle-chart" data-testid="candle-chart">
        <div ref={container} className="candle-canvas" />
        {shown && (
          <div className={`ohlc num ${tone}`} aria-live="off">
            <span className="ohlc-name">
              {ticker} · {intervalLabel}
            </span>
            <span>
              O<b>{price(shown.open)}</b>
            </span>
            <span>
              H<b>{price(shown.high)}</b>
            </span>
            <span>
              L<b>{price(shown.low)}</b>
            </span>
            <span>
              C<b>{price(shown.close)}</b>
            </span>
            {change !== null && prev && (
              <b>
                {change >= 0 ? "+" : ""}
                {price(change)} ({change >= 0 ? "+" : ""}
                {((change / prev.close) * 100).toFixed(2)}%)
              </b>
            )}
          </div>
        )}
        {shown && rsiTop !== null && rsiLines.length > 0 && (
          <div className="ohlc rsi-readout num" style={{ top: rsiTop + 6 }} aria-live="off">
            {rsiLines.map((line, i) => {
              const v = line.byTime.get(shown.time);
              return (
                <span key={line.period} className={`rsi-${i % 2}`}>
                  <span className="ohlc-name">RSI {line.period}</span>
                  {interval !== "D" && <span> daily</span>}
                  <b>{v === undefined ? "—" : v.toFixed(2)}</b>
                </span>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
