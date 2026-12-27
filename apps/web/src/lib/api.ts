import { backtestResultSchema, strategySchema, type StrategyInput } from "@quantpilot/shared";
import { z } from "zod";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

// QP-STD-002: API responses are validated before the UI trusts them.
export const runSchema = z.object({
  id: z.string(),
  status: z.enum(["queued", "running", "completed", "failed"]),
  progress: z.number(),
  strategy: strategySchema,
  result: backtestResultSchema.nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Run = z.infer<typeof runSchema>;

const errorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof errorSchema>["error"];

export class ApiError extends Error {
  constructor(readonly body: ApiErrorBody) {
    super(body.message);
  }
}

async function parseResponse<T extends z.ZodTypeAny>(
  res: Response,
  schema: T,
): Promise<z.output<T>> {
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = errorSchema.safeParse(json);
    throw new ApiError(
      err.success
        ? err.data.error
        : { code: "http_error", message: `Request failed (${res.status})` },
    );
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiError({ code: "bad_response", message: "Unexpected response from the server" });
  }
  return parsed.data;
}

export async function createBacktest(strategy: StrategyInput): Promise<Run> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/backtests`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ strategy }),
    });
  } catch {
    throw new ApiError({ code: "network_error", message: "Cannot reach the QuantPilot API" });
  }
  return parseResponse(res, runSchema);
}

export async function getBacktest(id: string): Promise<Run> {
  const res = await fetch(`${API_URL}/api/backtests/${encodeURIComponent(id)}`, {
    cache: "no-store",
  });
  return parseResponse(res, runSchema);
}

export const symbolMatchSchema = z.object({
  symbol: z.string(),
  name: z.string(),
  exchange: z.string(),
  type: z.string(),
});
export type SymbolMatch = z.infer<typeof symbolMatchSchema>;
const symbolSearchSchema = z.object({ results: z.array(symbolMatchSchema) });

/** Instruments whose ticker or company name matches `query`, best match first. */
export async function searchSymbols(query: string, signal?: AbortSignal): Promise<SymbolMatch[]> {
  const url = new URL(`${API_URL}/api/symbols`);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", "10");
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError({ code: "network_error", message: "Cannot reach the QuantPilot API" });
  }
  return (await parseResponse(res, symbolSearchSchema)).results;
}

export const CHART_RANGES = ["1M", "3M", "6M", "1Y", "5Y"] as const;
export type ChartRange = (typeof CHART_RANGES)[number];

const marketBarSchema = z.object({
  date: z.string(),
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
  volume: z.number(),
});
export type MarketBar = z.infer<typeof marketBarSchema>;
const marketBarsSchema = z.object({
  symbol: z.string(),
  range: z.enum(CHART_RANGES),
  start: z.string(),
  end: z.string(),
  bars: z.array(marketBarSchema),
});
export type MarketBars = z.infer<typeof marketBarsSchema>;

/** Daily bars for `symbol` over the chart range ending today. */
export async function getMarketBars(
  symbol: string,
  range: ChartRange,
  signal?: AbortSignal,
): Promise<MarketBars> {
  const url = new URL(`${API_URL}/api/market/bars`);
  url.searchParams.set("symbol", symbol);
  url.searchParams.set("range", range);
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError({ code: "network_error", message: "Cannot reach the QuantPilot API" });
  }
  return parseResponse(res, marketBarsSchema);
}

const scanRowSchema = z.object({
  ticker: z.string(),
  date: z.string(),
  close: z.number(),
  /** Close vs the previous trading day's close, percent. */
  change_pct: z.number(),
  resistance: z.number(),
  support: z.number(),
  distance_pct: z.number(),
  channel_pct: z.number(),
  volume_ratio: z.number().nullable(),
});
export type ScanRow = z.infer<typeof scanRowSchema>;
export const SCAN_MODES = {
  ath: { name: "All-time high", short: "ATH" },
  range: { name: "Range breakout", short: "Range" },
} as const;
export type ScanMode = keyof typeof SCAN_MODES;

export function isScanMode(value: unknown): value is ScanMode {
  return typeof value === "string" && Object.hasOwn(SCAN_MODES, value);
}

const breakoutScanSchema = z.object({
  mode: z.enum(["range", "ath"]),
  universe: z.string(),
  universe_name: z.string(),
  as_of: z.string(),
  lookback: z.number(),
  near_pct: z.number(),
  min_volume_ratio: z.number(),
  volume_window: z.number(),
  data_source: z.string(),
  scanned: z.number(),
  broke_out: z.array(scanRowSchema),
  near: z.array(scanRowSchema),
  skipped: z.array(z.object({ ticker: z.string(), reason: z.string() })),
});
export type BreakoutScan = z.infer<typeof breakoutScanSchema>;

/** Universes the scanner offers; keys match `apps/api` SCAN_UNIVERSES. */
export const SCAN_UNIVERSES = {
  nifty200: { name: "Nifty 200", size: 200 },
  nifty500: { name: "Nifty 500", size: 500 },
} as const;
export type ScanUniverse = keyof typeof SCAN_UNIVERSES;

export function isScanUniverse(value: unknown): value is ScanUniverse {
  return typeof value === "string" && Object.hasOwn(SCAN_UNIVERSES, value);
}

export interface BreakoutScanParams {
  mode: ScanMode;
  universe: ScanUniverse;
  asOf: string;
  lookback: string;
  nearPct: string;
  minVolumeRatio: string;
}

/** Stocks of a universe that broke out, or sat just below resistance, as of a past date. */
export async function scanBreakouts(
  params: BreakoutScanParams,
  signal?: AbortSignal,
): Promise<BreakoutScan> {
  const url = new URL(`${API_URL}/api/scans/breakout`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value.trim());
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError({ code: "network_error", message: "Cannot reach the QuantPilot API" });
  }
  return parseResponse(res, breakoutScanSchema);
}

const marketHistorySchema = z.object({
  symbol: z.string(),
  start: z.string(),
  end: z.string(),
  bars: z.array(marketBarSchema),
});

/** Daily bars for `symbol` with start <= date <= end (YYYY-MM-DD), ascending. */
export async function getMarketHistory(
  symbol: string,
  start: string,
  end: string,
  signal?: AbortSignal,
): Promise<MarketBar[]> {
  const url = new URL(`${API_URL}/api/market/history`);
  url.searchParams.set("symbol", symbol);
  url.searchParams.set("start", start);
  url.searchParams.set("end", end);
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError({ code: "network_error", message: "Cannot reach the QuantPilot API" });
  }
  return (await parseResponse(res, marketHistorySchema)).bars;
}

const socketMessage = z.object({ type: z.literal("run"), run: runSchema });

/** Subscribes to run updates. Returns an unsubscribe function. */
export function watchBacktest(
  id: string,
  onRun: (run: Run) => void,
  onClose: (cleanEnd: boolean) => void,
): () => void {
  const url = `${API_URL.replace(/^http/, "ws")}/ws?runId=${encodeURIComponent(id)}`;
  const ws = new WebSocket(url);
  let terminal = false;
  ws.onmessage = (event) => {
    let data: unknown = null;
    try {
      data = JSON.parse(String(event.data));
    } catch {
      // handled below as an invalid message
    }
    const parsed = socketMessage.safeParse(data);
    if (!parsed.success) {
      // Unexpected shape: close (unclean) so the caller falls back to the HTTP read,
      // which reports the problem instead of waiting forever.
      ws.close();
      return;
    }
    const run = parsed.data.run;
    if (run.status === "completed" || run.status === "failed") terminal = true;
    onRun(run);
  };
  ws.onclose = () => onClose(terminal);
  return () => ws.close();
}
