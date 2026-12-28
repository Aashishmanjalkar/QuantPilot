import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { simStateSchema } from "@quantpilot/shared";
import type { CookieOptions, Express, Request, Response } from "express";
import { z } from "zod";
import { SESSION_DAYS, type AccountStore, type User } from "./accounts";
import { HttpError, zodDetails } from "./errors";
import type { GoogleAuth } from "./google";
import { hashPassword, verifyPassword } from "./password";
import type { RunStore } from "./store";

export interface AccountDeps {
  store: RunStore;
  accounts: AccountStore;
  /** Null when no Google client is configured: only email sign-in is offered. */
  google: GoogleAuth | null;
  /** Origin of the web app, where Google sign-in returns to. */
  webUrl: string;
  /** Address used to limit attempts; the default suits a directly reached server. */
  clientIp?: (req: Request) => string;
}

const SESSION_COOKIE = "qp_session";
const OAUTH_COOKIE = "qp_oauth";
const OAUTH_PATH = "/api/auth/google";
const WINDOW_MS = 15 * 60_000;
/** Attempts per window: one address on one account, and one address overall. */
const MAX_PER_ACCOUNT = 10;
const MAX_PER_IP = 50;

const email = z.string().trim().toLowerCase().max(254).email("Enter a valid email address");
const loginBody = z.object({ email, password: z.string().min(1, "Enter your password").max(200) });
const signupBody = z.object({
  email,
  password: z.string().min(8, "Use at least 8 characters").max(200),
  name: z.string().trim().max(80).optional(),
});
const walletKey = z
  .string()
  .regex(/^(qp-sim-v1|qp-backtest-v1:\^?[A-Z0-9][A-Z0-9.^-]{0,19}:\d{4}-\d{2}-\d{2})$/);
const walletBody = z.object({ data: simStateSchema, revision: z.string().max(64).nullable() });
const oauthCookie = z.object({
  state: z.string(),
  nonce: z.string(),
  verifier: z.string(),
});

function parse<T extends z.ZodTypeAny>(schema: T, value: unknown): z.output<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const details = zodDetails(parsed.error);
    throw new HttpError(422, "validation_error", "Request is invalid", details);
  }
  return parsed.data;
}

function cookie(req: Request, name: string): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key !== name) continue;
    try {
      return decodeURIComponent(value.join("="));
    } catch {
      return null;
    }
  }
  return null;
}

const sameText = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

/** The signed-in user of a request, or null. */
export async function currentUser(req: Request, accounts: AccountStore): Promise<User | null> {
  const token = cookie(req, SESSION_COOKIE);
  return token ? accounts.sessionUser(token) : null;
}

