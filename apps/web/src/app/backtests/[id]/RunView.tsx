"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError, getBacktest, watchBacktest, type Run } from "@/lib/api";
import { money, num, pct } from "@/lib/format";
import { describeCondition, strategyKind } from "@/lib/strategyForm";
import { CandleChart } from "./CandleChart";
import { EquityChart } from "./EquityChart";

const STATUS_TEXT: Record<Run["status"], string> = {
  queued: "Queued",
  running: "Running backtest",
  completed: "Completed",
  failed: "Failed",
};

/** Errors that retrying cannot fix: stop polling and show them. */
const PERMANENT_ERRORS = new Set(["not_found", "bad_response", "validation_error"]);

export function RunView({ id }: { id: string }) {
  const [run, setRun] = useState<Run | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // Socket dropped before a terminal state: poll over HTTP until the run finishes.
    const poll = () => {
      getBacktest(id)
        .then((r) => {
          if (!active) return;
          setRun(r);
          if (r.status === "queued" || r.status === "running") timer = setTimeout(poll, 2000);
        })
        .catch((err: unknown) => {
          if (!active) return;
          if (err instanceof ApiError && PERMANENT_ERRORS.has(err.body.code)) {
            setLoadError(err.message);
          } else {
            timer = setTimeout(poll, 5000); // transient: keep trying
          }
        });
    };

    // The socket sends the current state on connect, then every change.
    const stop = watchBacktest(
      id,
      (next) => active && setRun(next),
      (cleanEnd) => {
        if (active && !cleanEnd) poll();
      },
    );
    return () => {
      active = false;
      clearTimeout(timer);
      stop();
    };
  }, [id]);

  if (loadError) {
    return (
      <div className="error" role="alert">
        {loadError}
      </div>
    );
  }
  if (!run) return <p className="muted">Loading…</p>;

  const s = run.strategy;
  const statusTone = run.status === "completed" ? "pos" : run.status === "failed" ? "neg" : "live";
  return (
    <>
      <Link
        href={`/strategies/${strategyKind(s)}?ticker=${encodeURIComponent(s.ticker)}`}
        className="back"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M19 12H5M11 6l-6 6 6 6" />
        </svg>
        New backtest
      </Link>

      <header className="run-head">
        <span className="avatar avatar-lg" aria-hidden="true">
          {s.ticker.replace(/\..*$/, "").slice(0, 2)}
        </span>
        <div className="run-title">
          <h1>
            {s.name} <span className="ticker-chip num">{s.ticker}</span>
          </h1>
          <p className="run-meta">
            <span className="num">
              {s.start_date} → {s.end_date}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              buy {describeCondition(s.entry)}, sell {describeCondition(s.exit)}
              {s.stop_loss && `, stop loss ${s.stop_loss.pct}% below buy`}
            </span>
          </p>
        </div>
        <span className={`status-badge ${statusTone}`}>
          <i aria-hidden="true" />
          {STATUS_TEXT[run.status]}
        </span>
      </header>

      {run.status !== "completed" && (
        <section className="card" aria-live="polite">
          <div className="card-head">
            <h2 data-testid="run-status">{STATUS_TEXT[run.status]}</h2>
            {run.status !== "failed" && <span className="num muted-sm">{run.progress}%</span>}
          </div>
          {run.status === "failed" ? (
            <div className="error" role="alert">
              {run.error ?? "The backtest failed"}
            </div>
          ) : (
            <div
              className="progress"
              role="progressbar"
              aria-valuenow={run.progress}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <span style={{ transform: `scaleX(${Math.max(run.progress, 5) / 100})` }} />
            </div>
          )}
        </section>
      )}

      {run.status === "completed" && run.result && <Results run={run} />}
    </>
  );
}

