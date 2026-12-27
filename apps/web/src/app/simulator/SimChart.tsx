"use client";

import {
  BaselineSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type AutoscaleInfo,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";
import { candleTimeAt, futureTimes, toCandles, type Interval } from "@/lib/candles";
import { drawnLevels, tick, type Bar, type Trade } from "@/lib/simulator";

/** Candles a zone reaches past the current day: room to see the plan, no prices shown. */
const FUTURE_CANDLES = 12;

/** Share of the entry price kept free above and below it while drawing. */
const DRAW_ROOM = 0.25;
/** How close (px) the pointer must be to a level to grab it. */
const GRAB_PX = 6;

/** Levels being planned; null until drawn or typed. */
export type DraftLevels = { entry: number; stop: number | null; target: number | null };
export type PickMode = "stop" | "target" | null;

function palette() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    text: v("--axis"),
    muted: v("--muted"),
    grid: v("--grid"),
    border: v("--border"),
    up: v("--candle-up"),
    down: v("--candle-down"),
    upVolume: v("--candle-up-volume"),
    downVolume: v("--candle-down-volume"),
    upZone: v("--zone-up"),
    downZone: v("--zone-down"),
    entry: v("--secondary"),
  };
}

type LiveZone = {
  times: string[];
  target: ISeriesApi<"Baseline">;
  stop: ISeriesApi<"Baseline">;
  entry: IPriceLine;
};

/** Green above the entry, red below it. */
function zoneOptions(entry: number) {
  const p = palette();
  return {
    baseValue: { type: "price" as const, price: entry },
    topLineColor: p.up,
    topFillColor1: p.upZone,
    topFillColor2: p.upZone,
    bottomLineColor: p.down,
    bottomFillColor1: p.downZone,
    bottomFillColor2: p.downZone,
    lineWidth: 1 as const,
    priceLineVisible: false,
    lastValueVisible: false,
    crosshairMarkerVisible: false,
  };
}

/** What the candle covers: a day, or the week or month holding its first trading day. */
function candleLabel(date: string, interval: Interval): string {
  if (interval === "D") return date;
  return interval === "W" ? `week of ${date}` : date.slice(0, 7);
}

const price = (v: number) =>
  v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Candles and volume up to the simulator's current day, with each trade drawn like a
 * long-position tool: green from entry to target, red from entry to stop. In drawing mode a
 * stroke sets the levels; afterwards the stop and target lines can be dragged.
 */
