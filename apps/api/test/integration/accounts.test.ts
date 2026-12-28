import type { SimState } from "@quantpilot/shared";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createAccountStore } from "../../src/accounts";
import { createApp } from "../../src/app";
import type { GoogleProfile } from "../../src/google";
import { openSqlite } from "../../src/sqlite";
import { createRunStore } from "../../src/store";
import { fakeNews, fakeQuant, validStrategy } from "../fakes";

const WEB = "http://localhost:3000";
const PASSWORD = "correct horse battery";

const sim: SimState = {
  version: 1,
  startDate: "2021-01-01",
  capital: 100_000,
  costPct: 0.1,
  date: "2021-01-04",
  cash: 100_000,
  trades: [],
  history: [
    { date: "2021-01-01", equity: 100_000, cash: 100_000, realized: 0 },
    { date: "2021-01-04", equity: 101_500, cash: 100_000, realized: 0 },
  ],
  events: [],
  nextId: 1,
};

let now: Date;
let googleUser: GoogleProfile;
let app: ReturnType<typeof createApp>;
let db: ReturnType<typeof openSqlite>;

beforeEach(() => {
  now = new Date("2026-01-01T00:00:00Z");
  googleUser = { sub: "g-1", email: "asha@example.com", name: "Asha" };
  db = openSqlite(":memory:");
  app = createApp({
    store: createRunStore(db),
    accounts: createAccountStore(db, () => now),
    google: {
      authorizeUrl: ({ state }) => `https://accounts.google.com/auth?state=${state}`,
      exchange: async ({ code }) => {
        if (code !== "good") throw new Error("bad code");
        return googleUser;
      },
    },
    webUrl: WEB,
    quant: fakeQuant(),
    news: fakeNews(),
    queue: { enqueue: async () => {} },
    corsOrigin: WEB,
  });
});

const signUp = async (email = "asha@example.com") => {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/signup").send({ email, password: PASSWORD });
  expect(res.status).toBe(201);
  return agent;
};
const me = async (agent: ReturnType<typeof request.agent>) =>
  (await agent.get("/api/auth/session")).body.user;

/** Starts Google sign-in and follows it back to the callback. */
async function googleSignIn(agent = request.agent(app), code = "good") {
  const start = await agent.get("/api/auth/google");
  const state = new URL(start.headers.location!).searchParams.get("state");
  const back = await agent.get("/api/auth/google/callback").query({ code, state });
  return { agent, location: back.headers.location };
}