export function registerAccountRoutes(app: Express, deps: AccountDeps): void {
  const { accounts, google } = deps;
  const clientIp = deps.clientIp ?? ((req) => req.ip ?? "unknown");
  const cookieOptions: CookieOptions = {
    httpOnly: true,
    sameSite: "lax",
    secure: deps.webUrl.startsWith("https:"),
    path: "/",
  };

  async function startSession(req: Request, res: Response, user: User) {
    const old = cookie(req, SESSION_COOKIE);
    if (old) await accounts.deleteSession(old);
    const token = await accounts.createSession(user.id);
    res.cookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_DAYS * 86_400_000 });
  }

  async function limit(key: string, max: number) {
    if ((await accounts.countAttempt(key, WINDOW_MS)) > max) {
      throw new HttpError(429, "too_many_attempts", "Too many attempts. Try again in 15 minutes.");
    }
  }

  async function requireUser(req: Request): Promise<User> {
    const user = await currentUser(req, accounts);
    if (!user) throw new HttpError(401, "signed_out", "Sign in to continue");
    return user;
  }

  // Everything below is personal: never let a browser or proxy keep it.
  app.use(["/api/auth", "/api/me"], (_req, res, next) => {
    res.set("cache-control", "no-store");
    next();
  });

  app.get("/api/auth/session", async (req, res) => {
    res.json({ user: await currentUser(req, accounts), google: google !== null });
  });

  app.post("/api/auth/signup", async (req, res) => {
    const body = parse(signupBody, req.body);
    await limit(`ip:${clientIp(req)}`, MAX_PER_IP);
    const hash = await hashPassword(body.password);
    const user = await accounts.createUser(body.email, body.name || null, hash);
    if (!user) {
      throw new HttpError(
        409,
        "email_taken",
        "This email already has an account. Sign in instead.",
      );
    }
    await startSession(req, res, user);
    res.status(201).json({ user });
  });

  app.post("/api/auth/login", async (req, res) => {
    const body = parse(loginBody, req.body);
    const accountKey = `login:${clientIp(req)}:${body.email}`;
    await limit(`ip:${clientIp(req)}`, MAX_PER_IP);
    await limit(accountKey, MAX_PER_ACCOUNT);
    const found = await accounts.findByEmail(body.email);
    const ok = await verifyPassword(body.password, found?.passwordHash ?? null);
    if (!found || !ok) {
      if (found && !found.passwordHash) {
        throw new HttpError(401, "use_google", "This account signs in with Google.");
      }
      throw new HttpError(401, "bad_credentials", "Wrong email or password");
    }
    await accounts.clearAttempts(accountKey);
    const { passwordHash: _, ...user } = found;
    await startSession(req, res, user);
    res.json({ user });
  });

  app.post("/api/auth/logout", async (req, res) => {
    const token = cookie(req, SESSION_COOKIE);
    if (token) await accounts.deleteSession(token);
    res.clearCookie(SESSION_COOKIE, cookieOptions).status(204).end();
  });

  app.get(OAUTH_PATH, (_req, res) => {
    if (!google) throw new HttpError(404, "not_configured", "Google sign-in is not set up");
    const secret = () => randomBytes(32).toString("base64url");
    const flow = {
      state: secret(),
      nonce: secret(),
      verifier: secret(),
    };
    const codeChallenge = createHash("sha256").update(flow.verifier).digest("base64url");
    res.cookie(OAUTH_COOKIE, JSON.stringify(flow), {
      ...cookieOptions,
      path: OAUTH_PATH,
      maxAge: 10 * 60_000,
    });
    res.redirect(google.authorizeUrl({ state: flow.state, nonce: flow.nonce, codeChallenge }));
  });

  app.get(`${OAUTH_PATH}/callback`, async (req, res) => {
    const fail = () => res.redirect(`${deps.webUrl}/profile?error=google`);
    const raw = cookie(req, OAUTH_COOKIE);
    res.clearCookie(OAUTH_COOKIE, { ...cookieOptions, path: OAUTH_PATH });
    const { code, state } = req.query;
    if (!google || !raw || typeof code !== "string" || typeof state !== "string") return fail();
    try {
      // The state must match this browser's cookie, or the sign-in was started elsewhere.
      const flow = oauthCookie.parse(JSON.parse(raw));
      if (!sameText(state, flow.state)) return fail();
      const profile = await google.exchange({
        code,
        codeVerifier: flow.verifier,
        nonce: flow.nonce,
      });
      const user = await accounts.signInWithGoogle(profile);
      if (!user) return fail();
      await startSession(req, res, user);
      res.redirect(`${deps.webUrl}/profile`);
    } catch (err) {
      console.error(`google sign-in failed: ${err instanceof Error ? err.name : "unknown"}`);
      fail();
    }
  });

  app.get("/api/me/backtests", async (req, res) => {
    const user = await requireUser(req);
    res.json({ runs: await deps.store.listRuns(user.id, 50) });
  });

  app.get("/api/me/wallets", async (req, res) => {
    const user = await requireUser(req);
    res.json({ wallets: await accounts.listWallets(user.id) });
  });

  app.get("/api/me/wallets/:key", async (req, res) => {
    const user = await requireUser(req);
    const wallet = await accounts.getWallet(user.id, parse(walletKey, req.params.key));
    if (!wallet) throw new HttpError(404, "not_found", "Wallet not found");
    res.json(wallet);
  });

  const conflict = () =>
    new HttpError(409, "wallet_changed", "This wallet was changed in another tab or device");

  app.put("/api/me/wallets/:key", async (req, res) => {
    const user = await requireUser(req);
    const key = parse(walletKey, req.params.key);
    const body = parse(walletBody, req.body);
    const saved = await accounts.putWallet(user.id, key, body.data, body.revision);
    if (saved === "conflict") throw conflict();
    if (saved === "full") {
      throw new HttpError(
        422,
        "too_many_wallets",
        "Your account is full. Reset old replays to make room.",
      );
    }
    res.json(saved);
  });

  app.delete("/api/me/wallets/:key", async (req, res) => {
    const user = await requireUser(req);
    const key = parse(walletKey, req.params.key);
    const revision = parse(z.string().max(64), req.query.revision);
    if (!(await accounts.deleteWallet(user.id, key, revision))) throw conflict();
    res.status(204).end();
  });
}
