"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  isScanMode,
  isScanUniverse,
  SCAN_MODES,
  SCAN_UNIVERSES,
  scanBreakouts,
  type ApiErrorBody,
  type BreakoutScan,
  type BreakoutScanParams,
  type ScanRow,
  type ScanUniverse,
} from "@/lib/api";
import { money, num, pct } from "@/lib/format";
import { InfoTip } from "../InfoTip";

const DEFAULTS: BreakoutScanParams = {
  mode: "range",
  universe: "nifty200",
  asOf: "2021-06-01",
  lookback: "20",
  nearPct: "3",
  minVolumeRatio: "1.5",
};

const SKIP_REASONS: Record<string, string> = {
  no_data: "no prices around that date (not listed yet, suspended or delisted)",
  not_enough_history: "too few earlier trading days to measure the range",
  provider_error: "the data provider failed",
};

export function ScannerView({
  initialAsOf,
  initialUniverse,
}: {
  initialAsOf?: string;
  initialUniverse?: ScanUniverse;
}) {
  const router = useRouter();
  const [params, setParams] = useState<BreakoutScanParams>({
    ...DEFAULTS,
    universe: initialUniverse ?? DEFAULTS.universe,
    asOf: initialAsOf ?? DEFAULTS.asOf,
  });
  const [scan, setScan] = useState<BreakoutScan | null>(null);
  const [error, setError] = useState<ApiErrorBody | null>(null);
  const [loading, setLoading] = useState(false);
  const abort = useRef<AbortController | null>(null);

  const run = useCallback(
    async (p: BreakoutScanParams) => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      setLoading(true);
      setError(null);
      // Keep the date and universe in the URL so "Back to scanner" returns to the same scan.
      router.replace(`/scanner?${new URLSearchParams({ asOf: p.asOf, universe: p.universe })}`, {
        scroll: false,
      });
      try {
        setScan(await scanBreakouts(p, controller.signal));
      } catch (err) {
        if (controller.signal.aborted) return;
        setScan(null);
        setError(
          err instanceof ApiError ? err.body : { code: "unknown", message: "Something went wrong" },
        );
      }
      if (!controller.signal.aborted) setLoading(false);
    },
    [router],
  );

  // Arriving with ?asOf= (e.g. back from a backtest form) re-runs that scan, once on mount.
  const initial = useRef({ asOf: initialAsOf, universe: initialUniverse ?? DEFAULTS.universe });
  useEffect(() => {
    const { asOf, universe } = initial.current;
    if (asOf) void run({ ...DEFAULTS, universe, asOf });
    return () => abort.current?.abort();
  }, [run]);

  const set = (field: Exclude<keyof BreakoutScanParams, "universe" | "mode">, value: string) =>
    setParams((p) => ({ ...p, [field]: value }));

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void run(params);
  }

  return (
    <>
      <form className="card" onSubmit={onSubmit} noValidate aria-label="Scan settings">
        <div className="form-grid">
          <label className="field span-3">
            <span className="field-label">Setup</span>
            <span className="field-control">
              <select
                name="mode"
                value={params.mode}
                onChange={(e) => {
                  const mode = e.target.value;
                  if (isScanMode(mode)) setParams((p) => ({ ...p, mode }));
                }}
              >
                {Object.entries(SCAN_MODES).map(([key, m]) => (
                  <option key={key} value={key}>
                    {m.name}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <label className="field span-3">
            <span className="field-label">Stocks</span>
            <span className="field-control">
              <select
                name="universe"
                value={params.universe}
                onChange={(e) => {
                  const universe = e.target.value;
                  if (isScanUniverse(universe)) setParams((p) => ({ ...p, universe }));
                }}
              >
                {Object.entries(SCAN_UNIVERSES).map(([key, u]) => (
                  <option key={key} value={key}>
                    {u.name}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <label className="field span-2">
            <span className="field-label">Scan date</span>
            <span className="field-control">
              <input
                name="asOf"
                type="date"
                min="2000-01-01"
                value={params.asOf}
                onChange={(e) => set("asOf", e.target.value)}
              />
            </span>
          </label>
          <label className="field span-2">
            <span className="field-label">
              {params.mode === "ath" ? "Base: low of the last" : "Resistance: high of the last"}
            </span>
            <span className="field-control">
              <input
                name="lookback"
                type="number"
                step="1"
                value={params.lookback}
                onChange={(e) => set("lookback", e.target.value)}
              />
              <span className="suffix">days</span>
            </span>
          </label>
          <label className="field span-2">
            <span className="field-label">Near breakout: within</span>
            <span className="field-control">
              <input
                name="nearPct"
                type="number"
                step="any"
                value={params.nearPct}
                onChange={(e) => set("nearPct", e.target.value)}
              />
              <span className="suffix">% below</span>
            </span>
          </label>
          <div className="field span-2 field-stack">
            <div className="field-label-row">
              <label className="field-label" htmlFor="field-minVolumeRatio">
                Breakout volume at least
              </label>
              <InfoTip label="Breakout volume">
                A breakout on heavy volume is more convincing. This compares the day&apos;s volume
                with the average of the previous 20 days.
                <span className="example">
                  Example: at 1.5×, a stock that usually trades 1 million shares must trade at least
                  1.5 million on the breakout day. Use 0 to list every breakout.
                </span>
              </InfoTip>
            </div>
            <span className="field-control">
              <input
                id="field-minVolumeRatio"
                name="minVolumeRatio"
                type="number"
                step="any"
                value={params.minVolumeRatio}
                onChange={(e) => set("minVolumeRatio", e.target.value)}
              />
              <span className="suffix">× avg</span>
            </span>
          </div>
        </div>
        <div className="form-actions">
          <button type="submit" className="btn-primary" disabled={loading}>
            {loading
              ? `Scanning ${SCAN_UNIVERSES[params.universe].size} stocks…`
              : `Scan ${SCAN_UNIVERSES[params.universe].name}`}
          </button>
          {loading && (
            <p className="muted-sm" role="status">
              The first scan of a date fetches every stock and can take a minute; later scans of the
              same date are fast.
            </p>
          )}
        </div>
      </form>

      {error && (
        <div className="error" role="alert">
          {error.message}
          {error.details && error.details.length > 0 && (
            <ul>
              {error.details.map((d, i) => (
                <li key={i}>
                  {d.path}: {d.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {scan && <ScanResults scan={scan} />}
    </>
  );
}

function ScanResults({ scan }: { scan: BreakoutScan }) {
  const total = scan.scanned + scan.skipped.length;
  const ath = scan.mode === "ath";
  const level = ath
    ? "its all-time high (the highest high since 2000 or listing)"
    : `the highest high of the previous ${scan.lookback} days`;
  return (
    <>
      <p className="muted" data-testid="scan-summary">
        Scanned {scan.scanned} of {total} {scan.universe_name} stocks as of {scan.as_of}, using{" "}
        {ath ? "all-time highs" : `${scan.lookback}-day ranges`} and prices from {scan.data_source}.
        {ath && (
          <>
            {" "}
            <Link href="/simulator">Trade these in the simulator</Link>.
          </>
        )}
      </p>
      <ResultTable
        title="Broke out"
        note={`Closed above ${level}${
          scan.min_volume_ratio > 0
            ? `, on at least ${scan.min_volume_ratio}× the ${scan.volume_window}-day average volume`
            : ""
        }.${ath ? "" : " This is the breakout strategy's buy signal."}`}
        empty="No stock broke out on this day with these settings."
        resistanceLabel={ath ? "All-time high" : "Resistance"}
        rows={scan.broke_out}
        lookback={scan.lookback}
        universe={scan.universe}
        testId="scan-broke-out"
      />
      <ResultTable
        title="Near breakout"
        note={`Closed at most ${scan.near_pct}% below that high: a setup that may break out next.`}
        resistanceLabel={ath ? "All-time high" : "Resistance"}
        empty="No stock closed this close to its high."
        rows={scan.near}
        lookback={scan.lookback}
        universe={scan.universe}
        testId="scan-near"
      />
      {scan.skipped.length > 0 && (
        <details className="card">
          <summary className="muted">{scan.skipped.length} stocks skipped</summary>
          <ul className="muted-sm">
            {Object.entries(SKIP_REASONS).map(([reason, text]) => {
              const tickers = scan.skipped.filter((s) => s.reason === reason);
              return tickers.length === 0 ? null : (
                <li key={reason}>
                  {text}: {tickers.map((s) => shortTicker(s.ticker)).join(", ")}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      <p className="muted-sm">
        Membership is today&apos;s {scan.universe_name} applied to every date, so stocks that joined
        later are skipped and stocks that left the index are missing (survivorship bias). Not
        investment advice.
      </p>
    </>
  );
}

function ResultTable({
  title,
  note,
  empty,
  rows,
  lookback,
  testId,
  resistanceLabel,
  universe,
}: {
  title: string;
  note: string;
  empty: string;
  resistanceLabel: string;
  universe: string;
  rows: ScanRow[];
  lookback: number;
  testId: string;
}) {
  return (
    <section className="card" data-testid={testId}>
      <div className="card-head">
        <div>
          <h2>{title}</h2>
          <p className="section-note">{note}</p>
        </div>
        <span className="muted-sm num">{rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="left">Stock</th>
                <th className="left">Day</th>
                <th>Close</th>
                <th>{resistanceLabel}</th>
                <th>vs resistance</th>
                <th>{resistanceLabel === "Resistance" ? "Range width" : "High vs base low"}</th>
                <th>Volume</th>
                <th />
              </tr>
            </thead>
            <tbody className="num">
              {rows.map((r) => (
                <tr key={r.ticker}>
                  <td className="left">{shortTicker(r.ticker)}</td>
                  <td className="left muted-cell">{r.date}</td>
                  <td>{money(r.close)}</td>
                  <td>{money(r.resistance)}</td>
                  <td>
                    <span className={`pill ${r.distance_pct > 0 ? "pos" : ""}`}>
                      {pct(r.distance_pct, 1)}
                    </span>
                  </td>
                  <td className="muted-cell">{pct(r.channel_pct, 1).replace("+", "")}</td>
                  <td>{r.volume_ratio === null ? "—" : `${num(r.volume_ratio, 1)}×`}</td>
                  <td>
                    <Link
                      className="strategy-cta"
                      href={`/scanner/backtest?${new URLSearchParams({
                        ticker: r.ticker,
                        date: r.date,
                        universe,
                        lookback: String(lookback),
                      }).toString()}`}
                    >
                      Backtest
                      <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                        <path d="M5 12h14M13 6l6 6-6 6" />
                      </svg>
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function shortTicker(ticker: string): string {
  return ticker.replace(/\.NS$/, "");
}
