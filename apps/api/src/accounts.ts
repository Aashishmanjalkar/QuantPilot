import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { SimState } from "@quantpilot/shared";
import type { SqlDatabase } from "./db";
import type { GoogleProfile } from "./google";

export interface User {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
}

export interface WalletSummary {
  key: string;
  startDate: string;
  date: string;
  capital: number;
  equity: number;
  trades: number;
  updatedAt: string;
}

export interface Wallet {
  revision: string;
  data: SimState;
}

export const SESSION_DAYS = 30;
/** Replays are one wallet each, so this is generous; it only stops runaway storage. */
export const MAX_WALLETS = 500;

/** Users, sessions, attempt counters and the wallets of signed-in users. */
export interface AccountStore {
  /** Null when the email already has an account. */
  createUser(email: string, name: string | null, passwordHash: string): Promise<User | null>;
  findByEmail(email: string): Promise<(User & { passwordHash: string | null }) | null>;
  /** Finds, links or creates the account of a Google sign-in; null if it cannot be linked. */
  signInWithGoogle(profile: GoogleProfile): Promise<User | null>;
  /** Returns the token for the cookie; only its hash is stored. */
  createSession(userId: string): Promise<string>;
  sessionUser(token: string): Promise<User | null>;
  deleteSession(token: string): Promise<void>;
  /** Counts one attempt and returns how many `key` has made in the current window. */
  countAttempt(key: string, windowMs: number): Promise<number>;
  clearAttempts(key: string): Promise<void>;

  listWallets(userId: string): Promise<WalletSummary[]>;
  getWallet(userId: string, key: string): Promise<Wallet | null>;
  /**
   * Saves a wallet that was last seen at `base` (null: not stored yet). "conflict" when it
   * has changed since, for example in another tab; nothing is written then.
   */
  putWallet(
    userId: string,
    key: string,
    data: SimState,
    base: string | null,
  ): Promise<{ revision: string } | "conflict" | "full">;
  /** False when the stored wallet is no longer at `base`. */
  deleteWallet(userId: string, key: string, base: string): Promise<boolean>;
}

interface UserRow {
  id: string;
  email: string;
  name: string | null;
  password_hash: string | null;
  google_sub: string | null;
  created_at: string;
}

