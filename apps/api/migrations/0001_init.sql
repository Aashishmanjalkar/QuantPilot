-- Applied by src/sqlite.ts locally and by `wrangler d1 migrations apply` on Cloudflare.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  -- Trimmed and lowercased before storing.
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  -- NULL for accounts that only sign in with Google.
  password_hash TEXT,
  google_sub TEXT UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE sessions (
  -- SHA-256 of the cookie token, so a leaked database holds no usable sessions.
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX sessions_user_id ON sessions (user_id);
CREATE INDEX sessions_expires_at ON sessions (expires_at);

-- Fixed-window counters for sign-in and sign-up attempts.
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  resets_at INTEGER NOT NULL
);

CREATE TABLE backtest_runs (
  id TEXT PRIMARY KEY,
  -- NULL for runs made without signing in.
  user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
  -- Validated strategy JSON (schema owned by services/quant, ADR-0002).
  strategy TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  progress INTEGER NOT NULL DEFAULT 0,
  total_return_pct REAL,
  -- User-facing failure message; never contains secrets (QP-STD-006).
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX backtest_runs_user ON backtest_runs (user_id, created_at);
CREATE INDEX backtest_runs_status ON backtest_runs (status);

-- Result JSON in parts: a long backtest can exceed D1's 2 MB limit for one row.
CREATE TABLE backtest_results (
  run_id TEXT NOT NULL REFERENCES backtest_runs (id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (run_id, part)
);

-- Simulator and stock-replay wallets of signed-in users.
CREATE TABLE wallets (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- 'qp-sim-v1' or 'qp-backtest-v1:<ticker>:<date>', the browser's storage keys.
  key TEXT NOT NULL,
  -- Changes on every write; a save must name the revision it started from.
  revision TEXT NOT NULL,
  data TEXT NOT NULL,
  -- Shown in the profile's list without loading `data`.
  start_date TEXT NOT NULL,
  sim_date TEXT NOT NULL,
  capital REAL NOT NULL,
  equity REAL NOT NULL,
  trades INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);
