import { describe, expect, it } from "vitest";
import {
  candleTimeAt,
  futureTimes,
  rsiPoints,
  toCandles,
  tradeMarks,
  type PriceBar,
} from "./candles";

const bar = (date: string, open: number, high: number, low: number, close: number): PriceBar => ({
  date,
  open,
  high,
  low,
  close,
  volume: 100,
});

// Thu 2024-02-01 .. Tue 2024-02-06; Fri and Mon are in different weeks.
const BARS = [
  bar("2024-01-31", 10, 12, 9, 11),
  bar("2024-02-01", 11, 13, 10, 12),
  bar("2024-02-02", 12, 15, 11, 14),
  bar("2024-02-05", 14, 14, 8, 9),
  bar("2024-02-06", 9, 10, 7, 8),
];

describe("toCandles", () => {
  it("keeps daily bars as they are", () => {
    expect(toCandles(BARS, "D")).toHaveLength(5);
  });

  it("rolls weeks up from Monday: first open, max high, min low, last close, summed volume", () => {
    expect(toCandles(BARS, "W")).toEqual([
      { time: "2024-01-31", open: 10, high: 15, low: 9, close: 14, volume: 300 },
      { time: "2024-02-05", open: 14, high: 14, low: 7, close: 8, volume: 200 },
    ]);
  });

  it("rolls months up by calendar month", () => {
    expect(toCandles(BARS, "M").map((c) => [c.time, c.open, c.close])).toEqual([
      ["2024-01-31", 10, 11],
      ["2024-02-01", 11, 8],
    ]);
  });
});

describe("candleTimeAt", () => {
  // A week that opened on Tuesday (Monday was a holiday) starts on that Tuesday.
  const times = ["2024-01-23", "2024-01-29", "2024-02-05"];

  it("finds the candle covering a date", () => {
    expect(candleTimeAt(times, "2024-01-29")).toBe("2024-01-29");
    expect(candleTimeAt(times, "2024-02-02")).toBe("2024-01-29");
    expect(candleTimeAt(times, "2024-02-09")).toBe("2024-02-05");
  });

  it("has none for a date before the first candle", () => {
    expect(candleTimeAt(times, "2024-01-22")).toBeUndefined();
  });
});

describe("futureTimes", () => {
  it("skips weekends for daily candles", () => {
    expect(futureTimes("2024-02-02", 2, "D")).toEqual(["2024-02-05", "2024-02-06"]);
  });

  it("continues on Mondays for weekly candles", () => {
    expect(futureTimes("2024-01-23", 2, "W")).toEqual(["2024-01-29", "2024-02-05"]);
  });

  it("continues on the first of each month for monthly candles, across a year end", () => {
    expect(futureTimes("2023-11-30", 3, "M")).toEqual(["2023-12-01", "2024-01-01", "2024-02-01"]);
  });
});

describe("tradeMarks", () => {
  const trades = [
    {
      entry_date: "2024-02-01",
      entry_price: 11,
      exit_date: "2024-02-06",
      exit_price: 9,
      quantity: 1,
      pnl: -2,
      return_pct: -18,
      exit_reason: "signal" as const,
    },
    {
      entry_date: "2024-01-31",
      entry_price: 10,
      exit_date: null,
      exit_price: null,
      quantity: 1,
      pnl: null,
      return_pct: null,
      exit_reason: null,
    },
  ];

  it("places fills on the candle containing them, in time order, skipping open exits", () => {
    const candles = toCandles(BARS, "W");
    expect(tradeMarks(trades, candles, "W")).toEqual([
      { time: "2024-01-31", side: "buy", price: 11 },
      { time: "2024-01-31", side: "buy", price: 10 },
      { time: "2024-02-05", side: "sell", price: 9 },
    ]);
  });

  it("flags sales made by the stop loss", () => {
    const candles = toCandles(BARS, "D");
    const stopped = [{ ...trades[0]!, exit_reason: "stop_loss" as const }];
    expect(tradeMarks(stopped, candles, "D")).toContainEqual({
      time: "2024-02-06",
      side: "sell",
      price: 9,
      stop: true,
    });
  });
});

describe("rsiPoints", () => {
  const values = [null, 40, 55, 20, 35];

  it("skips undefined values on daily candles", () => {
    expect(rsiPoints(BARS, values, "D")).toEqual([
      { time: "2024-02-01", value: 40 },
      { time: "2024-02-02", value: 55 },
      { time: "2024-02-05", value: 20 },
      { time: "2024-02-06", value: 35 },
    ]);
  });

  it("gives each weekly candle the RSI at its last day", () => {
    expect(rsiPoints(BARS, values, "W")).toEqual([
      { time: "2024-01-31", value: 55 },
      { time: "2024-02-05", value: 35 },
    ]);
  });
});
