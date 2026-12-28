import {
  backtestResultSchema,
  strategySchema,
  type BacktestResult,
  type Strategy,
} from "@quantpilot/shared";
import { z } from "zod";
import type { ErrorDetail } from "./errors";

const quantErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
});

/** A failure talking to services/quant. `retryable` is false for caller-input errors. */
export class QuantError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: string,
    readonly retryable: boolean,
    readonly details?: ErrorDetail[],
  ) {
    super(message);
  }
}

export const symbolMatchSchema = z.object({
  symbol: z.string(),
  name: z.string(),
  exchange: z.string(),
  type: z.string(),
});
export type SymbolMatch = z.infer<typeof symbolMatchSchema>;
const symbolSearchSchema = z.object({ results: z.array(symbolMatchSchema) });

export const priceBarSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
  volume: z.number(),
});
export type PriceBar = z.infer<typeof priceBarSchema>;
const priceHistorySchema = z.object({
  ticker: z.string(),
  data_source: z.string(),
  bars: z.array(priceBarSchema),
});

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const scanRowSchema = z.object({
  ticker: z.string(),
  date: isoDate,
  close: z.number(),
  change_pct: z.number(),
  resistance: z.number(),
  support: z.number(),
  distance_pct: z.number(),
  channel_pct: z.number(),
  volume_ratio: z.number().nullable(),
});
export const breakoutScanSchema = z.object({
  mode: z.enum(["range", "ath"]),
  universe: z.string(),
  universe_name: z.string(),
  as_of: isoDate,
  lookback: z.number().int(),
  near_pct: z.number(),
  min_volume_ratio: z.number(),
  volume_window: z.number().int(),
  data_source: z.string(),
  scanned: z.number().int(),
  broke_out: z.array(scanRowSchema),
  near: z.array(scanRowSchema),
  skipped: z.array(z.object({ ticker: z.string(), reason: z.string() })),
});
export type BreakoutScan = z.infer<typeof breakoutScanSchema>;

export interface BreakoutScanParams {
  mode: "range" | "ath";
  universe: string;
  asOf: string;
  lookback: number;
  nearPct: number;
  minVolumeRatio: number;
}

/** A scan fetches up to ~500 tickers; the first run of a date is slow until bars are cached. */
const SCAN_TIMEOUT_MS = 300_000;

export interface QuantClient {
  validate(strategy: unknown): Promise<Strategy>;
  backtest(strategy: Strategy): Promise<BacktestResult>;
  searchSymbols(query: string, limit: number): Promise<SymbolMatch[]>;
  /** Daily bars with start <= date <= end (YYYY-MM-DD), ascending. */
  getBars(ticker: string, start: string, end: string): Promise<PriceBar[]>;
  /** Breakouts and near-breakouts across a universe as of a date. */
  scanBreakout(params: BreakoutScanParams): Promise<BreakoutScan>;
}

export function createQuantClient(
  baseUrl: string,
  timeoutMs: number,
  /** On Cloudflare, requests go to the container binding instead of the network. */
  fetchFn: (request: Request) => Promise<Response> = fetch,
): QuantClient {
  async function request(url: URL, init: RequestInit, timeout: number): Promise<unknown> {
    let res: Response;
    try {
      res = await fetchFn(new Request(url, { ...init, signal: AbortSignal.timeout(timeout) }));
    } catch (err) {
      const timedOut = err instanceof Error && err.name === "TimeoutError";
      throw new QuantError(
        timedOut ? "Quant service timed out" : "Quant service is unavailable",
        null,
        timedOut ? "quant_timeout" : "quant_unavailable",
        true,
      );
    }
    const json: unknown = await res.json().catch(() => null);
    if (res.ok) return json;

    // QP-STD-002: quant responses are external input too.
    const parsed = quantErrorSchema.safeParse(json);
    const message = parsed.success
      ? parsed.data.error.message
      : `Quant service error ${res.status}`;
    const code = parsed.success ? parsed.data.error.code : "quant_error";
    const retryable = res.status >= 500 || res.status === 429;
    throw new QuantError(message, res.status, code, retryable, parsed.data?.error.details);
  }

  function post(path: string, body: unknown, timeout: number): Promise<unknown> {
    return request(
      new URL(path, baseUrl),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      timeout,
    );
  }

  return {
    async validate(strategy) {
      const json = await post("/strategies/validate", strategy, Math.min(timeoutMs, 10_000));
      return parseOrThrow(strategySchema, json, "strategy");
    },
    async backtest(strategy) {
      const json = await post("/backtest", { strategy }, timeoutMs);
      return parseOrThrow(backtestResultSchema, json, "backtest result");
    },
    async searchSymbols(query, limit) {
      const url = new URL("/symbols/search", baseUrl);
      url.searchParams.set("q", query);
      url.searchParams.set("limit", String(limit));
      const json = await request(url, { method: "GET" }, Math.min(timeoutMs, 15_000));
      return parseOrThrow(symbolSearchSchema, json, "symbol search").results;
    },
    async getBars(ticker, start, end) {
      const url = new URL("/bars", baseUrl);
      url.searchParams.set("ticker", ticker);
      url.searchParams.set("start", start);
      url.searchParams.set("end", end);
      const json = await request(url, { method: "GET" }, Math.min(timeoutMs, 20_000));
      return parseOrThrow(priceHistorySchema, json, "price history").bars;
    },
    async scanBreakout(p) {
      const url = new URL("/scan/breakout", baseUrl);
      url.searchParams.set("mode", p.mode);
      url.searchParams.set("universe", p.universe);
      url.searchParams.set("as_of", p.asOf);
      url.searchParams.set("lookback", String(p.lookback));
      url.searchParams.set("near_pct", String(p.nearPct));
      url.searchParams.set("min_volume_ratio", String(p.minVolumeRatio));
      const json = await request(url, { method: "GET" }, Math.max(timeoutMs, SCAN_TIMEOUT_MS));
      return parseOrThrow(breakoutScanSchema, json, "breakout scan");
    },
  };
}

function parseOrThrow<T extends z.ZodTypeAny>(schema: T, json: unknown, what: string): z.output<T> {
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new QuantError(
      `Quant service returned an invalid ${what}`,
      200,
      "quant_bad_response",
      false,
    );
  }
  return parsed.data;
}
