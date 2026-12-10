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
