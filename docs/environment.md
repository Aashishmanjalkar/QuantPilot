# Environment

Status: updated 2026-12-27, when SQLite replaced Postgres and Redis
([ADR-0005](adr/0005-sqlite-and-cloudflare.md)).

## Quick start

```sh
docker compose up -d --build --wait
# web: http://localhost:3000  api: http://localhost:4000  (quant is internal only)
```

No settings are needed. To change any, copy `.env.example` to `.env`. Set `QUANT_DATA_PROVIDER=fixture` to run offline against the synthetic `DEMO` ticker.

Use `localhost`, not `127.0.0.1`: the browser keeps the session cookie for the site
`localhost`, so sign-in does not work on the other address.

Coming from the Postgres version: run `docker compose up -d --build --wait --remove-orphans` once
to stop the old database containers. Old backtests are not carried over; they stay in the
`quantpilot_pgdata` volume until you delete it.

Local development without Docker: run `pnpm install`, then
`uvicorn quant.main:app --port 8000` in `services/quant` (after `pip install -e ".[dev]"`),
`pnpm --filter @quantpilot/api dev` with `QUANT_URL=http://localhost:8000` set, and
`pnpm --filter @quantpilot/web dev`. The API creates `apps/api/data/quantpilot.db` and its tables.

## Google sign-in

Without this, only email sign-in is offered.

1. In the [Google Cloud console](https://console.cloud.google.com/auth/clients), create an OAuth
   client of type **Web application**.
2. Add the authorized redirect URI `http://localhost:4000/api/auth/google/callback`. For a
   deployed site add `https://<your site>/api/auth/google/callback` too.
3. Put the client ID and secret in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and
   run `docker compose up -d` again.

pnpm is pinned through `packageManager`; use `corepack pnpm` if `pnpm` is not on PATH.

## Toolchain

Node.js 22+ with pnpm, Python 3.12+, Docker with Compose, Git.
Exact versions are pinned in `package.json` (`engines`, `packageManager`) and
`services/quant/pyproject.toml`; those files are the authority.

## Services (Docker Compose)

| Service | Purpose |
|---|---|
| `api` | `apps/api`; accounts, wallets and backtests in the `appdata` volume. Back this one up |
| `quant` | `services/quant` (internal network only); price cache in the `pricecache` volume, safe to delete |
| `web` | `apps/web` |

## Configuration and secrets

- Each service reads env vars; `.env.example` files list every variable with placeholders.
- Real `.env` files are git-ignored (QP-STD-006). Secrets are the Google client secret
  and, later, the Claude API key.

## Isolation and cleanup

- Integration tests use in-memory SQLite. E2E runs use their own Compose project, so they do not
  touch development data: `docker compose -p quantpilot-e2e` with alternate `*_PORT` values.
- Remove containers and volumes a verification run created (`docker compose down -v`
  for that project only) and keep logs needed as evidence.
