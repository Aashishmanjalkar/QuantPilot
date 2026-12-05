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
