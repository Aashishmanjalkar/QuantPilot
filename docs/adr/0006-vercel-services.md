# ADR-0006: Vercel as a second deployment target

Status: Accepted (2026-12-30). Adds to [ADR-0005](0005-sqlite-and-cloudflare.md).

## Context

The Cloudflare deployment needs a paid plan for its container. The site should also run on
Vercel, where functions have no lasting disk and stop once they have responded.

## Decision

- One Vercel project with three services (web, api, quant); the API stays on the site's origin.
- Turso (hosted SQLite) stores data, through the same `SqlDatabase` interface as `node:sqlite` and
  D1, so there is still one set of SQL and migrations.
- Backtests run after the response with `waitUntil`; unfinished runs older than 6 minutes are
  failed when read.

## Consequences

- The API has three entry points to keep in step: `server.ts`, `worker.ts` and `vercel.ts`.
- Vercel Services is in beta, so its configuration may change.
- A run is lost if its function stops; the user must start it again.

## Alternatives

- Vercel Queues: retries survive a crash, but its documentation shows no consumer for an Express
  service, and a function that consumes a queue is not public.
- Postgres: well supported on Vercel, but a second SQL dialect and set of migrations.