describe("accounts", () => {
  it("QP-IT-010 sign up, sign out and sign in with email and password", async () => {
    const agent = request.agent(app);
    const res = await agent
      .post("/api/auth/signup")
      .send({ email: " Asha@Example.com ", password: PASSWORD, name: "Asha" });
    expect(res.status).toBe(201);
    const setCookie = String(res.headers["set-cookie"]);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(await me(agent)).toMatchObject({ email: "asha@example.com", name: "Asha" });

    const stored = await db.prepare("SELECT * FROM users").first<Record<string, unknown>>();
    expect(stored?.password_hash).toMatch(/^scrypt\$/);
    expect(JSON.stringify(res.body)).not.toContain("scrypt");
    const session = await db.prepare("SELECT token_hash FROM sessions").first<{
      token_hash: string;
    }>();
    expect(setCookie).not.toContain(session!.token_hash);

    // The old cookie is dead on the server, not only cleared in the browser.
    const oldCookie = setCookie.split(";")[0]!;
    expect((await agent.post("/api/auth/logout")).status).toBe(204);
    const replay = await request(app).get("/api/auth/session").set("cookie", oldCookie);
    expect(replay.body.user).toBeNull();

    const login = await agent
      .post("/api/auth/login")
      .send({ email: "ASHA@example.com", password: PASSWORD });
    expect(login.status).toBe(200);
    expect(await me(agent)).toMatchObject({ email: "asha@example.com" });
  });

  it("QP-IT-011 rejects bad sign-ups and credentials without saying which part was wrong", async () => {
    await signUp();
    const post = (path: string, body: object) => request(app).post(`/api/auth/${path}`).send(body);
    const dup = await post("signup", { email: "asha@example.com", password: PASSWORD });
    expect(dup.body.error.code).toBe("email_taken");
    const weak = await post("signup", { email: "nope", password: "short" });
    expect(weak.status).toBe(422);
    expect(weak.body.error.details.map((d: { path: string }) => d.path)).toEqual([
      "email",
      "password",
    ]);
    const wrong = await post("login", { email: "asha@example.com", password: "wrong" });
    const unknown = await post("login", { email: "nobody@example.com", password: "wrong" });
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it("QP-IT-012 stops guessing after 10 attempts, until the window ends", async () => {
    await signUp();
    const guess = (password: string) =>
      request(app).post("/api/auth/login").send({ email: "asha@example.com", password });
    for (let i = 0; i < 10; i++) expect((await guess("wrong")).status).toBe(401);
    expect((await guess(PASSWORD)).status).toBe(429);
    now = new Date(now.getTime() + 16 * 60_000);
    expect((await guess(PASSWORD)).status).toBe(200);
  });

  it("QP-IT-013 a session expires after 30 days", async () => {
    const agent = await signUp();
    const token = await db.prepare("SELECT expires_at FROM sessions").first<{
      expires_at: string;
    }>();
    expect(token?.expires_at).toBe("2026-01-31T00:00:00.000Z");
    now = new Date("2026-01-31T00:00:01Z");
    expect(await me(agent)).toBeNull();
  });

  it("QP-IT-014 Google sign-in creates an account once and returns to the profile", async () => {
    const first = await googleSignIn();
    expect(first.location).toBe(`${WEB}/profile`);
    const user = await me(first.agent);
    expect(user).toMatchObject({ email: "asha@example.com", name: "Asha" });
    // Same Google account later, even with a new email: same user.
    googleUser = { ...googleUser, email: "new@example.com" };
    expect((await me((await googleSignIn()).agent)).id).toBe(user.id);
  });

  it("QP-IT-015 Google sign-in refuses a foreign state and a bad code", async () => {
    const agent = request.agent(app);
    await agent.get("/api/auth/google");
    const forged = await agent
      .get("/api/auth/google/callback")
      .query({ code: "good", state: "forged" });
    expect(forged.headers.location).toBe(`${WEB}/profile?error=google`);
    expect(await me(agent)).toBeNull();
    const bad = await googleSignIn(request.agent(app), "bad");
    expect(bad.location).toBe(`${WEB}/profile?error=google`);
  });

  it("QP-IT-016 linking Google to an unproven email account locks out its password and sessions", async () => {
    const squatter = await signUp("asha@example.com");
    const squatted = await me(squatter);
    const { agent } = await googleSignIn();
    expect((await me(agent)).id).toBe(squatted.id);
    expect(await me(squatter)).toBeNull();
    const login = await request(app)
      .post("/api/auth/login")
      .send({ email: "asha@example.com", password: PASSWORD });
    expect(login.body.error.code).toBe("use_google");
  });

  it("QP-IT-017 a page on another site cannot write with the cookie", async () => {
    const agent = await signUp();
    const res = await agent.post("/api/auth/logout").set("origin", "https://evil.example");
    expect(res.status).toBe(403);
    expect(await me(agent)).not.toBeNull();
    const own = await agent.post("/api/auth/logout").set("origin", WEB);
    expect(own.status).toBe(204);
    expect(own.headers["access-control-allow-credentials"]).toBe("true");
  });
});

describe("a user's trading data", () => {
  it("QP-IT-018 keeps wallets per user and refuses to overwrite a newer save", async () => {
    const asha = await signUp();
    const url = "/api/me/wallets/qp-sim-v1";
    const first = await asha.put(url).send({ data: sim, revision: null });
    expect(first.status).toBe(200);
    expect((await asha.get(url)).body).toEqual({ data: sim, revision: first.body.revision });
    expect((await asha.get("/api/me/wallets")).body.wallets).toEqual([
      expect.objectContaining({
        key: "qp-sim-v1",
        startDate: "2021-01-01",
        date: "2021-01-04",
        equity: 101_500,
        trades: 0,
      }),
    ]);

    const second = await asha.put(url).send({ data: sim, revision: first.body.revision });
    expect(second.status).toBe(200);
    for (const revision of [first.body.revision, null]) {
      const stale = await asha.put(url).send({ data: { ...sim, cash: 1 }, revision });
      expect(stale.body.error.code).toBe("wallet_changed");
    }
    expect((await asha.get(url)).body.data.cash).toBe(100_000);

    const other = await signUp("ravi@example.com");
    expect((await other.get(url)).status).toBe(404);
    expect((await other.get("/api/me/wallets")).body.wallets).toEqual([]);
    const revision = second.body.revision;
    expect((await other.delete(url).query({ revision })).status).toBe(409);
    expect((await asha.delete(url).query({ revision })).status).toBe(204);
    expect((await asha.get(url)).status).toBe(404);
  });

  it("QP-IT-019 accepts years of history, and rejects bad keys, bad data and signed-out callers", async () => {
    const asha = await signUp();
    const history = Array.from({ length: 5000 }, () => sim.history[0]!);
    const replay = encodeURIComponent("qp-backtest-v1:^NSEI:2021-01-01");
    const long = await asha
      .put(`/api/me/wallets/${replay}`)
      .send({ data: { ...sim, history }, revision: null });
    expect(long.status).toBe(200);

    const put = (key: string, data: unknown) =>
      asha.put(`/api/me/wallets/${key}`).send({ data, revision: null });
    expect((await put("anything", sim)).status).toBe(422);
    expect((await put("qp-sim-v1", { ...sim, cash: "lots" })).status).toBe(422);
    const huge = { ...sim, history: Array.from({ length: 30_000 }, () => sim.history[0]!) };
    expect((await put("qp-sim-v1", huge)).status).toBe(413);
    for (const path of ["wallets", "wallets/qp-sim-v1", "backtests"]) {
      expect((await request(app).get(`/api/me/${path}`)).status).toBe(401);
    }
  });

  it("QP-IT-020 lists only the backtests a user ran while signed in", async () => {
    const asha = await signUp();
    const mine = await asha.post("/api/backtests").send({ strategy: validStrategy });
    await request(app).post("/api/backtests").send({ strategy: validStrategy });
    const { runs } = (await asha.get("/api/me/backtests")).body;
    expect(runs).toEqual([
      {
        id: mine.body.id,
        status: "queued",
        name: validStrategy.name,
        ticker: "DEMO",
        startDate: "2022-01-01",
        endDate: "2023-12-31",
        totalReturnPct: null,
        createdAt: mine.body.createdAt,
      },
    ]);
  });
});
