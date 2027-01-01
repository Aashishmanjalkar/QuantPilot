# Deployment to Vercel

An alternative to [Cloudflare](deployment.md): the whole site as one Vercel project, using
[Vercel Services](https://vercel.com/docs/services) (beta). The setup is in `vercel.json`.

| Part | Runs as | Notes |
|---|---|---|
| `apps/web` | Service `web` (public) | |
| `apps/api` | Service `api`, reached at `/api` on the site's own address | Entry point `apps/api/src/vercel.ts` |
| `services/quant` | Service `quant` (private; only the API reaches it, through `QUANT_URL`) | Entry point `quant/vercel.py`; price cache in `/tmp`, lost when the function stops |
| Accounts, wallets, backtests | [Turso](https://vercel.com/marketplace/tursocloud/database), hosted SQLite | Same SQL and migrations as elsewhere |

## First deployment

1. Import the GitHub repository in Vercel. Keep **Root Directory** at the repository root, where
   `vercel.json` is, and choose **Services** as the framework preset if asked. For an existing
   project, change these under Settings > Build and Deployment.
2. Under Storage, add a Turso database and connect it to the project. It sets
   `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`; if it uses other names, add these two yourself.
3. Deploy. The API's build applies pending database migrations first, so it fails without step 2.
4. Optional, under Settings > Environment Variables, then redeploy:
   - `WEB_URL`: the site's address, for a custom domain. Default: the project's production domain.
   - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: Google sign-in; set both or neither. Register
     `<site address>/api/auth/google/callback` ([environment](environment.md#google-sign-in)).

Do not set `QUANT_URL` or `NEXT_PUBLIC_API_URL`.

## How it differs

- Backtests run in the API function after it has responded (`waitUntil`), for at most 300 seconds.
  Vercel Queues is not used: its documentation shows no consumer for an Express service. A run
  whose function was stopped is marked failed when it is next opened, 6 minutes after its last
  update.
- There is no WebSocket; the results page polls, as on Cloudflare.
- Preview deployments use the same database as production, migrations included, unless you give
  the Preview environment its own `TURSO_*` values. Google sign-in works only on `WEB_URL`.
- Python is pinned to 3.12 in `services/quant/.python-version`, matching the Docker image.

## Before sharing the address

The [Cloudflare notes](deployment.md#before-sharing-the-address) apply here too. Vercel's Hobby
plan is for non-commercial use only. Yahoo may limit requests from Vercel's addresses.
