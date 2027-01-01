# Testing and verification

Accepted at setup (2026-11-23). Commands below exist as of milestone 1; the command
catalogs remain the authority.

## Stack

| Level | Tool | Scope |
|---|---|---|
| Unit | Vitest | Pure logic in `apps/api`, `apps/web`, `packages/shared` |
| Integration (Node) | Vitest + Supertest | `apps/api` HTTP endpoints against real SQLite (in memory) and a stubbed quant service |
| Unit / integration (Python) | pytest | Engine, indicators, metrics, schema, FastAPI endpoints via `TestClient` |
| E2E | Playwright | Main journey: submit strategy → see results, against the full Compose stack |

## Command catalogs

- Node: root `package.json` scripts (pnpm workspaces); cwd: repository root.
  - `pnpm check`: generated-code staleness, ESLint, Prettier, `tsc`, unit tests.
  - `pnpm test:integration`: `apps/api` with in-memory SQLite; needs no Docker.
  - `pnpm --filter @quantpilot/api build:cloudflare` and the same for `web`: check that the
    Cloudflare bundles build.
  - `pnpm test:e2e`: Playwright against a running stack started with
    `QUANT_DATA_PROVIDER=fixture`; set `E2E_BASE_URL` / `E2E_API_URL` for non-default ports.
- Python: `services/quant/pyproject.toml`; cwd: `services/quant`.
  - `pytest`, `ruff format --check .`, `ruff check .`, `mypy`,
    `python scripts/export_schema.py --check`.
- CI: `.github/workflows/ci.yml` runs all of the above.

## Oracles

Expected backtest values come from hand-computed fixtures (small OHLCV series where
trades, fills, costs, and returns can be worked out on paper), not from engine output.
See QP-STD-005 in [engineering.md](engineering.md).

## Test-case IDs

- Integration, E2E, and material regression tests carry a stable ID in the test name:
  `QP-IT-###` (integration), `QP-E2E-###` (end to end), `QP-REG-###` (bug regression).
  Example: `test("QP-IT-001 POST /backtests enqueues a job", ...)`.
- IDs survive renames and moves; removed cases are listed as retired in this file;
  IDs are never reused.
- Acceptance-criterion IDs (`AC-<issue>-<n>`, see [work.md](work.md)) are separate;
  link tests to criteria in the test description or issue, not by sharing IDs.
- **Proposed:** a small script that lists IDs across both languages and fails on
  duplicates; add it once more than a handful of tests exist.

Current IDs (milestone 1):

| ID | Test | Location |
|---|---|---|
| QP-IT-001 | POST stores, queues, runs, pushes completion over WebSocket | `apps/api/test/integration/backtests.test.ts` |
| QP-IT-002 | Invalid strategy → 422, nothing stored | same |
| QP-IT-003 | Quant input error fails the run with a user-facing message | same |
| QP-IT-004 | GET returns the persisted run | same |
| QP-IT-005 | A retryable quant failure is retried and the run completes | same |
| QP-IT-006 | Exhausted retries fail the run with a user-facing message | same |
| QP-IT-007 | A malformed WebSocket frame does not crash the API | same |
| QP-IT-008 | Runs left unfinished by a stopped process are resumed | same |
| QP-IT-009 | A run whose job cannot record its failure is not left running | same |
| QP-IT-010 | Sign up, sign out, sign in; only hashes are stored | `apps/api/test/integration/accounts.test.ts` |
| QP-IT-011 | Bad sign-ups and credentials are rejected without saying which part was wrong | same |
| QP-IT-012 | Password guessing stops after 10 attempts | same |
| QP-IT-013 | A session expires after 30 days | same |
| QP-IT-014 | Google sign-in creates an account once | same |
| QP-IT-015 | Google sign-in refuses a foreign state and a bad code | same |
| QP-IT-016 | Joining Google to a password account disables the password and old sessions | same |
| QP-IT-017 | Another site cannot write with the session cookie | same |
| QP-IT-018 | Wallets are per user; an outdated save is refused | same |
| QP-IT-019 | Wallet size, key, data and sign-in checks | same |
| QP-IT-020 | A user's list holds only their own backtests | same |
| QP-IT-021 | Each migration is applied to Turso once | `apps/api/test/integration/vercel.test.ts` |
| QP-IT-022 | Vercel setup: sign up, run a backtest after the response, list it | same |
| QP-IT-023 | Vercel setup: a run left unfinished is failed when read | same |
| QP-IT-024 | Vercel setup: every address of a deployment may write | same |
| QP-E2E-001 | Submit RSI strategy, see metrics, chart, trades; run persisted | `e2e/tests/backtest.spec.ts` |
| QP-E2E-002 | Invalid strategy shows field errors, stays on form | same |
| QP-E2E-003 | Unknown ticker shows a failed run with the reason | same |
| QP-E2E-004 | Home shows Nifty 50; RSI Strategy opens the form prefilled with `^NSEI` | same |
| QP-E2E-005 | Top-bar search opens the picked ticker's chart | same |
| QP-E2E-006 | Home opens the breakout form; a breakout run shows results and channel levels | same |
| QP-E2E-007 | The Strategies nav link lists every strategy and opens the breakout form | same |
| QP-E2E-008 | Commission and slippage info tips open on click/hover, close on Escape | same |
| QP-E2E-009 | A breakout run with a stop loss stores it, marks stopped trades, shows it on the run | same |
| QP-E2E-010 | Simulator: an order fills at the next open, a touched stop books a loss, the wallet and calendar show it | same |
| QP-E2E-011 | Simulator: no levels until the user draws them; a stroke sets stop and target, and a line can be dragged | same |
| QP-E2E-012 | Scanner backtest: opens a stock's chart with wallet and order ticket, no scan card; daily, weekly, monthly candles; its wallet is separate from the simulator's | same |
| QP-E2E-013 | Scanner: breakouts then near setups in one table (stubbed scan), chart link; phone search button; theme choice survives a reload | same |
| QP-E2E-014 | Home lists the latest market news (stubbed feed) with links; a failed load can be retried | same |
| QP-E2E-015 | A guest's wallet moves into a new account and opens on another device | `e2e/tests/accounts.spec.ts` |
| QP-E2E-016 | Signed in: the simulation and backtests are saved to the account | same |
| QP-E2E-017 | Sign-up and sign-in explain what is wrong | same |
| QP-E2E-018 | Top bar order, and the profile page on a phone | same |
| QP-E2E-019 | The demo video opens once by itself on a first visit, plays, and can be reopened | `e2e/tests/backtest.spec.ts` |
| QP-REG-001 | Leaving a results page (New backtest, logo) does not crash: chart series cleanup after the chart is removed | `e2e/tests/backtest.spec.ts` |

Retired IDs: none.

## Real-interface verification

Once Docker Compose exists, verification of user-facing changes runs the stack per
[environment.md](environment.md) and drives `apps/web` (Playwright) or the `apps/api`
HTTP surface, checking side effects (stored rows, run state) as well as responses.
