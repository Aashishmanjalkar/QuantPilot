"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { ApiError, createBacktest, type ApiErrorBody, type SymbolMatch } from "@/lib/api";
import {
  fieldLabel,
  formToStrategy,
  prefilledFormValues,
  type StrategyFormValues,
  type StrategyKind,
} from "@/lib/strategyForm";
import { BreakoutPreview } from "./BreakoutPreview";
import { InfoTip } from "./InfoTip";
import { RsiPreview } from "./RsiPreview";
import { TickerSearch } from "./TickerSearch";

type Field = keyof StrategyFormValues;

interface InputSpec {
  field: Field;
  label: string;
  type: "text" | "date" | "number";
  step?: string;
  suffix?: string;
  placeholder?: string;
  span: 2 | 3;
  /** Plain-language explanation shown behind an "i" button next to the label. */
  info?: ReactNode;
}

type Section = { legend: string; note: string; inputs: InputSpec[] };

const RULES: Record<StrategyKind, Section> = {
  rsi: {
    legend: "RSI rules",
    note: "Buy when RSI falls below the entry level, sell when it rises above the exit level",
    inputs: [
      {
        field: "rsiPeriod",
        label: "RSI period",
        type: "number",
        step: "1",
        suffix: "days",
        span: 2,
      },
      { field: "entryBelow", label: "Buy when RSI below", type: "number", step: "any", span: 2 },
      { field: "exitAbove", label: "Sell when RSI above", type: "number", step: "any", span: 2 },
    ],
  },
  breakout: {
    legend: "Breakout rules",
    note: "Buy when the close breaks above the highest high of the previous days, sell when it breaks below the lowest low",
    inputs: [
      {
        field: "entryLookback",
        label: "Buy on a break above the high of",
        type: "number",
        step: "1",
        suffix: "days",
        span: 3,
      },
      {
        field: "exitLookback",
        label: "Sell on a break below the low of",
        type: "number",
        step: "1",
        suffix: "days",
        span: 3,
      },
    ],
  },
};

const sections = (kind: StrategyKind): Section[] => [
  {
    legend: "Instrument",
    note: "What to trade and over which period",
    inputs: [
      { field: "name", label: "Name", type: "text", span: 3 },
      { field: "ticker", label: "Ticker", type: "text", span: 3 },
      { field: "startDate", label: "Start date", type: "date", span: 2 },
      { field: "endDate", label: "End date", type: "date", span: 2 },
      { field: "initialCapital", label: "Initial capital", type: "number", step: "any", span: 2 },
    ],
  },
  RULES[kind],
  {
    legend: "Stop loss",
    note: "Optional. Leave empty to exit only on the sell rule above.",
    inputs: [
      {
        field: "stopLossPct",
        label: "Sell if the price falls below the buy price by",
        type: "number",
        step: "any",
        suffix: "%",
        placeholder: "None",
        span: 3,
        info: (
          <>
            A <b>stop loss</b> caps how much one trade can lose. It sells as soon as the price drops
            this far below what you paid, during the day, without waiting for the sell rule.
            <span className="example">
              Example: at 5%, if you buy at 100, it sells at 95. If the share opens straight at 90
              after bad news, it sells at 90, the first price available.
            </span>
          </>
        ),
      },
    ],
  },
  {
    legend: "Costs",
    note: "Charged on every fill, in basis points of traded value. Slippage moves the fill price against you.",
    inputs: [
      {
        field: "commissionBps",
        label: "Commission",
        type: "number",
        step: "any",
        suffix: "bps",
        span: 3,
        info: (
          <>
            <b>Commission</b> is the broker&apos;s fee, charged every time you buy or sell. 1 bps
            (basis point) is 0.01%, so 5 bps is 0.05%.
            <span className="example">
              Example: at 5 bps, buying 10,000 worth of shares costs 5 in fees, and selling them
              later costs another 5.
            </span>
          </>
        ),
      },
      {
        field: "slippageBps",
        label: "Slippage",
        type: "number",
        step: "any",
        suffix: "bps",
        span: 3,
        info: (
          <>
            <b>Slippage</b> is the gap between the price you expect and the price you actually get,
            because the market moves while your order fills. It always works against you.
            <span className="example">
              Example: at 5 bps, if the share opens at 100, you buy at 100.05, or sell at 99.95.
            </span>
          </>
        ),
      },
    ],
  },
];

const POPULAR_TICKERS = ["^NSEI", "RELIANCE.NS", "TCS.NS", "AAPL", "MSFT", "SPY"];

function years(start: string, end: string): string {
  const ms = Date.parse(end) - Date.parse(start);
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const y = ms / (365.25 * 86_400_000);
  return y >= 1 ? `${y.toFixed(1)} years` : `${Math.round(y * 12)} months`;
}

