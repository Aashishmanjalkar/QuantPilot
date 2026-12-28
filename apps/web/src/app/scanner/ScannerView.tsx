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
import { dayLabel, inr, num, pct } from "@/lib/format";
import { exchangeOf, shortSymbol } from "@/lib/market";
import { Icon } from "../Icon";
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
  /** The settings being scanned; the form can change while the scan runs. */
  const [pending, setPending] = useState<BreakoutScanParams | null>(null);
  const loading = pending !== null;
  const abort = useRef<AbortController | null>(null);

  const run = useCallback(
    async (p: BreakoutScanParams) => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      setPending(p);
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
      if (!controller.signal.aborted) setPending(null);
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

  const settings = [
    SCAN_UNIVERSES[params.universe].name,
    params.asOf.split("-").reverse().join("-"),
    `${params.lookback}d ${params.mode === "ath" ? "base" : "range"}`,
    `${params.minVolumeRatio}× vol`,
  ].join(" · ");

  return (
    <>
      <form className="card scan-form" onSubmit={onSubmit} noValidate aria-label="Scan settings">
        <div className="scan-fields">
          <label className="field">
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
          <label className="field">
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
          <label className="field">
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
          <label className="field">
            <span className="field-label">
              {params.mode === "ath" ? "Base (days)" : "Range (days)"}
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
          <label className="field">
            <span className="field-label">Near breakout</span>
            <span className="field-control">
              <input
                name="nearPct"
                type="number"
                step="any"
                value={params.nearPct}
                onChange={(e) => set("nearPct", e.target.value)}
              />
              <span className="suffix">%</span>
            </span>
          </label>
          <div className="field field-stack">
            <div className="field-label-row">
              <label className="field-label" htmlFor="field-minVolumeRatio">
                Min volume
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
        <div className="scan-foot">
          <span className="scan-settings num">{settings}</span>
          <button
            type="button"
            className="btn-quiet"
            disabled={loading}
            onClick={() => setParams(DEFAULTS)}
          >
            Reset
          </button>
          <button type="submit" className="btn-primary" disabled={loading}>
            <Icon name="radar" />
            {loading
              ? `Scanning ${SCAN_UNIVERSES[params.universe].size} stocks…`
              : `Scan ${SCAN_UNIVERSES[params.universe].name}`}
          </button>
        </div>
      </form>
      {pending && <ScanLoader params={pending} />}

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

/** Shown while a scan runs. The API reports no progress, so this counts time, not stocks. */
function ScanLoader({ params }: { params: BreakoutScanParams }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  const { name } = SCAN_UNIVERSES[params.universe];
  return (
    <section className="card scan-loader" data-testid="scan-loader">
      <span className="scan-loader-ring" aria-hidden="true" />
      <div role="status">
        <h2>Scanning {name} stocks…</h2>
        <p>
          Please wait, this can take a minute. The first scan of a date has to fetch prices for
          every stock; scanning the same date again is much faster.
        </p>
      </div>
      <span className="muted-sm num" aria-hidden="true">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} elapsed
      </span>
    </section>
  );
}

function ScanResults({ scan }: { scan: BreakoutScan }) {
  const total = scan.scanned + scan.skipped.length;
  const ath = scan.mode === "ath";
  const matches = scan.broke_out.length + scan.near.length;
  const level = ath ? "all-time high" : `${scan.lookback}-day high`;
  const href = (r: ScanRow) =>
    `/scanner/backtest?${new URLSearchParams({
      ticker: r.ticker,
      date: r.date,
      universe: scan.universe,
      lookback: String(scan.lookback),
    })}`;
  const row = (r: ScanRow, brokeOut: boolean) => {
    const exchange = exchangeOf(r.ticker);
    return (
      <tr key={r.ticker}>
        <td className="left">
          <span className="stock-name">{shortSymbol(r.ticker)}</span>
          {exchange && <span className="tag">{exchange}</span>}
        </td>
        <td>{inr(r.close)}</td>
        <td>
          <span className={`pill ${r.change_pct > 0 ? "pos" : r.change_pct < 0 ? "neg" : ""}`}>
            {pct(r.change_pct)}
          </span>
        </td>
        <td>{r.volume_ratio === null ? "—" : `${num(r.volume_ratio, 1)}× avg`}</td>
        <td
          className={`left scan-status${brokeOut ? " pos" : ""}`}
          title={`${ath ? "All-time high" : "Resistance"} ${inr(r.resistance)}`}
        >
          {brokeOut
            ? `Breakout · ${ath ? "New ATH" : `${scan.lookback}-day high`}`
            : `Near ${ath ? "ATH" : "resistance"} · ${pct(r.distance_pct, 1)}`}
        </td>
        <td>
          <Link
            className="table-link"
            href={href(r)}
            aria-label={`Open chart for ${shortSymbol(r.ticker)}`}
          >
            Open chart
            <Icon name="forward" size={13} />
          </Link>
        </td>
      </tr>
    );
  };

  return (
    <>
      <section className="card" aria-label="Scanner matches" data-testid="scan-matches">
        <div className="card-head">
          <div className="card-title">
            <h2>Matching setups</h2>
            <span className="tag">
              {matches} {matches === 1 ? "match" : "matches"}
            </span>
          </div>
          <span className="muted-sm num">As of {dayLabel(scan.as_of)}</span>
        </div>
        {matches === 0 ? (
          <p className="muted">
            No stock broke out or closed near its high on this day with these settings.
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th className="left">Ticker</th>
                  <th>Close</th>
                  <th>1D Change</th>
                  <th>Volume</th>
                  <th className="left">Setup status</th>
                  <th>Backtest</th>
                </tr>
              </thead>
              <tbody className="num">
                {scan.broke_out.map((r) => row(r, true))}
                {scan.near.map((r) => row(r, false))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="muted-sm" data-testid="scan-summary">
        Scanned {scan.scanned} of {total} {scan.universe_name} stocks with prices from{" "}
        {scan.data_source}. A breakout closed above its {level}
        {scan.min_volume_ratio > 0 &&
          ` on at least ${scan.min_volume_ratio}× the ${scan.volume_window}-day average volume`}
        ; a near setup closed at most {scan.near_pct}% below it.
        {ath && (
          <>
            {" "}
            <Link href="/simulator">Trade these in the simulator</Link>.
          </>
        )}
      </p>
      {scan.skipped.length > 0 && (
        <details className="card">
          <summary className="muted">{scan.skipped.length} stocks skipped</summary>
          <ul className="muted-sm">
            {Object.entries(SKIP_REASONS).map(([reason, text]) => {
              const tickers = scan.skipped.filter((s) => s.reason === reason);
              return tickers.length === 0 ? null : (
                <li key={reason}>
                  {text}: {tickers.map((s) => shortSymbol(s.ticker)).join(", ")}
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
