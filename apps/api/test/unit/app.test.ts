import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app";
import { QuantError } from "../../src/quantClient";
import { accountDeps, fakeNews, fakeQuant, memoryStore, validStrategy } from "../fakes";

function setup(
  overrides: Parameters<typeof fakeQuant>[0] = {},
  enqueueFails = false,
  news = fakeNews(),
) {
  const store = memoryStore();
  const enqueue = vi.fn(async (_runId: string) => {
    if (enqueueFails) throw new Error("redis down");
  });
  const app = createApp({
    ...accountDeps(),
    store,
    quant: fakeQuant(overrides),
    news,
    queue: { enqueue },
    corsOrigin: "http://localhost:3000",
    now: () => new Date("2026-03-31T10:00:00Z"),
  });
  return { app, store, enqueue };
}

describe("POST /api/backtests", () => {
  it("stores a queued run with schema defaults and enqueues it", async () => {
    const { app, store, enqueue } = setup();
    const res = await request(app).post("/api/backtests").send({ strategy: validStrategy });
    expect(res.status).toBe(202);
    expect(res.body.status).toBe("queued");
    expect(res.headers.location).toBe(`/api/backtests/${res.body.id}`);
    expect(res.body.strategy.costs).toEqual({ commission_bps: 5, slippage_bps: 5 });
    expect(enqueue).toHaveBeenCalledWith(res.body.id);
    expect(store.runs.size).toBe(1);
  });

  it("rejects a structurally invalid strategy with field paths and stores nothing", async () => {
    const { app, store, enqueue } = setup();
    const res = await request(app)
      .post("/api/backtests")
      .send({ strategy: { ...validStrategy, entry: { period: 1, operator: "sideways" } } });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("validation_error");
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(
      expect.arrayContaining(["strategy.entry.period", "strategy.entry.operator"]),
    );
    expect(store.runs.size).toBe(0);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("accepts an optional stop loss and reports its field path when invalid", async () => {
    const { app } = setup();
    const ok = await request(app)
      .post("/api/backtests")
      .send({ strategy: { ...validStrategy, stop_loss: { pct: 5 } } });
    expect(ok.status).toBe(202);
    expect(ok.body.strategy.stop_loss).toEqual({ kind: "percent_below_entry", pct: 5 });

    const bad = await request(app)
      .post("/api/backtests")
      .send({ strategy: { ...validStrategy, stop_loss: { pct: 60 } } });
    expect(bad.status).toBe(422);
    const paths = bad.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(["strategy.stop_loss.pct"]);
  });

  it("accepts a breakout strategy", async () => {
    const { app } = setup();
    const breakout = {
      ...validStrategy,
      entry: { indicator: "breakout", lookback: 20, direction: "up" },
      exit: { indicator: "breakout", lookback: 10, direction: "down" },
    };
    const res = await request(app).post("/api/backtests").send({ strategy: breakout });
    expect(res.status).toBe(202);
    expect(res.body.strategy.entry).toEqual(breakout.entry);
  });

  it("reports field paths of the breakout condition the input meant", async () => {
    const { app } = setup();
    const res = await request(app)
      .post("/api/backtests")
      .send({
        strategy: {
          ...validStrategy,
          entry: { indicator: "breakout", lookback: 1, direction: "sideways" },
        },
      });
    expect(res.status).toBe(422);
    const paths = res.body.error.details.map((d: { path: string }) => d.path).sort();
    expect(paths).toEqual(["strategy.entry.direction", "strategy.entry.lookback"]);
  });

  it("passes on semantic validation errors from the quant service", async () => {
    const { app, store } = setup({
      validate: async () => {
        throw new QuantError("Strategy is invalid", 422, "validation_error", false, [
          { path: "", message: "Value error, end_date must be after start_date" },
        ]);
      },
    });
    const res = await request(app).post("/api/backtests").send({ strategy: validStrategy });
    expect(res.status).toBe(422);
    expect(res.body.error.details[0]).toEqual({
      path: "strategy",
      message: "Value error, end_date must be after start_date",
    });
    expect(store.runs.size).toBe(0);
  });

  it("returns 503 when the quant service cannot validate", async () => {
    const { app } = setup({
      validate: async () => {
        throw new QuantError("Quant service is unavailable", null, "quant_unavailable", true);
      },
    });
    const res = await request(app).post("/api/backtests").send({ strategy: validStrategy });
    expect(res.status).toBe(503);
  });

  it("marks the run failed and returns 503 when enqueueing fails", async () => {
    const { app, store } = setup({}, true);
    const res = await request(app).post("/api/backtests").send({ strategy: validStrategy });
    expect(res.status).toBe(503);
    expect([...store.runs.values()][0]?.status).toBe("failed");
  });

  it("rejects malformed JSON with 400", async () => {
    const { app } = setup();
    const res = await request(app)
      .post("/api/backtests")
      .set("content-type", "application/json")
      .send("{bad");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("bad_request");
  });
});

describe("GET /api/backtests/:id", () => {
  it("returns a stored run", async () => {
    const { app } = setup();
    const created = await request(app).post("/api/backtests").send({ strategy: validStrategy });
    const res = await request(app).get(`/api/backtests/${created.body.id}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(created.body.id);
  });

  it("returns 404 for an unknown run", async () => {
    const { app } = setup();
    const res = await request(app).get("/api/backtests/00000000-0000-0000-0000-000000000000");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("not_found");
  });
});

describe("GET /api/symbols", () => {
  const match = { symbol: "TATASTEEL.NS", name: "TATA STEEL", exchange: "NSE", type: "equity" };

  it("returns matches from the quant service for a trimmed query", async () => {
    const searchSymbols = vi.fn(async () => [match]);
    const { app } = setup({ searchSymbols });
    const res = await request(app).get("/api/symbols").query({ q: "  tata ", limit: "5" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ results: [match] });
    expect(searchSymbols).toHaveBeenCalledWith("tata", 5);
  });

  it.each([{}, { q: "   " }, { q: "x".repeat(51) }, { q: "a", limit: "99" }])(
    "rejects an invalid query %o",
    async (query) => {
      const { app } = setup();
      const res = await request(app).get("/api/symbols").query(query);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("validation_error");
    },
  );

  it("returns 503 when the quant service search fails", async () => {
    const { app } = setup({
      searchSymbols: async () => {
        throw new QuantError("symbol search failed", 502, "data_provider_error", true);
      },
    });
    const res = await request(app).get("/api/symbols").query({ q: "tata" });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("search_unavailable");
  });
});

describe("GET /api/market/bars", () => {
  const bar = { date: "2026-03-30", open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 };

  it("returns bars for the range ending today, upper-casing the symbol", async () => {
    const getBars = vi.fn(async () => [bar]);
    const { app } = setup({ getBars });
    const res = await request(app)
      .get("/api/market/bars")
      .query({ symbol: " ^nsei ", range: "1M" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      symbol: "^NSEI",
      range: "1M",
      start: "2026-02-28",
      end: "2026-03-31",
      bars: [bar],
    });
    expect(res.headers["cache-control"]).toBe("public, max-age=300");
    expect(getBars).toHaveBeenCalledWith("^NSEI", "2026-02-28", "2026-03-31");
  });

  it("defaults to one year", async () => {
    const getBars = vi.fn(async () => []);
    const { app } = setup({ getBars });
    const res = await request(app).get("/api/market/bars").query({ symbol: "TCS.NS" });
    expect(res.status).toBe(200);
    expect(getBars).toHaveBeenCalledWith("TCS.NS", "2025-03-31", "2026-03-31");
  });

  it.each([{}, { symbol: "" }, { symbol: "a b" }, { symbol: "^^X" }, { symbol: "X", range: "2Y" }])(
    "rejects an invalid query %o",
    async (query) => {
      const getBars = vi.fn(async () => []);
      const { app } = setup({ getBars });
      const res = await request(app).get("/api/market/bars").query(query);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("validation_error");
      expect(getBars).not.toHaveBeenCalled();
    },
  );

  it("returns 404 when the provider has no data for the symbol", async () => {
    const { app } = setup({
      getBars: async () => {
        throw new QuantError("no price data for NOSUCH", 422, "no_data", false);
      },
    });
    const res = await request(app).get("/api/market/bars").query({ symbol: "NOSUCH" });
    expect(res.status).toBe(404);
    expect(res.body.error).toEqual({
      code: "no_data",
      message: "No price data for NOSUCH in this range",
    });
  });

  it("returns 503 when market data is unavailable", async () => {
    const { app } = setup({
      getBars: async () => {
        throw new QuantError("Quant service is unavailable", null, "quant_unavailable", true);
      },
    });
    const res = await request(app).get("/api/market/bars").query({ symbol: "TCS.NS" });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("market_data_unavailable");
  });
});

describe("GET /api/market/history", () => {
  const bar = { date: "2021-06-01", open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 };

  it("returns bars between the explicit dates", async () => {
    const getBars = vi.fn(async () => [bar]);
    const { app } = setup({ getBars });
    const res = await request(app)
      .get("/api/market/history")
      .query({ symbol: "tcs.ns", start: "2021-01-01", end: "2021-12-31" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      symbol: "TCS.NS",
      start: "2021-01-01",
      end: "2021-12-31",
      bars: [bar],
    });
    expect(getBars).toHaveBeenCalledWith("TCS.NS", "2021-01-01", "2021-12-31");
  });

  it.each([
    { symbol: "TCS.NS", start: "2021-01-01" },
    { symbol: "TCS.NS", start: "2021-02-30x", end: "2021-03-01" },
    { symbol: "TCS.NS", start: "2021-06-01", end: "2021-05-31" },
    { symbol: "TCS.NS", start: "1990-01-01", end: "2021-01-01" },
    { symbol: "a b", start: "2021-01-01", end: "2021-02-01" },
  ])("rejects an invalid query %o", async (query) => {
    const getBars = vi.fn(async () => []);
    const { app } = setup({ getBars });
    const res = await request(app).get("/api/market/history").query(query);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("validation_error");
    expect(getBars).not.toHaveBeenCalled();
  });

  it("returns 404 when there is no data and 503 when the provider fails", async () => {
    const query = { symbol: "NOSUCH", start: "2021-01-01", end: "2021-02-01" };
    const missing = setup({
      getBars: async () => {
        throw new QuantError("no price data", 422, "no_data", false);
      },
    });
    expect((await request(missing.app).get("/api/market/history").query(query)).status).toBe(404);
    const down = setup({
      getBars: async () => {
        throw new QuantError("down", null, "quant_unavailable", true);
      },
    });
    const res = await request(down.app).get("/api/market/history").query(query);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("market_data_unavailable");
  });
});

describe("GET /api/scans/breakout", () => {
  it("passes defaults to quant and returns the scan", async () => {
    const { app } = setup();
    const res = await request(app).get("/api/scans/breakout").query({ asOf: "2021-06-01" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      mode: "range",
      universe: "nifty200",
      as_of: "2021-06-01",
      lookback: 20,
      near_pct: 3,
      min_volume_ratio: 1.5,
    });
    expect(res.headers["cache-control"]).toBe("public, max-age=300");
  });

  it("passes the Nifty 500 universe to quant", async () => {
    const scanBreakout = vi.fn(fakeQuant().scanBreakout);
    const { app } = setup({ scanBreakout });
    const res = await request(app)
      .get("/api/scans/breakout")
      .query({ asOf: "2021-06-01", universe: "nifty500" });
    expect(res.status).toBe(200);
    expect(scanBreakout).toHaveBeenCalledWith(expect.objectContaining({ universe: "nifty500" }));
    expect(res.body).toMatchObject({ universe: "nifty500", universe_name: "Nifty 500" });
  });

  it("passes the all-time-high mode to quant", async () => {
    const scanBreakout = vi.fn(fakeQuant().scanBreakout);
    const { app } = setup({ scanBreakout });
    const res = await request(app)
      .get("/api/scans/breakout")
      .query({ asOf: "2021-06-01", mode: "ath" });
    expect(res.status).toBe(200);
    expect(scanBreakout).toHaveBeenCalledWith(expect.objectContaining({ mode: "ath" }));
    expect(res.body.mode).toBe("ath");
  });

  it("coerces numeric parameters", async () => {
    const { app } = setup();
    const res = await request(app)
      .get("/api/scans/breakout")
      .query({ asOf: "2021-06-01", lookback: "55", nearPct: "5", minVolumeRatio: "0" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ lookback: 55, near_pct: 5, min_volume_ratio: 0 });
  });

  it.each([
    {},
    { asOf: "June 2021" },
    { asOf: "2021-13-45" },
    { asOf: "2021-06-01", universe: "sp500" },
    { asOf: "2021-06-01", lookback: "1" },
    { asOf: "2021-06-01", nearPct: "-1" },
    { asOf: "2021-06-01", minVolumeRatio: "x" },
    { asOf: "2021-06-01", mode: "weekly" },
  ])("rejects an invalid query %o", async (query) => {
    const scanBreakout = vi.fn();
    const { app } = setup({ scanBreakout });
    const res = await request(app).get("/api/scans/breakout").query(query);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("validation_error");
    expect(scanBreakout).not.toHaveBeenCalled();
  });

  it("relays quant's date validation message", async () => {
    const { app } = setup({
      scanBreakout: async () => {
        throw new QuantError("as_of must not be in the future", 422, "validation_error", false);
      },
    });
    const res = await request(app).get("/api/scans/breakout").query({ asOf: "2030-01-01" });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toBe("as_of must not be in the future");
  });

  it("returns 503 when the scan fails upstream", async () => {
    const { app } = setup({
      scanBreakout: async () => {
        throw new QuantError(
          "market data provider request failed",
          502,
          "data_provider_error",
          true,
        );
      },
    });
    const res = await request(app).get("/api/scans/breakout").query({ asOf: "2021-06-01" });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("scan_unavailable");
  });
});

describe("GET /api/market/news", () => {
  it("returns the provider's headlines", async () => {
    const items = [
      {
        title: "Nifty ends higher",
        url: "https://news.google.com/rss/articles/a",
        source: "Mint",
        publishedAt: "2026-03-31T09:00:00.000Z",
      },
    ];
    const { app } = setup({}, false, fakeNews(items));
    const res = await request(app).get("/api/market/news");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items });
    expect(res.headers["cache-control"]).toBe("public, max-age=300");
  });

  it("answers 503 when the feed cannot be read", async () => {
    const news = {
      latest: async () => {
        throw new Error("feed down");
      },
    };
    const { app } = setup({}, false, news);
    const res = await request(app).get("/api/market/news");
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("news_unavailable");
  });
});
