# QuantPilot

AI-powered stock strategy backtesting SaaS: describe a trading strategy in plain
English, get it parsed into a validated strategy definition, backtested on historical
data, and explained.

For development tasks, use the installed agent-engineering skill matching the requested
outcome. Use `deliver-change` for full implementation; use the relevant phase skill
for narrower requests. Read the [project workflow guide](docs/agent-engineering.md) for
routing and applicable standards during planning, implementation, verification, and
review. Explicit task limits and project authorities govern. Report a missing skill;
do not treat this reference as permission to install or publish.

## Built so far

As of 2026-12-27. How each part works is in [architecture](docs/architecture.md) ("As built").

| Feature | Where in the UI |
|---|---|
| Market home: price chart with volume (Nifty 50 by default), company-name search, latest market news, and a demo video that opens on the first visit | `/` |
| Strategy backtests: RSI, and channel breakout with an optional stop loss | `/strategies`, `/strategies/rsi`, `/strategies/breakout` |
| Backtest results: live progress, metrics, equity curve, candles with trade markers | `/backtests/[id]` |
| Breakout scanner: Nifty 200 or 500 as of any past day, N-day or all-time high | `/scanner` |
| Replay of one scanned stock from the scan day, with its own wallet | `/scanner/backtest` |
| Accounts: Google or email sign-in; wallets and backtests saved per user | `/profile` |
| Paper-trading simulator: stop and target drawn on the chart, step by day, week or month | `/simulator`, `/simulator/wallet` |

**Not built yet:** plain-English strategy parsing, AI result explanation (there is no LLM
code at all), password reset and email verification, and plan limits. The intro above describes the goal.

## Commands

Run from the repository root; use `corepack pnpm` if `pnpm` is not on PATH.

- `docker compose up -d --build --wait`: full stack, web on port 3000. Settings are
  optional; see [environment](docs/environment.md).
- `pnpm check`: generated-code check, lint, format, types and unit tests.
- `pnpm test:integration`: API tests on in-memory SQLite, no Docker.
- `pnpm test:e2e`: needs the running stack; see [testing](docs/testing.md).
- `pnpm run deploy`: publishes to Cloudflare (from Linux, or the Deploy workflow; not plain
  Windows). Read [deployment](docs/deployment.md) first. Vercel deploys from `vercel.json`
  instead; see [Vercel deployment](docs/deployment-vercel.md).
- In `services/quant`: `pytest`, `ruff check .`, `ruff format --check .`, `mypy`.

## Easy to get wrong

- The strategy and result schema lives in `services/quant/src/quant/schema.py`. After
  changing it, run `python scripts/export_schema.py` there, then `pnpm generate`. Never edit
  `packages/shared/schema` or `packages/shared/src/generated` by hand.
- No lookahead: a signal at one bar's close fills at the next bar's open. This and the other
  rules (QP-STD-001 to 008) are in [engineering](docs/engineering.md).
- Fill rules exist twice: backtests in `services/quant/src/quant/engine.py`, the simulator in
  `apps/web/src/lib/simulator.ts`. Check both when a rule changes.
- Simulator wallets are saved in `localStorage` for guests and in the account when signed in
  (`apps/web/src/lib/walletSync.ts`). Both validate with `packages/shared/src/sim.ts`, so a
  changed shape must still load saved wallets.
- The API has three entry points: `apps/api/src/server.ts` (local, Docker), `worker.ts`
  (Cloudflare) and `vercel.ts` (Vercel). A new dependency of `createApp` must be wired in all
  three. Code they share must not import `sqlite.ts`, `localQueue.ts` or `ws.ts`, which run only
  locally.
- SQL runs on `node:sqlite`, D1 and Turso (`apps/api/src/db.ts`). Change tables with a new file in
  `apps/api/migrations`; never edit one that has been applied. D1 rows are limited to 2 MB.
- `/scanner/backtest` reuses the simulator's components; check both pages after changing them.
- The demo video is a recording of the scanner and replay pages. After a visible change to them, run
  `pnpm demo:record` (needs the running stack with live prices).
- Colors are CSS variables in `apps/web/src/app/globals.css`, set for both light and dark.
  Green and red are only for prices and P&L.

When a feature lands, update this list, `README.md` and `docs/architecture.md` in the same change.