function daysBetween(a: string, b: string | null): number | null {
  if (!b) return null;
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

function Results({ run }: { run: Run }) {
  const r = run.result!;
  const m = r.metrics;
  const tone = (v: number | null) =>
    v === null ? undefined : v > 0 ? "pos" : v < 0 ? "neg" : undefined;
  const gap = m.total_return_pct - m.benchmark_total_return_pct;
  const verdict =
    gap > 0
      ? `Beat buy & hold by ${gap.toFixed(1)} pts`
      : gap < 0
        ? `Trailed buy & hold by ${Math.abs(gap).toFixed(1)} pts`
        : "Matched buy & hold";
  const stats: { label: string; value: string; className?: string }[] = [
    { label: "CAGR", value: pct(m.cagr_pct, 1) },
    { label: "Sharpe ratio", value: num(m.sharpe) },
    { label: "Max drawdown", value: pct(-m.max_drawdown_pct, 1), className: "neg" },
    { label: "Trades", value: String(m.num_trades) },
    { label: "Win rate", value: m.win_rate_pct === null ? "—" : `${m.win_rate_pct.toFixed(1)}%` },
    { label: "Time in market", value: `${m.exposure_pct.toFixed(1)}%` },
  ];

  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2 data-testid="run-status">Results</h2>
          <span className={`pill ${tone(gap) ?? ""}`}>{verdict}</span>
        </div>
        <dl className="metrics" data-testid="metrics">
          <div className="lead">
            <div className="lead-item">
              <dt>
                <i className="legend-line strategy" aria-hidden="true" />
                Total return
              </dt>
              <dd className={`num ${tone(m.total_return_pct) ?? ""}`}>
                {pct(m.total_return_pct, 1)}
              </dd>
            </div>
            <div className="lead-item">
              <dt>
                <i className="legend-line benchmark" aria-hidden="true" />
                Buy &amp; hold
              </dt>
              <dd className="num">{pct(m.benchmark_total_return_pct, 1)}</dd>
            </div>
          </div>
          <div className="stats">
            {stats.map((x) => (
              <div key={x.label} className="stat">
                <dt>{x.label}</dt>
                <dd className={`num ${x.className ?? ""}`}>{x.value}</dd>
              </div>
            ))}
          </div>
        </dl>
      </section>

      {r.price_bars && r.price_bars.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h2>Price and trades</h2>
            <div className="legend" aria-hidden="true">
              <span>
                <i className="legend-dot buy" />
                Buy
              </span>
              <span>
                <i className="legend-dot sell" />
                Sell
              </span>
            </div>
          </div>
          <CandleChart
            ticker={r.ticker}
            bars={r.price_bars}
            trades={r.trades}
            rsi={r.rsi ?? []}
            breakouts={r.breakout_levels ?? []}
            entry={run.strategy.entry}
            exit={run.strategy.exit}
          />
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Equity curve</h2>
          <div className="legend" aria-hidden="true">
            <span>
              <i className="legend-line strategy" />
              Strategy
            </span>
            <span>
              <i className="legend-line benchmark" />
              Buy &amp; hold
            </span>
            <span>
              <i className="legend-band" />
              In position
            </span>
          </div>
        </div>
        <EquityChart
          points={r.equity_curve}
          trades={r.trades}
          initialCapital={run.strategy.initial_capital}
        />
        <details className="assumptions">
          <summary>Assumptions and data</summary>
          <p>
            {r.bars} daily bars ({r.start_date} to {r.end_date}),{" "}
            {r.assumptions.price_adjustment.replaceAll("_", " ")} prices from{" "}
            {r.assumptions.data_source}. Fills at next bar open; commission{" "}
            {r.assumptions.commission_bps} bps and slippage {r.assumptions.slippage_bps} bps per
            fill (total costs {money(m.total_costs)}). Indicators warmed up on{" "}
            {r.assumptions.warmup_bars} earlier bars.{" "}
            {r.assumptions.stop_loss_pct != null &&
              `Stop loss ${r.assumptions.stop_loss_pct}% below each buy price: it sells during the day once the low reaches it, at the stop price, or at the open if the day opens below it. `}
            An open position is valued at the last close, before exit costs. Benchmark: buy and hold
            from the first open.
          </p>
        </details>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Trades</h2>
          <span className="muted-sm num">{r.trades.length}</span>
        </div>
        {r.trades.length === 0 ? (
          <p className="muted">No trades: the entry condition never triggered.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th className="left">Entry</th>
                  <th>Entry price</th>
                  <th className="left">Exit</th>
                  <th>Exit price</th>
                  <th>Held</th>
                  <th>P&amp;L</th>
                  <th>Return</th>
                </tr>
              </thead>
              <tbody className="num">
                {r.trades.map((t, i) => {
                  const held = daysBetween(t.entry_date, t.exit_date);
                  return (
                    <tr key={i}>
                      <td className="left">{t.entry_date}</td>
                      <td>{money(t.entry_price)}</td>
                      <td className="left">
                        {t.exit_date ?? <span className="pill live">Open</span>}
                        {t.exit_reason === "stop_loss" && (
                          <span className="pill neg stop-pill" title="Sold by the stop loss">
                            Stop
                          </span>
                        )}
                      </td>
                      <td>{money(t.exit_price)}</td>
                      <td className="muted-cell">{held === null ? "—" : `${held}d`}</td>
                      <td className={tone(t.pnl)}>{money(t.pnl)}</td>
                      <td>
                        <span className={`pill ${tone(t.return_pct) ?? ""}`}>
                          {pct(t.return_pct, 1)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