export function SimChart({
  ticker,
  bars: daily,
  interval,
  trades,
  draft,
  drawing,
  onLevels,
  onDrawn,
  pickMode,
  onPick,
}: {
  ticker: string;
  /** Daily bars, ascending, none after the current day. */
  bars: Bar[];
  /** Candle size the daily bars are rolled up to. */
  interval: Interval;
  /** This ticker's filled trades (open or closed). */
  trades: Trade[];
  /** Levels of the order being planned (or the open position being adjusted). */
  draft: DraftLevels | null;
  drawing: boolean;
  /** Called on every move while drawing or dragging a level. */
  onLevels: (levels: { stop: number | null; target: number | null }) => void;
  /** Called when a stroke ends with both levels set. */
  onDrawn: () => void;
  pickMode: PickMode;
  onPick: (mode: Exclude<PickMode, null>, price: number) => void;
}) {
  // `date` of a weekly or monthly bar is its first trading day.
  const bars = useMemo<Bar[]>(
    () =>
      interval === "D"
        ? daily
        : toCandles(daily, interval).map(({ time, ...rest }) => ({ date: time, ...rest })),
    [daily, interval],
  );
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candles = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volume = useRef<ISeriesApi<"Histogram"> | null>(null);
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const shown = useRef<Bar[]>([]);
  const framed = useRef("");
  const live = useRef<LiveZone | null>(null);
  const anchor = useRef<ISeriesApi<"Line"> | null>(null);
  const pick = useRef({ pickMode, onPick });
  pick.current = { pickMode, onPick };
  const draw = useRef({ draft, drawing, onLevels, onDrawn });
  draw.current = { draft, drawing, onLevels, onDrawn };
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
    // Invisible points on the coming days: the view must not jump when a zone appears.
    anchor.current = c.addSeries(LineSeries, {
      color: "transparent",
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
      autoscaleInfoProvider: () => null,
    });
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
          fontSize: 11,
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

    // Drawing and dragging levels. Pointer events come before the mouse and touch events
    // the chart pans with, so panning can be switched off for the stroke.
    const yOf = (e: PointerEvent) => {
      const y = e.clientY - el.getBoundingClientRect().top;
      return Math.max(0, Math.min(c.paneSize().height - 1, y));
    };
    const priceAt = (e: PointerEvent) => tick(cs.coordinateToPrice(yOf(e)) ?? 0);
    const inPane = (e: PointerEvent) => {
      const box = el.getBoundingClientRect();
      const { width, height } = c.paneSize();
      return e.clientX - box.left < width && e.clientY - box.top < height;
    };
    const levelAt = (e: PointerEvent): "stop" | "target" | null => {
      const zone = live.current;
      const { draft: d } = draw.current;
      if (!zone || !d || pick.current.pickMode || !inPane(e)) return null;
      const x = e.clientX - el.getBoundingClientRect().left;
      const from = c.timeScale().timeToCoordinate(zone.times[0] as Time);
      const to = c.timeScale().timeToCoordinate(zone.times[zone.times.length - 1] as Time);
      if (from === null || to === null || x < from - GRAB_PX || x > to + GRAB_PX) return null;
      let best: "stop" | "target" | null = null;
      let bestGap = GRAB_PX + 1;
      for (const side of ["stop", "target"] as const) {
        const y = d[side] === null ? null : cs.priceToCoordinate(d[side]);
        const gap = y === null ? Infinity : Math.abs(y - yOf(e));
        if (gap < bestGap) [best, bestGap] = [side, gap];
      }
      return best;
    };
    let endStroke: (() => void) | null = null;

    const onDown = (e: PointerEvent) => {
      if (endStroke || e.button !== 0 || !e.isPrimary) return;
      const { draft: base, drawing: isDrawing } = draw.current;
      if (!base || !inPane(e)) return;
      const side = isDrawing ? null : levelAt(e);
      if (!isDrawing && !side) return;
      const start = priceAt(e);
      let levels = { stop: base.stop, target: base.target };
      const update = (ev: PointerEvent) => {
        const p = priceAt(ev);
        if (isDrawing) {
          levels = {
            stop: base.stop,
            target: base.target,
            ...drawnLevels(base.entry, start, p),
          };
        } else if (side && p > 0) levels = { ...levels, [side]: p };
        draw.current.onLevels(levels);
      };
      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId === e.pointerId) update(ev);
      };
      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return;
        endStroke?.();
        if (isDrawing && levels.stop !== null && levels.target !== null) draw.current.onDrawn();
      };
      // Hold the price scale still, or it would move under the pointer.
      const scale = c.priceScale("right");
      const autoScale = scale.options().autoScale;
      scale.applyOptions({ autoScale: false });
      c.applyOptions({ handleScroll: false });
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      endStroke = () => {
        endStroke = null;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        scale.applyOptions({ autoScale });
        c.applyOptions({ handleScroll: true });
      };
      if (isDrawing) update(e);
    };
    const onHover = (e: PointerEvent) => {
      if (endStroke) return;
      el.style.cursor = !draw.current.drawing && levelAt(e) ? "ns-resize" : "";
    };
    const onTouch = (e: TouchEvent) => {
      if (endStroke) e.preventDefault(); // keep the page from scrolling away
    };
    el.addEventListener("pointerdown", onDown, true);
    el.addEventListener("pointermove", onHover);
    el.addEventListener("touchstart", onTouch, { capture: true, passive: false });

    return () => {
      endStroke?.();
      el.removeEventListener("pointerdown", onDown, true);
      el.removeEventListener("pointermove", onHover);
      el.removeEventListener("touchstart", onTouch, true);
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
    const last = bars[bars.length - 1];
    anchor.current?.setData(
      last
        ? futureTimes(last.date, FUTURE_CANDLES, interval).map((d) => ({
            time: d as Time,
            value: last.close,
          }))
        : [],
    );
    const marks: SeriesMarker<Time>[] = [];
    const times = bars.map((b) => b.date);
    for (const t of trades) {
      const entryTime = t.entryDate && candleTimeAt(times, t.entryDate);
      const exitTime = t.exitDate && candleTimeAt(times, t.exitDate);
      if (entryTime) {
        marks.push({
          time: entryTime as Time,
          position: "belowBar",
          shape: "arrowUp",
          color: p.up,
          text: "Buy",
        });
      }
      if (exitTime && t.exitReason) {
        const text =
          t.exitReason === "target" ? "Target" : t.exitReason === "stop" ? "Stop" : "Exit";
        marks.push({
          time: exitTime as Time,
          position: "aboveBar",
          shape: "arrowDown",
          color: t.exitReason === "stop" ? p.down : p.up,
          text,
        });
      }
    }
    markers.current.setMarkers(
      marks.sort((a, b) => (a.time as string).localeCompare(b.time as string)),
    );
    const ts = chart.current?.timeScale();
    // Frame the latest candles once per stock and interval, and again when older history
    // arrives; later days keep the user's scroll.
    const frame = `${ticker}|${interval}|${bars[0]?.date}`;
    if (ts && framed.current !== frame && bars.length > 0) {
      framed.current = frame;
      ts.setVisibleLogicalRange({
        from: Math.max(0, bars.length - 130),
        to: bars.length + FUTURE_CANDLES,
      });
    }
  }, [ticker, bars, interval, trades, themeTick]);

  // Zones of closed trades.
  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    const created: ISeriesApi<"Baseline">[] = [];
    const all = bars.map((b) => b.date);
    for (const t of trades) {
      if (t.status !== "closed" || !t.entryDate || !t.exitDate || t.entryPrice === null) continue;
      const from = candleTimeAt(all, t.entryDate) ?? t.entryDate;
      const times = all.filter((d) => d >= from && d <= t.exitDate!);
      for (const value of [t.target, t.stop]) {
        const s = c.addSeries(BaselineSeries, zoneOptions(t.entryPrice));
        s.setData(times.map((d) => ({ time: d as Time, value })));
        created.push(s);
      }
    }
    return () => {
      if (chart.current !== c) return; // already removed with the chart
      for (const s of created) c.removeSeries(s);
    };
  }, [bars, trades, themeTick]);

  // The live zone: the open position, or the order being drawn. Its series stay in place
  // while the levels move, so dragging only updates their data.
  const open = trades.find((t) => t.status === "open");
  const lastDate = bars[bars.length - 1]?.date;
  const liveFrom = open?.entryDate
    ? (candleTimeAt(
        bars.map((b) => b.date),
        open.entryDate,
      ) ?? open.entryDate)
    : lastDate;
  const hasLive = draft !== null;
  useEffect(() => {
    const c = chart.current;
    const cs = candles.current;
    if (!c || !cs || !hasLive || !liveFrom || !lastDate) return;
    const add = (title: string) =>
      c.addSeries(BaselineSeries, { ...zoneOptions(0), lastValueVisible: true, title });
    const zone: LiveZone = {
      times: [
        ...bars.filter((b) => b.date >= liveFrom).map((b) => b.date),
        ...futureTimes(lastDate, FUTURE_CANDLES, interval),
      ],
      target: add("Target"),
      stop: add("Stop"),
      entry: cs.createPriceLine({
        price: 0,
        color: palette().entry,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: "Entry",
      }),
    };
    live.current = zone;
    return () => {
      live.current = null;
      if (chart.current !== c) return; // already removed with the chart
      c.removeSeries(zone.target);
      c.removeSeries(zone.stop);
      cs.removePriceLine(zone.entry);
    };
  }, [bars, interval, liveFrom, lastDate, hasLive, themeTick]);

  const { entry = null, stop = null, target = null } = draft ?? {};
  useEffect(() => {
    const zone = live.current;
    if (!zone || entry === null) return;
    zone.entry.applyOptions({ price: entry });
    for (const [series, value] of [
      [zone.target, target],
      [zone.stop, stop],
    ] as const) {
      series.applyOptions({ baseValue: { type: "price", price: entry } });
      series.setData(value === null ? [] : zone.times.map((d) => ({ time: d as Time, value })));
    }
  }, [entry, stop, target, bars, interval, liveFrom, lastDate, hasLive, themeTick]);

  // A stock at its high fills the scale, so make room above and below to draw in.
  useEffect(() => {
    const c = chart.current;
    if (!c || !drawing || entry === null) return;
    candles.current?.applyOptions({
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const info = original();
        if (!info?.priceRange) return info;
        const { minValue, maxValue } = info.priceRange;
        return {
          ...info,
          priceRange: {
            minValue: Math.min(minValue, entry * (1 - DRAW_ROOM)),
            maxValue: Math.max(maxValue, entry * (1 + DRAW_ROOM)),
          },
        };
      },
    });
    c.priceScale("right").applyOptions({ autoScale: true });
    return () => {
      if (chart.current !== c) return;
      candles.current?.applyOptions({
        autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => original(),
      });
    };
  }, [drawing, entry]);

  const bar = hovered ?? bars[bars.length - 1];
  const i = bar ? bars.indexOf(bar) : -1;
  const prev = i > 0 ? bars[i - 1] : undefined;
  const change = bar && prev ? bar.close - prev.close : null;

  return (
    <div className={`sim-chart${pickMode || drawing ? " picking" : ""}`} data-testid="sim-chart">
      {bar && (
        <div
          className={`ohlc ohlc-strip num ${change === null ? "" : change >= 0 ? "up" : "down"}`}
          aria-live="off"
        >
          <span className="ohlc-name">
            {ticker.replace(/\.NS$/, "")} · {candleLabel(bar.date, interval)}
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
          <span className="ohlc-vol">
            Vol<b>{bar.volume.toLocaleString("en-IN")}</b>
          </span>
          {change !== null && prev && (
            <span className={`pill ${change >= 0 ? "pos" : "neg"}`}>
              {change >= 0 ? "+" : ""}
              {((change / prev.close) * 100).toFixed(2)}%
            </span>
          )}
        </div>
      )}
      <div className="candle-chart">
        <div ref={container} className="candle-canvas" />
        {drawing && (
          <div className="pick-hint" role="status">
            {stop !== null && target === null
              ? "Now click or drag above the entry for your target"
              : target !== null && stop === null
                ? "Now click or drag below the entry for your stop loss"
                : "Drag from your stop loss up to your target"}
          </div>
        )}
        {pickMode && (
          <div className="pick-hint" role="status">
            Click the chart at your {pickMode === "stop" ? "stop loss" : "target"} price
          </div>
        )}
      </div>
    </div>
  );
}