const toUser = (r: UserRow): User => ({
  id: r.id,
  email: r.email,
  name: r.name,
  createdAt: r.created_at,
});

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function createAccountStore(
  db: SqlDatabase,
  clock: () => Date = () => new Date(),
): AccountStore {
  const nowIso = () => clock().toISOString();
  const userBy = (column: "id" | "email" | "google_sub", value: string) =>
    db.prepare(`SELECT * FROM users WHERE ${column} = ?`).bind(value).first<UserRow>();

  async function insertUser(row: Omit<UserRow, "id" | "created_at">): Promise<User | null> {
    const user = { ...row, id: randomUUID(), created_at: nowIso() };
    const { meta } = await db
      .prepare(
        "INSERT INTO users (id, email, name, password_hash, google_sub, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
      )
      .bind(user.id, user.email, user.name, user.password_hash, user.google_sub, user.created_at)
      .run();
    return meta.changes > 0 ? toUser(user) : null;
  }

  return {
    createUser: (email, name, passwordHash) =>
      insertUser({ email, name, password_hash: passwordHash, google_sub: null }),

    async findByEmail(email) {
      const row = await userBy("email", email);
      return row ? { ...toUser(row), passwordHash: row.password_hash } : null;
    },

    async signInWithGoogle({ sub, email, name }) {
      const known = await userBy("google_sub", sub);
      if (known) return toUser(known);

      const sameEmail = await userBy("email", email);
      if (sameEmail) {
        if (sameEmail.google_sub) return null;
        // Email sign-up does not prove who owns the address, but Google does. Whoever set
        // the password may be someone else, so it and its sessions stop working here.
        await db.batch([
          db
            .prepare(
              "UPDATE users SET google_sub = ?, password_hash = NULL, name = COALESCE(name, ?) WHERE id = ?",
            )
            .bind(sub, name, sameEmail.id),
          db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(sameEmail.id),
        ]);
        return { ...toUser(sameEmail), name: sameEmail.name ?? name };
      }
      return insertUser({ email, name, password_hash: null, google_sub: sub });
    },

    async createSession(userId) {
      const token = randomBytes(32).toString("base64url");
      const expires = new Date(clock().getTime() + SESSION_DAYS * 86_400_000).toISOString();
      await db.batch([
        db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(nowIso()),
        db
          .prepare(
            "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
          )
          .bind(hashToken(token), userId, nowIso(), expires),
      ]);
      return token;
    },
    async sessionUser(token) {
      const row = await db
        .prepare(
          "SELECT users.* FROM sessions JOIN users ON users.id = sessions.user_id WHERE token_hash = ? AND expires_at > ?",
        )
        .bind(hashToken(token), nowIso())
        .first<UserRow>();
      return row ? toUser(row) : null;
    },
    async deleteSession(token) {
      await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hashToken(token)).run();
    },

    async countAttempt(key, windowMs) {
      const now = clock().getTime();
      await db.prepare("DELETE FROM rate_limits WHERE resets_at <= ?").bind(now).run();
      const row = await db
        .prepare(
          "INSERT INTO rate_limits (key, count, resets_at) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET count = count + 1 RETURNING count",
        )
        .bind(key, now + windowMs)
        .first<{ count: number }>();
      return row?.count ?? 1;
    },
    async clearAttempts(key) {
      await db.prepare("DELETE FROM rate_limits WHERE key = ?").bind(key).run();
    },

    async listWallets(userId) {
      const { results } = await db
        .prepare(
          "SELECT key, start_date, sim_date, capital, equity, trades, updated_at FROM wallets WHERE user_id = ? ORDER BY updated_at DESC",
        )
        .bind(userId)
        .all<{
          key: string;
          start_date: string;
          sim_date: string;
          capital: number;
          equity: number;
          trades: number;
          updated_at: string;
        }>();
      return results.map((r) => ({
        key: r.key,
        startDate: r.start_date,
        date: r.sim_date,
        capital: r.capital,
        equity: r.equity,
        trades: r.trades,
        updatedAt: r.updated_at,
      }));
    },
    async getWallet(userId, key) {
      const row = await db
        .prepare("SELECT revision, data FROM wallets WHERE user_id = ? AND key = ?")
        .bind(userId, key)
        .first<{ revision: string; data: string }>();
      return row ? { revision: row.revision, data: JSON.parse(row.data) as SimState } : null;
    },
    async putWallet(userId, key, data, base) {
      const revision = randomUUID();
      // The history's last point is the wallet's value at the current day's close.
      const equity = data.history.at(-1)?.equity ?? data.cash;
      const trades = data.trades.filter((t) => t.status !== "cancelled").length;
      const values = [
        revision,
        JSON.stringify(data),
        data.startDate,
        data.date,
        data.capital,
        equity,
        trades,
        nowIso(),
        userId,
        key,
      ];
      if (base !== null) {
        const { meta } = await db
          .prepare(
            "UPDATE wallets SET revision = ?, data = ?, start_date = ?, sim_date = ?, capital = ?, equity = ?, trades = ?, updated_at = ? WHERE user_id = ? AND key = ? AND revision = ?",
          )
          .bind(...values, base)
          .run();
        return meta.changes > 0 ? { revision } : "conflict";
      }
      const count = await db
        .prepare("SELECT COUNT(*) AS n FROM wallets WHERE user_id = ?")
        .bind(userId)
        .first<{ n: number }>();
      if ((count?.n ?? 0) >= MAX_WALLETS) return "full";
      const { meta } = await db
        .prepare(
          "INSERT INTO wallets (revision, data, start_date, sim_date, capital, equity, trades, updated_at, user_id, key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
        )
        .bind(...values)
        .run();
      return meta.changes > 0 ? { revision } : "conflict";
    },
    async deleteWallet(userId, key, base) {
      const { meta } = await db
        .prepare("DELETE FROM wallets WHERE user_id = ? AND key = ? AND revision = ?")
        .bind(userId, key, base)
        .run();
      return meta.changes > 0;
    },
  };
}
