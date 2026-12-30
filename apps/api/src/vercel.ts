/**
 * Vercel entry point: the same Express app as server.ts, on Turso, with backtests run after
 * the response (waitUntil) and the quant service as a private service of the same project
 * (vercel.json, docs/deployment-vercel.md). No WebSocket: the results page polls.
 */
import { createClient } from "@libsql/client/web";
import { waitUntil } from "@vercel/functions";
import express from "express";
import { createAccountStore } from "./accounts";
import { createApp } from "./app";
import { googleRedirectUri, loadConfig } from "./config";
import { createGoogleAuth } from "./google";
import { createGoogleNews } from "./news";
import { createQuantClient } from "./quantClient";
import { createRunStore } from "./store";
import { createTursoDatabase } from "./turso";
import { createBackgroundQueue, expireStaleRuns, vercelEnv } from "./vercelRuntime";

const config = loadConfig(vercelEnv(process.env));
const tursoUrl = process.env.TURSO_DATABASE_URL;
if (!tursoUrl) throw new Error("Invalid environment configuration: TURSO_DATABASE_URL");
const db = createTursoDatabase(
  createClient({ url: tursoUrl, authToken: process.env.TURSO_AUTH_TOKEN }),
);
const store = expireStaleRuns(createRunStore(db));
const quant = createQuantClient(config.QUANT_URL, config.QUANT_TIMEOUT_MS);

const app = express();
app.disable("x-powered-by");
app.use(
  createApp({
    store,
    accounts: createAccountStore(db),
    google:
      config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET
        ? createGoogleAuth({
            clientId: config.GOOGLE_CLIENT_ID,
            clientSecret: config.GOOGLE_CLIENT_SECRET,
            redirectUri: googleRedirectUri(config),
          })
        : null,
    webUrl: config.WEB_URL,
    // Set by Vercel's edge, which overwrites whatever the client sent.
    clientIp: (req) => req.get("x-real-ip") ?? "unknown",
    quant,
    news: createGoogleNews(),
    queue: createBackgroundQueue({ store, quant }, waitUntil),
    corsOrigin: config.CORS_ORIGIN,
  }),
);

export default app;
