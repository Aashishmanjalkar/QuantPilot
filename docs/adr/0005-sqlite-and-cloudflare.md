# ADR-0005: SQLite storage, one codebase for Docker and Cloudflare

Status: Accepted (2026-12-27). Replaces the storage and queue parts of
[ADR-0001](0001-monorepo-and-service-split.md) (Prisma, Postgres, BullMQ, Redis) and the cache
part of [ADR-0004](0004-market-data-source.md).

## Context

Accounts need a database, the owner does not want to run one, and the site should be hosted on
Cloudflare. Cloudflare has no Postgres or Redis of its own, Workers cannot run BullMQ's
long-lived workers, and pandas with yfinance does not run in a Worker.

## Decision

- **SQLite everywhere.** Locally a file through Node's built-in `node:sqlite`; on Cloudflare D1,
  its managed SQLite. The stores use the few D1 calls in `apps/api/src/db.ts`, which
  `sqlite.ts` provides locally, so SQL and migrations exist once. No ORM.
- **Two entry points, one Express app.** `server.ts` runs a queue in the process and a
  WebSocket; `worker.ts` uses Cloudflare Queues, and the results page polls.
- **The quant service is a Cloudflare Container** built from the same Dockerfile.
- **One public origin.** The web Worker passes `/api` to a private API Worker, so the session
  cookie is first-party even on `workers.dev`.
- **Own session cookies, not JWT.** A session can be ended on the server.

## Consequences

- Nothing to administer locally: no database containers and no required settings.
- The local API must be a single process. That fits one machine; Cloudflare covers scale.
- D1 limits a row to 2 MB, so results are stored in parts and wallets are capped below it.
- Containers need the Workers Paid plan ($5 a month, plus usage beyond what it includes).
- The container's price cache is lost when it sleeps, so the first scan after a quiet time is
  slow. Yahoo may also limit requests from Cloudflare's addresses.
- The container uses Cloudflare's default scheduling policy, which is marked deprecated without
  an end date. Its replacement was in beta, lacks `max_instances`, and does not support the
  `Container` class. An application cannot switch policy later; it must be replaced, which is
  cheap because the container keeps no lasting data.

## Alternatives

- Hosted Postgres (Neon, Supabase): another account and service to look after.
- SQLite file in a Cloudflare Container: its disk is erased when the container stops.
- Prisma with its D1 adapter: a second migration path and a larger bundle for few queries.
- A hosted auth service: less code, but user data would live with another provider.
