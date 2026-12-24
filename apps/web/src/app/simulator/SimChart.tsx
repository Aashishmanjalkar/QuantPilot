"use client";

import {
  BaselineSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
} from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import { futureWeekdays, type Bar, type Trade } from "@/lib/simulator";

/** Weekdays a zone reaches past the current day: room to see the plan, no prices shown. */
const FUTURE_DAYS = 12;

export type Levels = { entry: number; stop: number; target: number };
export type PickMode = "stop" | "target" | null;

function palette() {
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
    upZone: v("--zone-up"),
    downZone: v("--zone-down"),
    entry: v("--secondary"),
  };
}

const price = (v: number) =>
  v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Candles and volume up to the simulator's current day, with each trade drawn like a
 * long-position tool: green from entry to target, red from entry to stop.
 */
export function SimChart({
  ticker,
  bars,
  trades,
  preview,
  pickMode,
  onPick,
}: {
  ticker: string;
  /** Daily bars, ascending, none after the current day. */
  bars: Bar[];
  /** This ticker's filled trades (open or closed). */
  trades: Trade[];
  /** Levels of the order being planned (or the open position being adjusted). */
  preview: Levels | null;
  pickMode: PickMode;
  onPick: (mode: Exclude<PickMode, null>, price: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candles = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volume = useRef<ISeriesApi<"Histogram"> | null>(null);
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const shown = useRef<Bar[]>([]);
  const framed = useRef("");
  const pick = useRef({ pickMode, onPick });
  pick.current = { pickMode, onPick };
  const [hovered, setHovered] = useState<Bar | null>(null);
  const [themeTick, setThemeTick] = useState(0);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const c = createChart(el, {
      autoSize: true,
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { scaleMargins: { top: 0.08, bottom: 0.24 } },
      timeScale: { rightOffset: 2, barSpacing: 8, borderVisible: true },
      localization: { priceFormatter: price },
    });
    const cs = c.addSeries(CandlestickSeries, { borderVisible: false });
    const vs = c.addSeries(HistogramSeries, {
      priceScaleId: "volume",
      priceFormat: { type: "volume" },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    c.priceScale("volume").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    chart.current = c;
    candles.current = cs;
    volume.current = vs;
    markers.current = createSeriesMarkers(cs, []);

    const style = () => {
      const p = palette();
      c.applyOptions({
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: p.text,
          fontFamily: getComputedStyle(el).fontFamily,
          fontSize: 12,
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
      setThemeTick((n) => n + 1);
    });
    observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });

    c.subscribeCrosshairMove((param) => {
      const i = param.time !== undefined ? param.logical : undefined;
      setHovered(i !== undefined ? (shown.current[i] ?? null) : null);
    });
    c.subscribeClick((param) => {
      const { pickMode: mode, onPick: cb } = pick.current;
      if (!mode || !param.point) return;
      const value = cs.coordinateToPrice(param.point.y);
      if (value !== null && value > 0) cb(mode, Math.round(value * 100) / 100);
    });

    return () => {
      observer.disconnect();
      c.remove();
      chart.current = null;
    };
  }, []);

  // Candles, volume and trade markers.
  useEffect(() => {
    const cs = candles.current;
    const vs = volume.current;
    if (!cs || !vs || !markers.current) return;
    const p = palette();
    shown.current = bars;
    cs.setData(
      bars.map((b) => ({
        time: b.date as Time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      })),
    );
    vs.setData(
      bars.map((b) => ({
        time: b.date as Time,
        value: b.volume,
        color: b.close >= b.open ? p.upVolume : p.downVolume,
      })),
    );
    const marks: SeriesMarker<Time>[] = [];
    for (const t of trades) {
      if (t.entryDate) {
        marks.push({
          time: t.entryDate as Time,
          position: "belowBar",
          shape: "arrowUp",
          color: p.up,
          text: "Buy",
        });
      }
      if (t.exitDate && t.exitReason) {
        const text =
          t.exitReason === "target" ? "Target" : t.exitReason === "stop" ? "Stop" : "Exit";
        marks.push({
          time: t.exitDate as Time,
          position: "aboveBar",
          shape: "arrowDown",
          color: t.exitReason === "stop" ? p.down : p.up,
          text,
        });
      }
    }
    markers.current.setMarkers(
      marks.sort((a, b) => ((a.time as string) < (b.time as string) ? -1 : 1)),
    );
    const ts = chart.current?.timeScale();
    // Frame the last ~6 months once per stock; later days keep the user's scroll.
    if (ts && framed.current !== ticker && bars.length > 0) {
      framed.current = ticker;
      ts.setVisibleLogicalRange({
        from: Math.max(0, bars.length - 130),
        to: bars.length + FUTURE_DAYS,
      });
    }
  }, [ticker, bars, trades, themeTick]);

  // Position zones: one green and one red baseline area per trade, plus the planned one.
  useEffect(() => {
    const c = chart.current;
    const last = bars[bars.length - 1];
    if (!c || !last) return;
    const p = palette();
    const zones: { from: string; to: string | null; levels: Levels }[] = trades
      .filter((t) => t.entryDate && t.entryPrice !== null)
      .map((t) => ({
        from: t.entryDate!,
        to: t.status === "closed" ? t.exitDate : null,
        levels: { entry: t.entryPrice!, stop: t.stop, target: t.target },
      }));
    const openZone = zones.find((z) => z.to === null);
    if (preview) {
      if (openZone)
        openZone.levels = preview; // adjusting an open position
      else zones.push({ from: last.date, to: null, levels: preview });
    }

    const created: ISeriesApi<"Baseline">[] = [];
    for (const z of zones) {
      const times = bars
        .filter((b) => b.date >= z.from && (z.to === null || b.date <= z.to))
        .map((b) => b.date);
      if (z.to === null) times.push(...futureWeekdays(last.date, FUTURE_DAYS));
      for (const [value, isTarget] of [
        [z.levels.target, true],
        [z.levels.stop, false],
      ] as const) {
        const s = c.addSeries(BaselineSeries, {
          baseValue: { type: "price", price: z.levels.entry },
          topLineColor: p.up,
          topFillColor1: p.upZone,
          topFillColor2: p.upZone,
          bottomLineColor: p.down,
          bottomFillColor1: p.downZone,
          bottomFillColor2: p.downZone,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: z.to === null,
          crosshairMarkerVisible: false,
          title: z.to === null ? (isTarget ? "Target" : "Stop") : "",
        });
        s.setData(times.map((t) => ({ time: t as Time, value })));
        created.push(s);
      }
    }

    let entryLine: IPriceLine | null = null;
    const active = preview ?? openZone?.levels;
    if (active && candles.current) {
      entryLine = candles.current.createPriceLine({
        price: active.entry,
        color: p.entry,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: "Entry",
      });
    }
    return () => {
      if (chart.current !== c) return; // already removed with the chart
      for (const s of created) c.removeSeries(s);
      if (entryLine) candles.current?.removePriceLine(entryLine);
    };
  }, [bars, trades, preview, themeTick]);

  const bar = hovered ?? bars[bars.length - 1];
  const i = bar ? bars.indexOf(bar) : -1;
  const prev = i > 0 ? bars[i - 1] : undefined;
  const change = bar && prev ? bar.close - prev.close : null;

  return (
    <div className={`candle-chart sim-chart${pickMode ? " picking" : ""}`} data-testid="sim-chart">
      <div ref={container} className="candle-canvas" />
      {bar && (
        <div
          className={`ohlc num ${change === null ? "" : change >= 0 ? "up" : "down"}`}
          aria-live="off"
        >
          <span className="ohlc-name">
            {ticker.replace(/\.NS$/, "")} · {bar.date}
          </span>
          <span>
            O<b>{price(bar.open)}</b>
          </span>
          <span>
            H<b>{price(bar.high)}</b>
          </span>
          <span>
            L<b>{price(bar.low)}</b>
          </span>
          <span>
            C<b>{price(bar.close)}</b>
          </span>
          <span>
            Vol<b>{bar.volume.toLocaleString("en-IN")}</b>
          </span>
          {change !== null && prev && (
            <b>
              {change >= 0 ? "+" : ""}
              {((change / prev.close) * 100).toFixed(2)}%
            </b>
          )}
        </div>
      )}
      {pickMode && (
        <div className="pick-hint" role="status">
          Click the chart at your {pickMode === "stop" ? "stop loss" : "target"} price
        </div>
      )}
    </div>
  );
}
