import type { Strategy, StrategyInput } from "@quantpilot/shared";

/** The strategy templates the app offers a form for. */
export type StrategyKind = "rsi" | "breakout";
export const STRATEGY_KINDS: readonly StrategyKind[] = ["rsi", "breakout"];

/** Raw form field values (strings, as the inputs hold them). */
export interface StrategyFormValues {
  name: string;
  ticker: string;
  startDate: string;
  endDate: string;
  initialCapital: string;
  rsiPeriod: string;
  entryBelow: string;
  exitAbove: string;
  entryLookback: string;
  exitLookback: string;
  /** Percent below the buy price; blank means no stop loss. */
  stopLossPct: string;
  commissionBps: string;
  slippageBps: string;
}

export const defaultFormValues: StrategyFormValues = {
  name: "RSI mean reversion",
  ticker: "AAPL",
  startDate: "2020-01-01",
  endDate: "2024-12-31",
  initialCapital: "10000",
  rsiPeriod: "14",
  entryBelow: "30",
  exitAbove: "70",
  entryLookback: "20",
  exitLookback: "10",
  stopLossPct: "",
  commissionBps: "5",
  slippageBps: "5",
};

/** Starting values per strategy kind; only the name differs, the rule fields are per kind. */
export function initialFormValues(kind: StrategyKind): StrategyFormValues {
  return kind === "breakout"
    ? { ...defaultFormValues, name: "Channel breakout" }
    : defaultFormValues;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Starting values with an optional ticker and start date from the URL (e.g. a scanner
 * pick). A valid start date that lies before `today` runs the backtest from it to
 * `today`, so the result shows what happened after the setup; anything else is ignored.
 */
export function prefilledFormValues(
  kind: StrategyKind,
  prefill: { ticker?: string; start?: string; lookback?: string },
  today: Date,
): StrategyFormValues {
  const values = { ...initialFormValues(kind) };
  if (prefill.ticker) values.ticker = prefill.ticker;
  // The scanner's channel length, so the backtest's entry fires on the same breakout.
  if (prefill.lookback && /^\d{1,3}$/.test(prefill.lookback)) {
    values.entryLookback = prefill.lookback;
  }
  const end = today.toISOString().slice(0, 10);
  const start = prefill.start;
  if (start && ISO_DATE.test(start) && !Number.isNaN(Date.parse(start)) && start < end) {
    values.startDate = start;
    values.endDate = end;
  }
  return values;
}

/**
 * Maps the form to a strategy definition. The schema (owned by services/quant) and the
 * API do the validation; this only converts types.
 */
export function formToStrategy(v: StrategyFormValues, kind: StrategyKind = "rsi"): StrategyInput {
  const period = toNumber(v.rsiPeriod);
  const rules: Pick<StrategyInput, "entry" | "exit"> =
    kind === "breakout"
      ? {
          entry: { indicator: "breakout", lookback: toNumber(v.entryLookback), direction: "up" },
          exit: { indicator: "breakout", lookback: toNumber(v.exitLookback), direction: "down" },
        }
      : {
          entry: { indicator: "rsi", period, operator: "below", threshold: toNumber(v.entryBelow) },
          exit: { indicator: "rsi", period, operator: "above", threshold: toNumber(v.exitAbove) },
        };
  return {
    schema_version: 1,
    name: v.name.trim(),
    ticker: v.ticker.trim().toUpperCase(),
    start_date: v.startDate,
    end_date: v.endDate,
    initial_capital: toNumber(v.initialCapital),
    ...rules,
    stop_loss:
      v.stopLossPct.trim() === ""
        ? null
        : { kind: "percent_below_entry", pct: toNumber(v.stopLossPct) },
    position_sizing: { kind: "fraction_of_equity", fraction: 1 },
    costs: {
      commission_bps: toNumber(v.commissionBps),
      slippage_bps: toNumber(v.slippageBps),
    },
  };
}

function toNumber(value: string): number {
  // Empty or non-numeric input becomes NaN, which schema validation rejects with a field error.
  return value.trim() === "" ? Number.NaN : Number(value);
}

/** Maps API error paths (e.g. "strategy.entry.threshold") to form labels. */
const FIELD_LABELS: Record<string, string> = {
  "strategy.name": "Name",
  "strategy.ticker": "Ticker",
  "strategy.start_date": "Start date",
  "strategy.end_date": "End date",
  "strategy.initial_capital": "Initial capital",
  "strategy.entry.period": "RSI period",
  "strategy.exit.period": "RSI period",
  "strategy.entry.threshold": "Buy when RSI below",
  "strategy.exit.threshold": "Sell when RSI above",
  "strategy.entry.lookback": "Buy on a break above the high of",
  "strategy.exit.lookback": "Sell on a break below the low of",
  "strategy.stop_loss.pct": "Stop loss",
  "strategy.costs.commission_bps": "Commission (bps)",
  "strategy.costs.slippage_bps": "Slippage (bps)",
  strategy: "Strategy",
};

export function fieldLabel(path: string): string {
  return FIELD_LABELS[path] ?? path;
}

type Condition = Strategy["entry"];

/** One-line rule text, e.g. "RSI(14) < 30" or "close > 20-day high". */
export function describeCondition(c: Condition): string {
  if (c.indicator === "breakout") {
    return c.direction === "up"
      ? `close > ${c.lookback}-day high`
      : `close < ${c.lookback}-day low`;
  }
  return `RSI(${c.period}) ${c.operator === "below" ? "<" : ">"} ${c.threshold}`;
}

/** The form a stored strategy was built with, for "New backtest" links. */
export function strategyKind(s: Pick<Strategy, "entry" | "exit">): StrategyKind {
  return s.entry.indicator === "breakout" && s.exit.indicator === "breakout" ? "breakout" : "rsi";
}
