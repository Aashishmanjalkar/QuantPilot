import { strategySchema } from "@quantpilot/shared";
import { describe, expect, it } from "vitest";
import {
  defaultFormValues,
  describeCondition,
  fieldLabel,
  formToStrategy,
  initialFormValues,
  prefilledFormValues,
  strategyKind,
} from "./strategyForm";
import { pct } from "./format";

describe("formToStrategy", () => {
  it("maps the default form to a schema-valid strategy", () => {
    const s = formToStrategy(defaultFormValues);
    const parsed = strategySchema.parse(s);
    expect(parsed.entry).toEqual({
      indicator: "rsi",
      period: 14,
      operator: "below",
      threshold: 30,
    });
    expect(parsed.exit).toEqual({ indicator: "rsi", period: 14, operator: "above", threshold: 70 });
    expect(parsed.costs).toEqual({ commission_bps: 5, slippage_bps: 5 });
  });

  it("maps the breakout form to a schema-valid channel breakout", () => {
    const parsed = strategySchema.parse(formToStrategy(initialFormValues("breakout"), "breakout"));
    expect(parsed.name).toBe("Channel breakout");
    expect(parsed.entry).toEqual({ indicator: "breakout", lookback: 20, direction: "up" });
    expect(parsed.exit).toEqual({ indicator: "breakout", lookback: 10, direction: "down" });
  });

  it("maps a blank stop loss to none and a number to a percent stop", () => {
    expect(strategySchema.parse(formToStrategy(defaultFormValues)).stop_loss).toBeNull();
    const s = strategySchema.parse(formToStrategy({ ...defaultFormValues, stopLossPct: " 5 " }));
    expect(s.stop_loss).toEqual({ kind: "percent_below_entry", pct: 5 });
  });

  it("normalizes the ticker", () => {
    expect(formToStrategy({ ...defaultFormValues, ticker: " reliance.ns " }).ticker).toBe(
      "RELIANCE.NS",
    );
  });

  it("turns blank numbers into values the schema rejects", () => {
    const s = formToStrategy({ ...defaultFormValues, initialCapital: "" });
    const result = strategySchema.safeParse(s);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["initial_capital"]);
  });
});

describe("helpers", () => {
  it("labels API error paths", () => {
    expect(fieldLabel("strategy.entry.threshold")).toBe("Buy when RSI below");
    expect(fieldLabel("strategy.entry.lookback")).toBe("Buy on a break above the high of");
    expect(fieldLabel("strategy.unknown")).toBe("strategy.unknown");
  });

  it("describes conditions and recovers the strategy kind", () => {
    const rsi = strategySchema.parse(formToStrategy(defaultFormValues));
    const breakout = strategySchema.parse(formToStrategy(defaultFormValues, "breakout"));
    expect(describeCondition(rsi.entry)).toBe("RSI(14) < 30");
    expect(describeCondition(breakout.entry)).toBe("close > 20-day high");
    expect(describeCondition(breakout.exit)).toBe("close < 10-day low");
    expect(strategyKind(rsi)).toBe("rsi");
    expect(strategyKind(breakout)).toBe("breakout");
  });

  it("formats signed percentages", () => {
    expect(pct(12.345)).toBe("+12.35%");
    expect(pct(-3)).toBe("-3.00%");
    expect(pct(null)).toBe("—");
  });
});

describe("prefilledFormValues", () => {
  const today = new Date("2026-12-17T08:00:00Z");

  it("runs from a scanner pick's date to today", () => {
    const v = prefilledFormValues(
      "breakout",
      { ticker: "TCS.NS", start: "2021-06-01", lookback: "55" },
      today,
    );
    expect(v).toMatchObject({
      name: "Channel breakout",
      ticker: "TCS.NS",
      startDate: "2021-06-01",
      endDate: "2026-12-17",
      entryLookback: "55",
    });
  });

  it.each(["", "June 2021", "2021-13-45", "2026-12-17", "2027-01-01"])(
    "keeps the default dates for start %j",
    (start) => {
      const v = prefilledFormValues("breakout", { start }, today);
      expect(v.startDate).toBe(defaultFormValues.startDate);
      expect(v.endDate).toBe(defaultFormValues.endDate);
    },
  );
});
