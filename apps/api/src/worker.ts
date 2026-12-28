/**
 * Cloudflare entry point: the same Express app as server.ts, on D1 (SQLite), Cloudflare
 * Queues and the quant service in a Container. Only apps/web's Worker calls it, through a
 * service binding (docs/deployment.md). There is no WebSocket here: the results page polls.
 */
import { createServer } from "node:http";
import { Container, getContainer } from "@cloudflare/containers";
import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";
import { createAccountStore } from "./accounts";
import { createApp } from "./app";
import { LOST_JOB_MESSAGE, MAX_ATTEMPTS, PermanentJobError, processBacktest } from "./backtestJob";
import { googleRedirectUri, loadConfig } from "./config";
import { createGoogleAuth } from "./google";
import { createGoogleNews } from "./news";
import { createQuantClient } from "./quantClient";
import { createRunStore } from "./store";

interface Env {
  DB: D1Database;
  BACKTESTS: Queue<{ runId: string }>;
  QUANT: DurableObjectNamespace<QuantContainer>;
  WEB_URL: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Local `wrangler dev` only: reach a quant service by URL instead of the container. */
  QUANT_URL?: string;
}

const DEAD_LETTERS = "quantpilot-backtests-dead";

/** services/quant. It keeps running for a while after a request, so its bar cache helps. */
export class QuantContainer extends Container {
  override defaultPort = 8000;
  override sleepAfter = "15m";
  override envVars = {
    QUANT_DATA_PROVIDER: "yfinance",
    QUANT_CACHE_PATH: "/tmp/bars.db",
  };
}

const bindings = env as unknown as Env;
// The web Worker serves /api on its own origin, so both public addresses are the same.
const config = loadConfig({
  QUANT_URL: bindings.QUANT_URL ?? "http://quant",
  WEB_URL: bindings.WEB_URL,
  API_URL: bindings.WEB_URL,
  CORS_ORIGIN: bindings.WEB_URL,
  GOOGLE_CLIENT_ID: bindings.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: bindings.GOOGLE_CLIENT_SECRET,
});

const store = createRunStore(bindings.DB);
const quant = createQuantClient(
  config.QUANT_URL,
  config.QUANT_TIMEOUT_MS,
  bindings.QUANT_URL
    ? (request) => fetch(request)
    : (request) => getContainer(bindings.QUANT, "main").fetch(request),
);

const server = createServer(
  createApp({
    store,
    accounts: createAccountStore(bindings.DB),
    google:
      config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET
        ? createGoogleAuth({
            clientId: config.GOOGLE_CLIENT_ID,
            clientSecret: config.GOOGLE_CLIENT_SECRET,
            redirectUri: googleRedirectUri(config),
          })
        : null,
    webUrl: config.WEB_URL,
    // Set by Cloudflare's edge; clients cannot override it.
    clientIp: (req) => req.get("cf-connecting-ip") ?? "unknown",
    quant,
    news: createGoogleNews(),
    queue: {
      enqueue: async (runId) => {
        await bindings.BACKTESTS.send({ runId });
      },
    },
    corsOrigin: config.CORS_ORIGIN,
  }),
);
server.listen(8080);
const http = httpServerHandler({ port: 8080 });

export default {
  fetch: http.fetch,
  async queue(batch) {
    for (const message of batch.messages) {
      const { runId } = message.body;
      if (batch.queue === DEAD_LETTERS) {
        await store.failIfUnfinished(runId, LOST_JOB_MESSAGE);
        message.ack();
        continue;
      }
      try {
        await processBacktest(
          {
            runId,
            attempt: message.attempts,
            maxAttempts: MAX_ATTEMPTS,
            reportProgress: (p) => store.setProgress(runId, p),
          },
          { store, quant },
        );
        message.ack();
      } catch (err) {
        if (err instanceof PermanentJobError) message.ack();
        else message.retry({ delaySeconds: 2 });
      }
    }
  },
} satisfies ExportedHandler<Env, { runId: string }>;
