import { z } from "zod";

/** Chart ranges the market endpoint serves, in calendar months back from today. */
export const RANGE_MONTHS = { "1M": 1, "3M": 3, "6M": 6, "1Y": 12, "5Y": 60 } as const;
export type ChartRange = keyof typeof RANGE_MONTHS;
export const chartRanges = Object.keys(RANGE_MONTHS) as [ChartRange, ...ChartRange[]];

// Same shape as the strategy schema's ticker (an index ticker starts with "^").
const TICKER = /^\^?[A-Z0-9][A-Z0-9.\-^]{0,19}$/;

export const marketBarsQuery = z.object({
  symbol: z.string().trim().toUpperCase().pipe(z.string().max(20).regex(TICKER)),
  range: z.enum(chartRanges).default("1Y"),
});

/** Universes the breakout scanner offers (defined in services/quant `universes.py`). */
export const SCAN_UNIVERSES = ["nifty200", "nifty500"] as const;

export const breakoutScanQuery = z.object({
  universe: z.enum(SCAN_UNIVERSES).default("nifty200"),
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected a date as YYYY-MM-DD")
    .refine((s) => !Number.isNaN(Date.parse(s)), "Invalid date"),
  lookback: z.coerce.number().int().min(2).max(250).default(20),
  nearPct: z.coerce.number().min(0).max(20).default(3),
  minVolumeRatio: z.coerce.number().min(0).max(10).default(1.5),
});

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** Inclusive [start, end] dates (UTC, YYYY-MM-DD) covering `range` up to `today`. */
export function rangeDates(range: ChartRange, today: Date): { start: string; end: string } {
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const day = start.getUTCDate();
  start.setUTCDate(1);
  start.setUTCMonth(start.getUTCMonth() - RANGE_MONTHS[range]);
  // Clamp to the target month's last day (Mar 31 - 1M is Feb 28, not Mar 3).
  const lastDay = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0),
  ).getUTCDate();
  start.setUTCDate(Math.min(day, lastDay));
  return { start: isoDate(start), end: isoDate(today) };
}
