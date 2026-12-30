import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient, type Client } from "@libsql/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAccountStore } from "../../src/accounts";
import { createApp } from "../../src/app";
import { LOST_JOB_MESSAGE } from "../../src/backtestJob";
import { createRunStore } from "../../src/store";
import { createTursoDatabase, migrateTurso } from "../../src/turso";
import {
  createBackgroundQueue,
  expireStaleRuns,
  STALE_RUN_MS,
  vercelEnv,
} from "../../src/vercelRuntime";
import { fakeNews, fakeQuant, sampleResult, validStrategy } from "../fakes";

const migrationsDir = join(import.meta.dirname, "../../migrations");
const migrations = readdirSync(migrationsDir)
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(migrationsDir, name), "utf8") }));

// The Vercel deployment's parts over a local libSQL file, which speaks as Turso does.
let dir: string;
let client: Client;
let applied: string[];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "qp-turso-"));
  client = createClient({ url: `file:${join(dir, "test.db").replaceAll("\\", "/")}` });
  applied = await migrateTurso(client, migrations);
});
afterAll(() => {
  client.close();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows can hold the file a moment longer; the OS clears its temp directory.
  }
});

describe("API as a Vercel Function", () => {
  it("QP-IT-021 applies each migration to Turso once", async () => {
    expect(applied).toEqual(migrations.map((m) => m.name));
    expect(await migrateTurso(client, migrations)).toEqual([]);
  });

  it("QP-IT-022 signs up, runs a backtest after responding and saves it to the account", async () => {
    const db = createTursoDatabase(client);
    const store = createRunStore(db, 100); // small parts, so the result spans several rows
    const pending: Promise<void>[] = [];
    const quant = fakeQuant({ backtest: async () => sampleResult });
    const app = createApp({
      store,
      accounts: createAccountStore(db),
      google: null,
      webUrl: "http://localhost:3000",
      quant,
      news: fakeNews(),
      queue: createBackgroundQueue({ store, quant }, (work) => pending.push(work)),
      corsOrigin: "http://localhost:3000",
    });
    const agent = request.agent(app);

    await agent
      .post("/api/auth/signup")
      .send({ email: "a@example.com", password: "correct horse battery" })
      .expect(201);
    const created = await agent
      .post("/api/backtests")
      .send({ strategy: validStrategy })
      .expect(202);
    await Promise.all(pending);

    const run = await agent.get(`/api/backtests/${created.body.id}`).expect(200);
    expect(run.body).toMatchObject({ status: "completed", progress: 100, result: sampleResult });
    const list = await agent.get("/api/me/backtests").expect(200);
    expect(list.body.runs).toHaveLength(1);
  });

  it("QP-IT-023 fails a run that was left unfinished, but not a recent one", async () => {
    const store = createRunStore(createTursoDatabase(client));
    const run = await store.createRun(validStrategy as never);
    let elapsed = 0;
    const reading = expireStaleRuns(store, () => Date.parse(run.updatedAt) + elapsed);

    elapsed = STALE_RUN_MS;
    expect((await reading.getRun(run.id))?.status).toBe("queued");
    elapsed = STALE_RUN_MS + 1;
    expect(await reading.getRun(run.id)).toMatchObject({
      status: "failed",
      error: LOST_JOB_MESSAGE,
    });
  });

  it("QP-IT-024 allows writes from every address of the deployment", () => {
    const env = vercelEnv({
      VERCEL_PROJECT_PRODUCTION_URL: "site.example.app",
      VERCEL_URL: "site-abc.example.app",
    });
    expect(env).toMatchObject({
      WEB_URL: "https://site.example.app",
      API_URL: "https://site.example.app",
      CORS_ORIGIN: "https://site.example.app,https://site-abc.example.app",
    });
  });
});
