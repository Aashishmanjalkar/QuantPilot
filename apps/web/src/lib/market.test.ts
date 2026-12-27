import { describe, expect, it } from "vitest";
import type { MarketBar } from "./api";
import { exchangeOf, formatChangePct, shortSymbol, summarize } from "./market";

const bar = (date: string, low: number, high: number, close: number): MarketBar => ({
  date,
  open: close,
  high,
  low,
  close,
  volume: 0,
});

describe("summarize", () => {
  it("measures the change from the first close to the last close", () => {
    const s = summarize([
      bar("2026-01-01", 95, 105, 100),
      bar("2026-01-02", 90, 120, 110),
      bar("2026-01-05", 98, 112, 105),
    ]);
    // 105 - 100 = +5, 5 / 100 = +5%; extremes come from highs and lows, not closes.
    expect(s).toEqual({
      last: 105,
      asOf: "2026-01-05",
      change: 5,
      changePct: 5,
      high: 120,
      low: 90,
    });
  });

  it("reports a fall as negative", () => {
    const s = summarize([bar("2026-01-01", 190, 210, 200), bar("2026-01-02", 140, 160, 150)]);
    expect(s?.change).toBe(-50);
    expect(s?.changePct).toBe(-25);
  });

  it("is null without bars", () => {
    expect(summarize([])).toBeNull();
  });
});

describe("shortSymbol", () => {
  it.each([
    ["^NSEI", "NIFTY"],
    ["^FTSE", "FTSE"],
    ["TCS.NS", "TCS"],
    ["AAPL", "AAPL"],
  ])("%s → %s", (symbol, short) => {
    expect(shortSymbol(symbol)).toBe(short);
  });
});

describe("exchangeOf", () => {
  it.each([
    ["TCS.NS", "NSE"],
    ["TCS.BO", "BSE"],
    ["AAPL", null],
    ["^NSEI", null],
  ])("%s → %s", (symbol, exchange) => {
    expect(exchangeOf(symbol)).toBe(exchange);
  });
});

describe("formatChangePct", () => {
  it.each([
    [0.2, "+0.20%"],
    [-1.474, "\u22121.47%"],
    [0, "0.00%"],
  ])("%s → %s", (pct, text) => {
    expect(formatChangePct(pct)).toBe(text);
  });
});
