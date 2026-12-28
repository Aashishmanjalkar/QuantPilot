import { strategySchema } from "@quantpilot/shared";
import cors from "cors";
import express, { type Express } from "express";
import { z } from "zod";
import { currentUser, registerAccountRoutes, type AccountDeps } from "./accountRoutes";
import type { Enqueuer } from "./backtestJob";
import { errorHandler, HttpError, zodDetails } from "./errors";
import { breakoutScanQuery, marketBarsQuery, marketHistoryQuery, rangeDates } from "./market";
import type { NewsProvider } from "./news";
import { QuantError, type QuantClient } from "./quantClient";

export interface AppDeps extends AccountDeps {
  quant: QuantClient;
  news: NewsProvider;
  queue: Enqueuer;
  /** Origins whose pages may call the API with the session cookie. */
  corsOrigin: string | string[];
  /** Clock for chart ranges; injectable for tests. */
  now?: () => Date;
}

const createBody = z.object({ strategy: z.unknown() }).strict();
const symbolQuery = z.object({
  q: z.string().trim().min(1).max(50),
  limit: z.coerce.number().int().min(1).max(25).default(10),
});

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors({ origin: deps.corsOrigin, credentials: true }));
  // Browsers send Origin on every cross-site write, so a foreign page cannot use the cookie.
  const origins = new Set([deps.corsOrigin].flat());
  app.use((req, _res, next) => {
    const { origin } = req.headers;
    if (origin && !["GET", "HEAD"].includes(req.method) && !origins.has(origin)) {
      throw new HttpError(403, "forbidden_origin", "Requests from this site are not allowed");
    }
    next();
  });
  // Wallets hold years of daily history; the cap keeps a row under D1's 2 MB limit.
  app.use("/api/me/wallets", express.json({ limit: "1800kb" }));
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  registerAccountRoutes(app, deps);

  app.post("/api/backtests", async (req, res) => {
    // QP-STD-002: structural validation with the generated schema...
    const body = createBody.safeParse(req.body);
    if (!body.success) {
      throw new HttpError(422, "validation_error", "Request is invalid", zodDetails(body.error));
    }
    const shape = strategySchema.safeParse(body.data.strategy);
    if (!shape.success) {
      throw new HttpError(422, "validation_error", "Strategy is invalid", prefix(shape.error));
    }
    // ...then semantic validation by the schema owner (ADR-0002), e.g. date order.
    let strategy;
    try {
      strategy = await deps.quant.validate(shape.data);
    } catch (err) {
      if (err instanceof QuantError && err.status === 422) {
        throw new HttpError(422, "validation_error", err.message, prefixDetails(err.details));
      }
      throw new HttpError(503, "quant_unavailable", "Strategy validation is unavailable");
    }

    const user = await currentUser(req, deps.accounts);
    const run = await deps.store.createRun(strategy, user?.id ?? null);
    try {
      await deps.queue.enqueue(run.id);
    } catch {
      await deps.store.markFailed(run.id, "Could not queue the backtest");
      throw new HttpError(503, "queue_unavailable", "Could not queue the backtest");
    }
    res.status(202).location(`/api/backtests/${run.id}`).json(run);
  });

  app.get("/api/symbols", async (req, res) => {
    const query = symbolQuery.safeParse(req.query);
    if (!query.success) {
      throw new HttpError(422, "validation_error", "Query is invalid", zodDetails(query.error));
    }
    let results;
    try {
      results = await deps.quant.searchSymbols(query.data.q, query.data.limit);
    } catch {
      throw new HttpError(503, "search_unavailable", "Symbol search is unavailable");
    }
    res.set("cache-control", "public, max-age=300").json({ results });
  });

  app.get("/api/market/bars", async (req, res) => {
    const query = marketBarsQuery.safeParse(req.query);
    if (!query.success) {
      throw new HttpError(422, "validation_error", "Query is invalid", zodDetails(query.error));
    }
    const { symbol, range } = query.data;
    const { start, end } = rangeDates(range, (deps.now ?? (() => new Date()))());
    let bars;
    try {
      bars = await deps.quant.getBars(symbol, start, end);
    } catch (err) {
      if (err instanceof QuantError && err.code === "no_data") {
        throw new HttpError(404, "no_data", `No price data for ${symbol} in this range`);
      }
      throw new HttpError(503, "market_data_unavailable", "Market data is unavailable");
    }
    res.set("cache-control", "public, max-age=300").json({ symbol, range, start, end, bars });
  });

  app.get("/api/market/history", async (req, res) => {
    const query = marketHistoryQuery.safeParse(req.query);
    if (!query.success) {
      throw new HttpError(422, "validation_error", "Query is invalid", zodDetails(query.error));
    }
    const { symbol, start, end } = query.data;
    let bars;
    try {
      bars = await deps.quant.getBars(symbol, start, end);
    } catch (err) {
      if (err instanceof QuantError && err.code === "no_data") {
        throw new HttpError(404, "no_data", `No price data for ${symbol} in this range`);
      }
      throw new HttpError(503, "market_data_unavailable", "Market data is unavailable");
    }
    res.set("cache-control", "public, max-age=300").json({ symbol, start, end, bars });
  });

  app.get("/api/market/news", async (_req, res) => {
    let items;
    try {
      items = await deps.news.latest();
    } catch {
      throw new HttpError(503, "news_unavailable", "Market news is unavailable");
    }
    res.set("cache-control", "public, max-age=300").json({ items });
  });

  app.get("/api/scans/breakout", async (req, res) => {
    const query = breakoutScanQuery.safeParse(req.query);
    if (!query.success) {
      throw new HttpError(422, "validation_error", "Query is invalid", zodDetails(query.error));
    }
    let scan;
    try {
      scan = await deps.quant.scanBreakout(query.data);
    } catch (err) {
      // Quant rejects dates in the future or before 2000 with a readable message.
      if (err instanceof QuantError && err.status === 422) {
        throw new HttpError(422, "validation_error", err.message, err.details);
      }
      throw new HttpError(503, "scan_unavailable", "The breakout scan is unavailable");
    }
    res.set("cache-control", "public, max-age=300").json(scan);
  });

  app.get("/api/backtests/:id", async (req, res) => {
    const run = await deps.store.getRun(req.params.id);
    if (!run) throw new HttpError(404, "not_found", "Backtest not found");
    res.json(run);
  });

  app.use((_req, _res, next) => next(new HttpError(404, "not_found", "Route not found")));
  app.use(errorHandler);
  return app;
}

function prefix(error: z.ZodError) {
  return zodDetails(error).map((d) => ({ ...d, path: d.path ? `strategy.${d.path}` : "strategy" }));
}

function prefixDetails(details: { path: string; message: string }[] | undefined) {
  return details?.map((d) => ({ ...d, path: d.path ? `strategy.${d.path}` : "strategy" }));
}
