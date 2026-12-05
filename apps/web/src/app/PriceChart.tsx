"use client";

import {
  AreaSeries,
  ColorType,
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
  };
}

const dateLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/** Daily closes as a filled line, colored by whether the range ended up or down. */
export function PriceChart({ bars, tone }: { bars: MarketBar[]; tone: Tone }) {
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Area"> | null>(null);
  const shown = useRef<MarketBar[]>([]);
  const toneRef = useRef(tone);
  const restyle = useRef<() => void>(() => {});
  const [hovered, setHovered] = useState<MarketBar | null>(null);

  // Create once; theme changes restyle in place.
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const c = createChart(el, {
      autoSize: true,
      crosshair: { mode: CrosshairMode.Magnet },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.06 } },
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
    chart.current = c;
    series.current = s;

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
        </div>
      )}
    </div>
  );
}
