import type { BacktestResult } from "@quantpilot/shared";
import { futureWeekdays } from "./simulator";

export type PriceBar = NonNullable<BacktestResult["price_bars"]>[number];
type Trade = BacktestResult["trades"][number];

export type Interval = "D" | "W" | "M";

/** One candle; `time` is the first trading day it covers (YYYY-MM-DD). */
export type Candle = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

/** `stop` marks a sale made by the stop loss rather than by the exit signal. */
export type TradeMark = { time: string; side: "buy" | "sell"; price: number; stop?: true };

/** Monday of the date's week, so weeks never depend on which days traded. */
function weekKey(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const offset = (d.getUTCDay() + 6) % 7; // days since Monday
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
}

function bucketKey(date: string, interval: Interval): string {
  if (interval === "D") return date;
  if (interval === "W") return weekKey(date);
  return date.slice(0, 7);
}

/** Daily bars (ascending) rolled up into candles for the interval. */
export function toCandles(bars: PriceBar[], interval: Interval): Candle[] {
  const out: Candle[] = [];
  let key = "";
  for (const b of bars) {
    const k = bucketKey(b.date, interval);
    const last = out[out.length - 1];
    if (last && k === key) {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
      last.volume += b.volume;
    } else {
      out.push({
        time: b.date,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      });
      key = k;
    }
  }
  return out;
}

/** Time of the candle that covers `date`: the last one starting on or before it. */
export function candleTimeAt(times: string[], date: string): string | undefined {
  let found: string | undefined;
  for (const t of times) {
    if (t > date) break;
    found = t;
  }
  return found;
}

/** Start times of the `count` candles after the one that starts on `last`. */
export function futureTimes(last: string, count: number, interval: Interval): string[] {
  if (interval === "D") return futureWeekdays(last, count);
  const start = new Date(
    `${interval === "W" ? weekKey(last) : last.slice(0, 7) + "-01"}T00:00:00Z`,
  );
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(start);
    if (interval === "W") d.setUTCDate(d.getUTCDate() + 7 * (i + 1));
    else d.setUTCMonth(d.getUTCMonth() + i + 1);
    return d.toISOString().slice(0, 10);
  });
}

/** Entry and exit fills, placed on the candle that contains each fill date. */
export function tradeMarks(trades: Trade[], candles: Candle[], interval: Interval): TradeMark[] {
  const timeByKey = new Map(candles.map((c) => [bucketKey(c.time, interval), c.time]));
  const marks: TradeMark[] = [];
  const add = (date: string, side: TradeMark["side"], price: number, stop = false) => {
    const time = timeByKey.get(bucketKey(date, interval));
    if (time) marks.push(stop ? { time, side, price, stop: true } : { time, side, price });
  };
  for (const t of trades) {
    add(t.entry_date, "buy", t.entry_price);
    if (t.exit_date && t.exit_price !== null) {
      add(t.exit_date, "sell", t.exit_price, t.exit_reason === "stop_loss");
    }
  }
  // The chart requires markers in time order.
  return marks.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

export type RsiSeries = NonNullable<BacktestResult["rsi"]>[number];
export type BreakoutSeries = NonNullable<BacktestResult["breakout_levels"]>[number];

/**
 * A daily indicator (RSI, breakout level) placed on candles: each candle takes the value
 * at its last daily bar, what the strategy saw at that candle's close. `values` aligns
 * with `bars`.
 */
export function rsiPoints(
  bars: PriceBar[],
  values: RsiSeries["values"],
  interval: Interval,
): { time: string; value: number }[] {
  const out: { time: string; value: number }[] = [];
  let key = "";
  let time = "";
  bars.forEach((b, i) => {
    const k = bucketKey(b.date, interval);
    if (k !== key) {
      key = k;
      time = b.date;
    }
    const v = values[i];
    if (v === null || v === undefined) return;
    const last = out[out.length - 1];
    if (last && last.time === time) last.value = v;
    else out.push({ time, value: v });
  });
  return out;
}
