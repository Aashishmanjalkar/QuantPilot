# Architecture

Status: milestone 1 implemented (2026-11-23): all four modules exist and the main flow
below runs end to end for the fixed RSI and breakout forms. Accounts and Cloudflare
support were added on 2026-12-27 ([ADR-0005](adr/0005-sqlite-and-cloudflare.md)). Plain-English
parsing, result explanation and plan limits are not built yet. Update this file as modules land, and record
significant changes as ADRs.

## Purpose

QuantPilot lets a user describe a trading strategy in plain English, turns it into a
validated strategy definition, backtests it on historical market data with realistic
costs, and explains the result. It is a portfolio project, so clarity of design and
honest backtest methodology matter more than feature count.

## Modules

| Path | Tech | Responsibility | Talks to |
|---|---|---|---|
| `apps/web` | Next.js, TypeScript | UI: strategy input, saved strategies, results charts, job progress | `apps/api` (HTTP + WebSocket) |
| `apps/api` | Express, TypeScript, SQLite | Accounts, sessions, wallets, backtest runs and their queue, progress events. Public API surface. | SQLite (D1 on Cloudflare, Turso on Vercel), `services/quant` |
| `services/quant` | Python, FastAPI, Pydantic, pandas | Strategy schema (owner), NL→strategy parsing via LLM, market data, indicators, backtest engine, metrics, result explanation | Claude API, market data provider, SQLite file (price cache) |
| `packages/shared` | TypeScript | Generated strategy JSON Schema and TS types, and the simulator wallet schema, consumed by `apps/*` | — |

Infrastructure: Docker Compose runs the three services, each keeping its data in a SQLite file on a
volume. On Cloudflare the same code runs as two Workers, a Container, a D1 database and a queue;
see [deployment](deployment.md). On Vercel it runs as three services of one project with a Turso
database; see [Vercel deployment](deployment-vercel.md).

## Main flow (first milestone)

1. User submits a strategy (fixed RSI form at first; plain English later) to `apps/api`.
2. `apps/api` validates input, stores the strategy, queues a backtest job.
3. A worker in `apps/api` calls `services/quant` `POST /backtest` with the strategy JSON.
4. `services/quant` loads (cached) OHLCV data, computes indicators, runs the vectorized
   engine, returns trades, equity curve, and metrics.
5. `apps/api` stores the result and pushes progress/completion over WebSocket.
6. `apps/web` renders the equity curve and metrics.

First milestone = steps 1–6 for one RSI strategy on one ticker, end to end.

### As built (milestone 1)

- `apps/api`: `POST /api/backtests` validates the body with the generated Zod schema, then
  asks `services/quant` `POST /strategies/validate` for semantic checks (for example date
  order) before storing anything; it returns `202` with the run. `GET /api/backtests/:id`
  returns the run. `GET /ws?runId=` sends `{"type":"run","run":...}` snapshots read from
  the database on connect and on each change, then closes at `completed`/`failed`. Cloudflare and
  Vercel have no WebSocket here: the results page polls `GET /api/backtests/:id` instead, as it does whenever
  a socket drops.
- Backtests get two attempts for retryable failures (quant timeout/5xx), none for input errors
  (quant 4xx). Locally the queue runs inside the API process (`localQueue.ts`) and unfinished runs
  are queued again at startup, so there must be only one API process. On Cloudflare it is
  Cloudflare Queues (`worker.ts`); a run whose job is lost ends in the dead-letter queue, which
  marks it failed. On Vercel the run continues in the API function after the response
  (`vercelRuntime.ts`); a run left unfinished is marked failed when it is next read.
- Results are stored in parts of 500,000 characters, because a D1 row holds at most 2 MB.
- Accounts (`accountRoutes.ts`, `accounts.ts`): email and password (scrypt), or Google (OpenID
  Connect code flow with PKCE, state and nonce). The session is a random token in an `HttpOnly`,
  `SameSite=Lax` cookie for 30 days; the database stores only its hash. Writes from another
  origin are refused. Sign-in allows 10 attempts per account and address, and 50 per address, in
  15 minutes. Endpoints: `/api/auth/session|signup|login|logout|google|google/callback`.
- Emails are not verified at sign-up. So when someone signs in with Google on an address that
  already has a password account, the accounts are joined and the password and old sessions stop
  working: whoever set them may not own the address.
- A user's data: `GET /api/me/backtests` (runs made while signed in, latest 50) and
  `GET|PUT|DELETE /api/me/wallets/:key`. Runs made signed out belong to nobody. Any run can be
  opened by its unguessable link.
- `services/quant` endpoints: `GET /health`, `POST /strategies/validate`, `POST /backtest`,
  `GET /symbols/search`, `GET /bars?ticker&start&end` (daily bars for charts, at most
  ~20 years per request), and `GET /scan/breakout?as_of&universe&lookback&near_pct&min_volume_ratio&mode`.
- Market news: `GET /api/market/news` returns the 10 latest Indian stock market headlines from
  the Google News RSS search feed (`apps/api` `news.ts`, behind a `NewsProvider` interface),
  cached in memory for 5 minutes. The feed's licence allows personal, non-commercial use only:
  replace or license it before a commercial launch.
