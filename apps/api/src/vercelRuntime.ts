import { LOST_JOB_MESSAGE, runBacktest, type Enqueuer } from "./backtestJob";
import type { QuantClient } from "./quantClient";
import type { RunStore, RunView } from "./store";

// What running the API as a Vercel Function changes; vercel.ts wires it up.

/** vercel.json's limit for the API function, plus a margin. No run can still be working. */
export const STALE_RUN_MS = 6 * 60_000;

/**
 * Runs a backtest after the response is sent. `keepAlive` (Vercel's waitUntil) stops the
 * function being suspended before the run finishes.
 */
export function createBackgroundQueue(
  deps: { store: RunStore; quant: QuantClient },
  keepAlive: (work: Promise<void>) => void,
  options: { backoffMs?: number } = {},
): Enqueuer {
  return {
    async enqueue(runId) {
      keepAlive(
        runBacktest(runId, deps, options).catch((err: unknown) => {
          console.error(`backtest ${runId} lost: ${err instanceof Error ? err.name : "unknown"}`);
        }),
      );
    },
  };
}

/**
 * A function that is stopped mid-run leaves the run unfinished, and nothing resumes it.
 * Reading such a run marks it failed, so the results page does not wait for ever.
 */
export function expireStaleRuns(store: RunStore, now: () => number = Date.now): RunStore {
  const stale = (run: RunView) =>
    (run.status === "queued" || run.status === "running") &&
    now() - Date.parse(run.updatedAt) > STALE_RUN_MS;
  return {
    ...store,
    async getRun(id) {
      const run = await store.getRun(id);
      if (!run || !stale(run)) return run;
      await store.failIfUnfinished(id, LOST_JOB_MESSAGE);
      return store.getRun(id);
    },
  };
}

/** The settings of `loadConfig` that follow from Vercel's own variables. */
export function vercelEnv(env: Record<string, string | undefined>): Record<string, unknown> {
  const url = (host: string | undefined) => (host ? `https://${host}` : undefined);
  const webUrl = env.WEB_URL || url(env.VERCEL_PROJECT_PRODUCTION_URL);
  // One project serves the site and /api, under every address Vercel gives a deployment.
  const origins = [
    webUrl,
    url(env.VERCEL_PROJECT_PRODUCTION_URL),
    url(env.VERCEL_BRANCH_URL),
    url(env.VERCEL_URL),
  ].filter(Boolean);
  return {
    ...env,
    WEB_URL: webUrl,
    API_URL: webUrl,
    CORS_ORIGIN: [...new Set(origins)].join(",") || undefined,
  };
}
