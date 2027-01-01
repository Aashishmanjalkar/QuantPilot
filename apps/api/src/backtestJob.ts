import type { QuantClient } from "./quantClient";
import { QuantError } from "./quantClient";
import type { RunStore } from "./store";

export const MAX_ATTEMPTS = 2;

/** Starts a stored run in the background: localQueue.ts, or Cloudflare Queues in worker.ts. */
export interface Enqueuer {
  enqueue(runId: string): Promise<void>;
}

/** Queue-agnostic view of one job attempt. */
export interface JobAttempt {
  runId: string;
  /** 1-based number of this attempt. */
  attempt: number;
  maxAttempts: number;
  reportProgress(progress: number): Promise<void>;
}

/** Thrown when a failure must not be retried (caller input, bad data). */
export class PermanentJobError extends Error {}

/** Message stored when a job fails outside the processor (e.g. the database was unavailable). */
export const LOST_JOB_MESSAGE = "Backtest was interrupted; please run it again";

/**
 * Runs one backtest attempt: running -> quant /backtest -> completed.
 * On the final failed attempt (or a permanent error) the run is marked failed with a
 * user-facing message; otherwise the error is rethrown for the queue to retry.
 * Once the result is stored, later progress notifications are best-effort and can no
 * longer turn the run into a failure.
 */
export async function processBacktest(
  job: JobAttempt,
  deps: { store: RunStore; quant: QuantClient },
): Promise<void> {
  const run = await deps.store.getRun(job.runId);
  if (!run) throw new PermanentJobError(`run ${job.runId} not found`);
  if (run.status === "completed") return;

  try {
    await deps.store.markRunning(job.runId, 10);
    await job.reportProgress(10);
    const result = await deps.quant.backtest(run.strategy);
    await deps.store.markCompleted(job.runId, result);
  } catch (err) {
    const permanent = err instanceof QuantError ? !err.retryable : false;
    const lastAttempt = job.attempt >= job.maxAttempts;
    if (permanent || lastAttempt) {
      await deps.store.markFailed(job.runId, userMessage(err));
      throw new PermanentJobError(userMessage(err));
    }
    throw err;
  }

  await job.reportProgress(100).catch(() => undefined);
}

function userMessage(err: unknown): string {
  if (err instanceof QuantError) return err.message;
  return "Backtest failed due to an internal error";
}

/**
 * Runs a stored run to the end inside this process, retrying as a queue would. `stopped`
 * lets a process that is shutting down leave the run for its successor.
 */
export async function runBacktest(
  runId: string,
  deps: { store: RunStore; quant: QuantClient },
  options: {
    backoffMs?: number;
    reportProgress?: (progress: number) => Promise<void>;
    stopped?: () => boolean;
  } = {},
): Promise<void> {
  const {
    backoffMs = 2_000,
    reportProgress = (p) => deps.store.setProgress(runId, p),
    stopped = () => false,
  } = options;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS && !stopped(); attempt++) {
    if (attempt > 1) await new Promise((r) => setTimeout(r, backoffMs));
    try {
      await processBacktest({ runId, attempt, maxAttempts: MAX_ATTEMPTS, reportProgress }, deps);
      break;
    } catch (err) {
      const reason = err instanceof Error ? err.name : "unknown";
      console.error(`backtest ${runId} attempt ${attempt} failed: ${reason}`);
      if (err instanceof PermanentJobError) break;
    }
  }
  // Covers failures the job could not record itself.
  if (!stopped()) await deps.store.failIfUnfinished(runId, LOST_JOB_MESSAGE);
}
