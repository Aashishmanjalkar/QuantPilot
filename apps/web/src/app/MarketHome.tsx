"use client";

import { useEffect, useState } from "react";
import {
  ApiError,
  CHART_RANGES,
  getMarketBars,
  searchSymbols,
  type ChartRange,
  type MarketBars,
} from "@/lib/api";
import { formatChangePct, formatPrice, knownName, shortSymbol, summarize } from "@/lib/market";
import { HowItWorks } from "./HowItWorks";
import { MarketNews } from "./MarketNews";
import { PriceChart } from "./PriceChart";
import { StrategyCards } from "./StrategyCards";

const RANGE_TITLES: Record<ChartRange, string> = {
  "1M": "1 month",
  "3M": "3 months",
  "6M": "6 months",
  "1Y": "1 year",
  "5Y": "5 years",
};

type Load =
  | { kind: "loading" }
  | { kind: "done"; data: MarketBars }
  | { kind: "error"; message: string; retry: boolean };

/** Company name for a symbol: a built-in index name, else the exact search match. */
function useSymbolName(symbol: string): string | null {
  const [found, setFound] = useState<{ symbol: string; name: string } | null>(null);
  const known = knownName(symbol);

  useEffect(() => {
    if (known) return;
    const controller = new AbortController();
    searchSymbols(symbol, controller.signal)
      .then((matches) => {
        const exact = matches.find((m) => m.symbol === symbol);
        if (exact) setFound({ symbol, name: exact.name });
      })
      .catch(() => {
        // The name is cosmetic: fall back to the ticker.
      });
    return () => controller.abort();
  }, [symbol, known]);

  return known ?? (found?.symbol === symbol ? found.name : null);
}

export function MarketHome({ symbol }: { symbol: string }) {
  const [range, setRange] = useState<ChartRange>("1Y");
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [last, setLast] = useState<MarketBars | null>(null);
  const [attempt, setAttempt] = useState(0);
  const name = useSymbolName(symbol);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ kind: "loading" });
    getMarketBars(symbol, range, controller.signal)
      .then((data) => {
        setLoad({ kind: "done", data });
        setLast(data);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError) {
          setLoad({ kind: "error", message: err.message, retry: err.body.code !== "no_data" });
        } else {
          setLoad({ kind: "error", message: "Could not load the chart", retry: true });
        }
      });
    return () => controller.abort();
  }, [symbol, range, attempt]);

  // While a new range loads, keep showing the previous one for the same symbol.
  const data = load.kind === "done" ? load.data : last?.symbol === symbol ? last : null;
  const summary = data ? summarize(data.bars) : null;
  const tone = summary && summary.change < 0 ? "down" : "up";
  const short = shortSymbol(symbol);
  const title = name ?? symbol;

  return (
    <>
      <div className="market-head">
        <h1>Market summary</h1>
        <HowItWorks />
      </div>
      <div className="market-grid">
        <section className="card market-card" aria-labelledby="quote-name">
          <header className="quote-head">
            <span className="avatar avatar-lg" aria-hidden="true">
              {short.slice(0, 2)}
            </span>
            <div className="quote-id">
              <div className="quote-title">
                <h2 id="quote-name">{title}</h2>
                <span className="ticker-chip num">{short}</span>
              </div>
              <div className="quote-line" data-testid="quote">
                {summary ? (
                  <>
                    <span className="quote-last num">{formatPrice(summary.last)}</span>
                    <span className={`quote-change num ${tone}`}>
                      {formatChangePct(summary.changePct)}
                    </span>
                    <span className="quote-range muted-sm">
                      past {RANGE_TITLES[data?.range ?? range]}
                    </span>
                  </>
                ) : load.kind === "loading" ? (
                  <span className="quote-last quote-placeholder" aria-hidden="true" />
                ) : (
                  <span className="quote-last num">—</span>
                )}
              </div>
            </div>
            <div className="seg quote-ranges" role="group" aria-label="Chart range">
              {CHART_RANGES.map((r) => (
                <button
                  key={r}
                  type="button"
                  title={RANGE_TITLES[r]}
                  aria-pressed={range === r}
                  onClick={() => setRange(r)}
                >
                  {r}
                </button>
              ))}
            </div>
          </header>

          {load.kind === "error" ? (
            <div className="chart-state" role="alert">
              <p>{load.message}</p>
              {load.retry && (
                <button type="button" className="seg-btn" onClick={() => setAttempt((n) => n + 1)}>
                  Try again
                </button>
              )}
            </div>
          ) : data && summary ? (
            <div className={load.kind === "loading" ? "chart-busy" : undefined}>
              <PriceChart bars={data.bars} tone={tone} />
              <p className="quote-foot muted-sm">
                Daily closes · last close <span className="num">{summary.asOf}</span> · range high{" "}
                <span className="num">{formatPrice(summary.high)}</span>, low{" "}
                <span className="num">{formatPrice(summary.low)}</span>
              </p>
            </div>
          ) : data ? (
            <div className="chart-state">
              <p>No trading days in this range.</p>
            </div>
          ) : (
            <div className="chart-state chart-loading" aria-busy="true">
              <p>Loading chart…</p>
            </div>
          )}
        </section>

        <aside className="card strategies-card" aria-labelledby="strategies-title">
          <div className="card-head">
            <h2 id="strategies-title">Strategies</h2>
          </div>
          <StrategyCards ticker={symbol} label={knownName(symbol) ?? short} />
        </aside>
      </div>
      <MarketNews />
    </>
  );
}