export function StrategyForm({
  kind = "rsi",
  initialTicker,
  initialStart,
  initialLookback,
}: {
  kind?: StrategyKind;
  initialTicker?: string;
  /** YYYY-MM-DD; with it the backtest runs from this date to today. */
  initialStart?: string;
  /** Entry channel length in days, e.g. from the scanner. */
  initialLookback?: string;
}) {
  const router = useRouter();
  const [values, setValues] = useState<StrategyFormValues>(() =>
    prefilledFormValues(
      kind,
      { ticker: initialTicker, start: initialStart, lookback: initialLookback },
      new Date(),
    ),
  );
  const [error, setError] = useState<ApiErrorBody | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // The picked instrument, kept only while the ticker field still holds its symbol.
  const [instrument, setInstrument] = useState<SymbolMatch | null>(null);

  const set = (field: Field, value: string) => setValues((v) => ({ ...v, [field]: value }));

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const run = await createBacktest(formToStrategy(values, kind));
      router.push(`/backtests/${run.id}`);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.body : { code: "unknown", message: "Something went wrong" },
      );
      setSubmitting(false);
    }
  }

  const ticker = values.ticker.trim().toUpperCase();
  const company = instrument?.symbol === ticker ? instrument : null;
  const capital = Number(values.initialCapital);
  const roundTrip = 2 * (Number(values.commissionBps) + Number(values.slippageBps));

  return (
    <div className="compose">
      <form className="card form-card" onSubmit={onSubmit} noValidate>
        {error && (
          <div className="error" role="alert">
            {error.message}
            {error.details && error.details.length > 0 && (
              <ul>
                {error.details.map((d, i) => (
                  <li key={i}>
                    {fieldLabel(d.path)}: {d.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {sections(kind).map((section) => (
          <fieldset key={section.legend}>
            <legend>{section.legend}</legend>
            <p className="section-note">{section.note}</p>
            <div className="form-grid">
              {section.inputs.map((input) => (
                <div key={input.field} className={`field span-${input.span}`}>
                  {input.field === "ticker" ? (
                    <div className="field-stack">
                      <label className="field-label" htmlFor="ticker-input">
                        {input.label}
                      </label>
                      <TickerSearch
                        inputId="ticker-input"
                        value={values.ticker}
                        onChange={(t) => set("ticker", t)}
                        onSelect={setInstrument}
                      />
                    </div>
                  ) : input.info ? (
                    <div className="field-stack">
                      <div className="field-label-row">
                        <label className="field-label" htmlFor={`field-${input.field}`}>
                          {input.label}
                        </label>
                        <InfoTip label={input.label}>{input.info}</InfoTip>
                      </div>
                      <span className="field-control">
                        <input
                          id={`field-${input.field}`}
                          name={input.field}
                          type={input.type}
                          step={input.step}
                          placeholder={input.placeholder}
                          value={values[input.field]}
                          onChange={(e) => set(input.field, e.target.value)}
                        />
                        {input.suffix && <span className="suffix">{input.suffix}</span>}
                      </span>
                    </div>
                  ) : (
                    <label>
                      <span className="field-label">{input.label}</span>
                      <span className="field-control">
                        <input
                          name={input.field}
                          type={input.type}
                          step={input.step}
                          value={values[input.field]}
                          onChange={(e) => set(input.field, e.target.value)}
                        />
                        {input.suffix && <span className="suffix">{input.suffix}</span>}
                      </span>
                    </label>
                  )}
                  {input.field === "ticker" && company && (
                    <p className="field-hint">
                      {company.name} · {company.exchange}
                    </p>
                  )}
                  {input.field === "ticker" && (
                    <div className="chips" aria-label="Popular tickers">
                      {POPULAR_TICKERS.map((t) => (
                        <button
                          key={t}
                          type="button"
                          className="chip"
                          aria-pressed={ticker === t}
                          onClick={() => set("ticker", t)}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </fieldset>
        ))}
        <div className="form-actions">
          <button type="submit" className="btn-primary" disabled={submitting}>
            {submitting ? "Submitting…" : "Run backtest"}
            {!submitting && (
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            )}
          </button>
        </div>
      </form>

      <aside className="card preview-card" aria-label="Strategy preview">
        <div className="preview-head">
          <span className="avatar" aria-hidden="true">
            {(ticker || "—").replace(/\..*$/, "").slice(0, 2)}
          </span>
          <div>
            <div className="preview-ticker num">{ticker || "Ticker"}</div>
            <div className="muted-sm">
              {company?.name ?? (values.name.trim() || "Untitled strategy")}
            </div>
          </div>
        </div>
        {kind === "breakout" ? (
          <BreakoutPreview
            entry={Number(values.entryLookback)}
            exit={Number(values.exitLookback)}
          />
        ) : (
          <RsiPreview entry={Number(values.entryBelow)} exit={Number(values.exitAbove)} />
        )}
        <p className="preview-caption">
          <span className="legend-dot buy" /> Buy
          <span className="legend-dot sell" /> Sell
          <span className="preview-caption-note">
            on an illustrative {kind === "breakout" ? "price" : "RSI"} path
          </span>
        </p>
        <dl className="summary">
          <div>
            <dt>Period</dt>
            <dd className="num">{years(values.startDate, values.endDate)}</dd>
          </div>
          <div>
            <dt>Capital</dt>
            <dd className="num">
              {Number.isFinite(capital) && capital > 0
                ? capital.toLocaleString("en-US", { maximumFractionDigits: 0 })
                : "—"}
            </dd>
          </div>
          <div>
            <dt>Costs per round trip</dt>
            <dd className="num">{Number.isFinite(roundTrip) ? `${roundTrip} bps` : "—"}</dd>
          </div>
          <div>
            <dt>Stop loss</dt>
            <dd className="num">
              {values.stopLossPct.trim() === "" ? "None" : `${values.stopLossPct}% below buy`}
            </dd>
          </div>
        </dl>
      </aside>
    </div>
  );
}
