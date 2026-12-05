"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError, createBacktest, type ApiErrorBody, type SymbolMatch } from "@/lib/api";
import {
  defaultFormValues,
  fieldLabel,
  formToStrategy,
  type StrategyFormValues,
} from "@/lib/strategyForm";
import { RsiPreview } from "./RsiPreview";
import { TickerSearch } from "./TickerSearch";

type Field = keyof StrategyFormValues;

interface InputSpec {
  field: Field;
  label: string;
  type: "text" | "date" | "number";
  step?: string;
  suffix?: string;
  span: 2 | 3;
}

const SECTIONS: { legend: string; note: string; inputs: InputSpec[] }[] = [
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
  {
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
      },
      {
        field: "slippageBps",
        label: "Slippage",
        type: "number",
        step: "any",
        suffix: "bps",
        span: 3,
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

export function StrategyForm({ initialTicker }: { initialTicker?: string }) {
  const router = useRouter();
  const [values, setValues] = useState<StrategyFormValues>(() =>
    initialTicker ? { ...defaultFormValues, ticker: initialTicker } : defaultFormValues,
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
      const run = await createBacktest(formToStrategy(values));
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
        {SECTIONS.map((section) => (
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
        <RsiPreview entry={Number(values.entryBelow)} exit={Number(values.exitAbove)} />
        <p className="preview-caption">
          <span className="legend-dot buy" /> Buy
          <span className="legend-dot sell" /> Sell
          <span className="preview-caption-note">on an illustrative RSI path</span>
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
        </dl>
      </aside>
    </div>
  );
}
