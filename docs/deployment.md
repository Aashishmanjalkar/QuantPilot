# Deployment to Cloudflare

Status: written 2026-12-27. Both Workers were built and run locally with `wrangler dev`; no real
deployment has been made yet, so the container on Cloudflare is untested.

| Part | Runs as | Config |
|---|---|---|
| Web app, and `/api` passed on to the API | Worker `quantpilot` (public) | `apps/web/wrangler.jsonc` |
| API and backtest queue consumer | Worker `quantpilot-api` (private) | `apps/api/wrangler.jsonc` |
| Quant service | Container, at most one, sleeps after 15 idle minutes | same file |
| Accounts, wallets, backtests | D1 database `quantpilot` | same file |

You need a Cloudflare account on the **Workers Paid** plan ($5 a month, plus usage beyond what it
includes).

**On Windows, deploy from GitHub** (step 5): Next.js's Cloudflare build creates symlinks, which
Windows refuses unless Developer Mode is on. The other commands work on any system.

## First deployment

Run from the repository root. `api` below stands for `pnpm --filter @quantpilot/api exec wrangler`.

1. Sign in: `api login`.
2. Create the database: `api d1 create quantpilot`. Copy the printed `database_id` into
   `apps/api/wrangler.jsonc`.
3. Create the queues: `api queues create quantpilot-backtests` and
   `api queues create quantpilot-backtests-dead`.
4. Set `WEB_URL` in `apps/api/wrangler.jsonc` to the site's address, without a trailing slash:
   `https://quantpilot.<your subdomain>.workers.dev`, or your own domain. Sign-in fails if it
   does not match the address in the browser.
5. Commit and push, then deploy in one of two ways. Both apply database migrations, then publish
   the API and the web app.
   - **From GitHub:** in the repository's Actions secrets, add `CLOUDFLARE_ACCOUNT_ID` and
     `CLOUDFLARE_API_TOKEN` (start from the "Edit Cloudflare Workers" token template and add edit
     access to D1, Queues and Containers). Then open Actions > Deploy > Run workflow. The workflow
     appears there once it is on the default branch.
   - **From a Linux or macOS machine** with Docker running: `pnpm run deploy`.

   The container can take several minutes to answer after the first deployment.
6. For Google sign-in, set up the client in [environment](environment.md#google-sign-in), then
   run `api secret put GOOGLE_CLIENT_ID` and `api secret put GOOGLE_CLIENT_SECRET`. Set both; with
   only one the API does not start.

Later deployments are step 5 alone.

## Before sharing the address

- Prices (yfinance) and headlines (Google News) are for personal use. A public or commercial site
  needs licensed sources; see [ADR-0004](adr/0004-market-data-source.md).
- Scans and backtests are open to anyone who has the address, signed in or not. One container
  limits the cost, but visitors share its speed.

## Try the Workers locally

On Linux, macOS, or Windows with Developer Mode, this runs both Workers on local storage, with the Compose quant service in place of the container.

```sh
docker build -t quantpilot-quant-dev services/quant
docker run --rm -d --name quantpilot-quant-dev -p 127.0.0.1:8000:8000 -e QUANT_DATA_PROVIDER=fixture quantpilot-quant-dev
cd apps/api
npx wrangler d1 migrations apply quantpilot --local --persist-to ../../.wrangler/state
cd ../..
pnpm --filter @quantpilot/web build:cloudflare
```

Create `apps/api/.dev.vars` with `QUANT_URL=http://localhost:8000` and
`WEB_URL=http://localhost:8787`, then:

```sh
pnpm --filter @quantpilot/api exec wrangler dev -c ../web/wrangler.jsonc -c wrangler.jsonc --persist-to ../../.wrangler/state
```

## Operations

- Logs: `api tail quantpilot-api`, or the Workers dashboard.
- Restore the database to a point in time: `api d1 time-travel restore quantpilot`.
- Copy the database: `api d1 export quantpilot --remote --output backup.sql`. It contains emails and
  password hashes; do not commit it.
