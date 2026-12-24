"use client";

import {
  AreaSeries,
  ColorType,
  HistogramSeries,
  CrosshairMode,
  LineType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import type { MarketBar } from "@/lib/api";
import { formatPrice } from "@/lib/market";

type Tone = "up" | "down";

function readPalette(tone: Tone) {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    text: v("--muted"),
    grid: v("--grid"),
    border: v("--border"),
    crosshair: v("--muted"),
    line: v(tone === "up" ? "--candle-up" : "--candle-down"),
    top: v(tone === "up" ? "--area-up-top" : "--area-down-top"),
    bottom: v("--area-bottom"),
    upVolume: v("--candle-up-volume"),
    downVolume: v("--candle-down-volume"),
  };
}

const dateLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

const volumeLabel = (v: number) =>
  v.toLocaleString("en-IN", { notation: "compact", maximumFractionDigits: 1 });

/**
 * Daily closes as a filled line, colored by whether the range ended up or down, with
 * each day's volume as bars along the bottom (green when the close rose, red when it fell).
 */
export function PriceChart({ bars, tone }: { bars: MarketBar[]; tone: Tone }) {
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Area"> | null>(null);
  const volume = useRef<ISeriesApi<"Histogram"> | null>(null);
  const shown = useRef<MarketBar[]>([]);
  const toneRef = useRef(tone);
  const restyle = useRef<() => void>(() => {});
  const paintVolume = useRef<() => void>(() => {});
  const [hovered, setHovered] = useState<MarketBar | null>(null);

  // Create once; theme changes restyle in place.
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const c = createChart(el, {
      autoSize: true,
      crosshair: { mode: CrosshairMode.Magnet },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.26 } },
      timeScale: { borderVisible: false, fixLeftEdge: true, fixRightEdge: true },
      handleScroll: false,
      handleScale: false,
      localization: { priceFormatter: formatPrice },
    });
    const s = c.addSeries(AreaSeries, {
      lineWidth: 2,
      lineType: LineType.Simple,
      priceLineVisible: false,
      crosshairMarkerRadius: 4,
    });
    const vs = c.addSeries(HistogramSeries, {
      priceScaleId: "volume",
      priceFormat: { type: "volume" },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    c.priceScale("volume").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    chart.current = c;
    series.current = s;
    volume.current = vs;

    const paint = () => {
      const p = readPalette(toneRef.current);
      const bars = shown.current;
      vs.setData(
        bars.map((b, i) => ({
          time: b.date as Time,
          value: b.volume,
          color: i > 0 && b.close < bars[i - 1]!.close ? p.downVolume : p.upVolume,
        })),
      );
    };
    paintVolume.current = paint;
    const style = () => {
      const p = readPalette(toneRef.current);
      c.applyOptions({
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: p.text,
          fontFamily: getComputedStyle(el).fontFamily,
          fontSize: 12,
          attributionLogo: false,
        },
        grid: { vertLines: { visible: false }, horzLines: { color: p.grid } },
        crosshair: {
          vertLine: { color: p.crosshair, labelBackgroundColor: p.crosshair },
          horzLine: { color: p.crosshair, labelBackgroundColor: p.crosshair },
        },
      });
      paint();
      s.applyOptions({
        lineColor: p.line,
        topColor: p.top,
        bottomColor: p.bottom,
        crosshairMarkerBackgroundColor: p.line,
      });
    };
    style();
    const observer = new MutationObserver(style);
    observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    restyle.current = style;

    c.subscribeCrosshairMove((param) => {
      const i = param.time !== undefined ? param.logical : undefined;
      setHovered(i !== undefined ? (shown.current[i] ?? null) : null);
    });

    return () => {
      observer.disconnect();
      c.remove();
      chart.current = null;
      series.current = null;
    };
  }, []);

  useEffect(() => {
    toneRef.current = tone;
    restyle.current();
  }, [tone]);

  useEffect(() => {
    shown.current = bars;
    series.current?.setData(bars.map((b) => ({ time: b.date as Time, value: b.close })));
    paintVolume.current();
    chart.current?.timeScale().fitContent();
    setHovered(null);
  }, [bars]);

  return (
    <div className="price-chart" data-testid="price-chart">
      <div ref={container} className="price-canvas" />
      {hovered && (
        <div className="price-hover num" aria-live="off">
          <span>{dateLabel(hovered.date)}</span>
          <b>{formatPrice(hovered.close)}</b>
          <span>Vol {volumeLabel(hovered.volume)}</span>
        </div>
      )}
    </div>
  );
}
