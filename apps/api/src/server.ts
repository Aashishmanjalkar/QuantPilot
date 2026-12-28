import { createServer } from "node:http";
import { createAccountStore } from "./accounts";
import { createApp } from "./app";
import { googleRedirectUri, loadConfig } from "./config";
import { createGoogleAuth } from "./google";
import { createLocalQueue } from "./localQueue";
import { createGoogleNews } from "./news";
import { createQuantClient } from "./quantClient";
import { openSqlite } from "./sqlite";
import { createRunStore } from "./store";
import { attachRunSocket } from "./ws";

// Entry point for local use and Docker. On Cloudflare, worker.ts takes this file's place.
const config = loadConfig();
const db = openSqlite(config.DATABASE_PATH);
const store = createRunStore(db);
const quant = createQuantClient(config.QUANT_URL, config.QUANT_TIMEOUT_MS);
const queue = createLocalQueue({ store, quant });

const server = createServer(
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
    quant,
    news: createGoogleNews(),
    queue,
    corsOrigin: config.CORS_ORIGIN,
  }),
);
const wss = attachRunSocket(server, { store, events: queue });

server.on("error", (err) => {
  console.error(`http server error: ${err.name}: ${err.message}`);
  process.exit(1);
});
server.listen(config.PORT, () => {
  console.log(`api listening on :${config.PORT}`);
  void queue.resume();
});

function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  queue.close();
  wss.close();
  server.close();
  db.close();
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
