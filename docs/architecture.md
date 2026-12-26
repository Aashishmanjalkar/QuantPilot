# Architecture

Status: milestone 1 implemented (2026-11-23): all four modules exist and the main flow
below runs end to end for the fixed RSI and breakout forms. Plain-English parsing, result explanation,
auth, and plan limits are not built yet. Update this file as modules land, and record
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
| `apps/api` | Express, TypeScript, Prisma, BullMQ | Auth (JWT), users, saved strategies, plan limits, job queue, progress events. Public API surface. | Postgres, Redis, `services/quant` |
| `services/quant` | Python, FastAPI, Pydantic, pandas | Strategy schema (owner), NL→strategy parsing via LLM, market data, indicators, backtest engine, metrics, result explanation | Claude API, market data provider, Postgres/Redis (cache) |
| `packages/shared` | TypeScript | Generated strategy JSON Schema and TS types consumed by `apps/*` | — |

Infrastructure (Docker Compose): Postgres, Redis, the three services.

## Main flow (first milestone)

1. User submits a strategy (fixed RSI form at first; plain English later) to `apps/api`.
2. `apps/api` validates input, stores the strategy, enqueues a BullMQ backtest job.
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
  Postgres on connect and on each BullMQ event, then closes at `completed`/`failed`.
- The BullMQ worker runs inside the `apps/api` process (`RUN_WORKER=true`); two attempts for
  retryable failures (quant timeout/5xx), none for input errors (quant 4xx).
- `services/quant` endpoints: `GET /health`, `POST /strategies/validate`, `POST /backtest`,
  `GET /symbols/search`, `GET /bars?ticker&start&end` (daily bars for charts, at most
  ~20 years per request), and `GET /scan/breakout?as_of&universe&lookback&near_pct&min_volume_ratio&mode`.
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
  and day has its own ₹1,00,000 wallet (`localStorage` `qp-backtest-v1:<ticker>:<date>`), so
  opening one never changes the simulator's. That page links on to
  `/strategies/breakout?ticker&start&lookback`, which runs the rules from the scan day to
  today with the same entry channel.
  `mode=ath` measures against the all-time high instead (highest high of every bar since
  2000-01-01, the fixed fetch start, so "all-time" means since 2000 or listing; stocks with
  fewer than 250 earlier bars are skipped), and `support` is then the `lookback`-day base low.
- Trading simulator (`apps/web` `/simulator`, `/simulator/wallet`): a paper-trading replay
  from a past day. State (wallet, trades, daily history) lives in the browser's
  `localStorage` (`qp-sim-v1`, Zod-validated on load); there are no accounts yet. Bars come
  from `apps/api` `GET /api/market/history?symbol&start&end` (explicit dates, at most ~20
  years), fetched once per stock over a wide window; the UI shows and trades only on bars up
  to the simulated day. The fill and exit rules live in `apps/web` `src/lib/simulator.ts`,
  pure and unit-tested: orders fill at the next open (QP-STD-003); stop and target rest in
  the market, gaps fill at the open, and a bar reaching both counts as the stop; a cost
  percent applies to each buy and sell. The trading calendar is the `^NSEI` session list,
  falling back to the held stocks' own dates.
- Market home (`apps/web` `/`): charts daily closes for `?symbol=` (default `^NSEI`, Nifty 50)
  via `apps/api` `GET /api/market/bars?symbol&range` (`1M`/`3M`/`6M`/`1Y`/`5Y`, ending today;
  `404 no_data` when the provider has none). A top-bar search opens any ticker's chart; the
  Strategies panel links to the RSI form at `/strategies/rsi?ticker=` and the channel
  breakout form at `/strategies/breakout?ticker=`. The top-nav Strategies link opens
  `/strategies`, which lists every strategy form. Ranges reaching today
  are not cached in `quant_bar_cache`, so each chart load calls the provider (the API sets
  `cache-control: max-age=300`).
- Tickers follow Yahoo's format; an index ticker starts with `^` (e.g. `^NSEI`), in the
  strategy schema and in symbol search alike.
  Market data comes from `yfinance` or, for tests and E2E, a fixture provider reading
  `services/quant/fixtures/bars/<TICKER>.csv` (synthetic `DEMO` ticker). Fetched bars are
  cached in Postgres table `quant_bar_cache`; the planned Redis lookup cache is not built.
- Engine: long-only, fractional shares, `fraction` of cash invested on entry; signal at bar
  t's close fills at bar t+1's open; an open position at the end is marked to the last close.
- Error shape for both services: `{"error": {"code", "message", "details"?: [{path, message}]}}`.
- No authentication yet: every run is anonymous. Do not expose the stack publicly.

## Boundaries and constraints

- `services/quant` is internal: not exposed publicly; only `apps/api` calls it.
- The strategy schema is defined once in Python ([ADR-0002](adr/0002-strategy-schema-ownership.md)).
- The LLM never executes code; it only produces strategy JSON that is schema-validated
  before use ([ADR-0003](adr/0003-llm-provider.md)).
- Market data goes through a `DataProvider` interface ([ADR-0004](adr/0004-market-data-source.md)).
- Backtest correctness rules (no lookahead, costs) are in [engineering.md](engineering.md).
- Not investment advice: results are historical simulations; the UI must say so.