- Breakout scanner (`apps/web` `/scanner`, via `apps/api` `GET /api/scans/breakout`): for each
  stock of a universe (`nifty200` or `nifty500`, stored in `services/quant` `universes.py`;
  symbols containing "&" are left out, so Nifty 500 scans 495), classifies
  the last trading day on or before `as_of` as *broke out* (close above the previous
  `lookback`-day high, the breakout entry's own test, on at least `min_volume_ratio` times the
  20-day average volume) or *near* (at most `near_pct` below that high). It uses no bars after
  that day (QP-STD-003). Tickers are fetched 8 at a time and cached like any bars; provider
  failures are retried once, and the scan fails (502 → API 503) only if every fetch failed.
  The API waits up to 5 minutes for a scan, since a first Nifty 500 scan of a date is slow.
  The universe is today's membership applied to every date (survivorship bias, stated in the
  UI). A result's Backtest link opens `/scanner/backtest?ticker&date&universe&lookback`: the
  simulator's chart, wallet and order ticket for that one stock from the scan day. Each stock
  and day has its own ₹1,00,000 wallet (key `qp-backtest-v1:<ticker>:<date>`), so
  opening one never changes the simulator's. That page links on to
  `/strategies/breakout?ticker&start&lookback`, which runs the rules from the scan day to
  today with the same entry channel.
  `mode=ath` measures against the all-time high instead (highest high of every bar since
  2000-01-01, the fixed fetch start, so "all-time" means since 2000 or listing; stocks with
  fewer than 250 earlier bars are skipped), and `support` is then the `lookback`-day base low.
- Trading simulator (`apps/web` `/simulator`, `/simulator/wallet`): a paper-trading replay
  from a past day. State (wallet, trades, daily history) lives in the browser's
  `localStorage` (`qp-sim-v1`, Zod-validated on load) for guests, and in the account when signed
  in, under the same keys. Signing in moves the browser's wallets into the account; one the
  account already has stays in the browser. Each save names the revision it started from, so a
  wallet changed in another tab or device is loaded again, never overwritten (`walletSync.ts`). Bars come
  from `apps/api` `GET /api/market/history?symbol&start&end` (explicit dates, at most ~20
  years), fetched once per stock over a wide window; the UI shows and trades only on bars up
  to the simulated day. The fill and exit rules live in `apps/web` `src/lib/simulator.ts`,
  pure and unit-tested: orders fill at the next open (QP-STD-003); stop and target rest in
  the market, gaps fill at the open, and a bar reaching both counts as the stop; a cost
  percent applies to each buy and sell. The trading calendar is the `^NSEI` session list,
  falling back to the held stocks' own dates.
- Demo video (`HowItWorks.tsx`, on the market home): a dialog that opens by itself once per browser
  (`localStorage` `qp-demo-seen`) and again from the "How it works" button. The WebM and its poster
  are static files in `apps/web/public/demo`, recorded from the running app with real prices by
  `e2e/scripts/record-demo.mjs` (`pnpm demo:record`).
- Market home (`apps/web` `/`): charts daily closes for `?symbol=` (default `^NSEI`, Nifty 50)
  via `apps/api` `GET /api/market/bars?symbol&range` (`1M`/`3M`/`6M`/`1Y`/`5Y`, ending today;
  `404 no_data` when the provider has none). A top-bar search opens any ticker's chart; the
  Strategies panel links to the RSI form at `/strategies/rsi?ticker=` and the channel
  breakout form at `/strategies/breakout?ticker=`. The top-nav Strategies link opens
  `/strategies`, which lists every strategy form. Ranges reaching today
  are not cached, so each chart load calls the provider (the API sets
  `cache-control: max-age=300`).
- Tickers follow Yahoo's format; an index ticker starts with `^` (e.g. `^NSEI`), in the
  strategy schema and in symbol search alike.
  Market data comes from `yfinance` or, for tests and E2E, a fixture provider reading
  `services/quant/fixtures/bars/<TICKER>.csv` (synthetic `DEMO` ticker). Fetched bars are
  cached in a SQLite file (`QUANT_CACHE_PATH`).
- Engine: long-only, fractional shares, `fraction` of cash invested on entry; signal at bar
  t's close fills at bar t+1's open; an open position at the end is marked to the last close.
- Error shape for both services: `{"error": {"code", "message", "details"?: [{path, message}]}}`.

## Boundaries and constraints

- `services/quant` is internal: not exposed publicly; only `apps/api` calls it.
- The strategy schema is defined once in Python ([ADR-0002](adr/0002-strategy-schema-ownership.md)).
- The LLM never executes code; it only produces strategy JSON that is schema-validated
  before use ([ADR-0003](adr/0003-llm-provider.md)).
- Market data goes through a `DataProvider` interface ([ADR-0004](adr/0004-market-data-source.md)).
- Backtest correctness rules (no lookahead, costs) are in [engineering.md](engineering.md).
- Not investment advice: results are historical simulations; the UI must say so.
