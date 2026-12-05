import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { strategySchema } from "@quantpilot/shared";
import { afterEach, describe, expect, it } from "vitest";
import { createQuantClient, QuantError } from "../../src/quantClient";
import { sampleResult, validStrategy } from "../fakes";

let server: Server | undefined;
afterEach(async () => {
  await closeServer();
});

function closeServer(): Promise<void> {
  return new Promise((resolve) => {
    if (!server?.listening) return resolve();
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

let lastUrl: string | undefined;

function stub(status: number, body: unknown, delayMs = 0): Promise<string> {
  const s = createServer((req, res) => {
    lastUrl = req.url;
    setTimeout(() => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    }, delayMs);
  });
  server = s;
  return new Promise((resolve) =>
    s.listen(0, "127.0.0.1", () =>
      resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`),
    ),
  );
}

const strategy = strategySchema.parse(validStrategy);

describe("quant client", () => {
  it("returns a validated backtest result", async () => {
    const client = createQuantClient(await stub(200, sampleResult), 5000);
    await expect(client.backtest(strategy)).resolves.toEqual(sampleResult);
  });

  it("rejects a malformed success response (QP-STD-002)", async () => {
    const client = createQuantClient(await stub(200, { bars: "lots" }), 5000);
    await expect(client.backtest(strategy)).rejects.toMatchObject({
      code: "quant_bad_response",
      retryable: false,
    });
  });

  it("maps 4xx to a non-retryable error with the quant message", async () => {
    const client = createQuantClient(
      await stub(422, { error: { code: "no_data", message: "no price data for DEMO" } }),
      5000,
    );
    const err = await client.backtest(strategy).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(QuantError);
    expect(err).toMatchObject({
      status: 422,
      code: "no_data",
      message: "no price data for DEMO",
      retryable: false,
    });
  });

  it("maps 5xx to a retryable error", async () => {
    const client = createQuantClient(await stub(502, { nope: true }), 5000);
    await expect(client.backtest(strategy)).rejects.toMatchObject({ retryable: true });
  });

  it("maps a timeout to a retryable error", async () => {
    const client = createQuantClient(await stub(200, sampleResult, 500), 50);
    await expect(client.backtest(strategy)).rejects.toMatchObject({
      code: "quant_timeout",
      retryable: true,
    });
  });

  it("searches symbols with an encoded query and validates the results", async () => {
    const match = { symbol: "TATASTEEL.NS", name: "TATA STEEL", exchange: "NSE", type: "equity" };
    const client = createQuantClient(await stub(200, { results: [match] }), 5000);
    await expect(client.searchSymbols("tata steel", 5)).resolves.toEqual([match]);
    expect(lastUrl).toBe("/symbols/search?q=tata+steel&limit=5");
  });

  it("rejects a malformed symbol search response", async () => {
    const client = createQuantClient(await stub(200, { results: [{ symbol: 1 }] }), 5000);
    await expect(client.searchSymbols("tata", 5)).rejects.toMatchObject({
      code: "quant_bad_response",
    });
  });

  it("fetches bars for an encoded index ticker and validates them", async () => {
    const bar = { date: "2024-01-02", open: 1, high: 2, low: 0.5, close: 1.5, volume: 0 };
    const client = createQuantClient(
      await stub(200, { ticker: "^NSEI", data_source: "fixture", bars: [bar] }),
      5000,
    );
    await expect(client.getBars("^NSEI", "2024-01-01", "2024-01-31")).resolves.toEqual([bar]);
    expect(lastUrl).toBe("/bars?ticker=%5ENSEI&start=2024-01-01&end=2024-01-31");
  });

  it("keeps the quant error code when bars are missing", async () => {
    const client = createQuantClient(
      await stub(422, { error: { code: "no_data", message: "no price data for X" } }),
      5000,
    );
    await expect(client.getBars("X", "2024-01-01", "2024-01-31")).rejects.toMatchObject({
      status: 422,
      code: "no_data",
      retryable: false,
    });
  });

  it("rejects a malformed bars response", async () => {
    const client = createQuantClient(await stub(200, { bars: [{ date: "x" }] }), 5000);
    await expect(client.getBars("X", "2024-01-01", "2024-01-31")).rejects.toMatchObject({
      code: "quant_bad_response",
    });
  });
});
