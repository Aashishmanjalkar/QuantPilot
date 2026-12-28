import {
  LOST_JOB_MESSAGE,
  MAX_ATTEMPTS,
  PermanentJobError,
  processBacktest,
  type Enqueuer,
} from "./backtestJob";
import type { QuantClient } from "./quantClient";
import type { RunStore } from "./store";

/** Notifies subscribers that a run changed; listeners re-read the run from the store. */
export interface RunEvents {
  subscribe(runId: string, listener: () => void): () => void;
}

export interface LocalQueue extends Enqueuer, RunEvents {
  /** Queues again whatever a previous process left unfinished. */
  resume(): Promise<void>;
  /** Starts no more runs; the next process resumes them. */
  close(): void;
}

const CONCURRENCY = 2;

/**
 * Runs backtests inside the API process. The database is the queue's memory: a run is
 * stored before it is queued, so a restart loses nothing. One API process only.
 */
export function createLocalQueue(
  deps: { store: RunStore; quant: QuantClient },
  options: { backoffMs?: number } = {},
): LocalQueue {
  const backoffMs = options.backoffMs ?? 2_000;
  const waiting: string[] = [];
  const listeners = new Map<string, Set<() => void>>();
  let active = 0;
  let closed = false;

  const notify = (runId: string) => {
    for (const l of listeners.get(runId) ?? []) l();
  };

  async function attemptRun(runId: string): Promise<void> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS && !closed; attempt++) {
      if (attempt > 1) await new Promise((r) => setTimeout(r, backoffMs));
      try {
        await processBacktest(
          {
            runId,
            attempt,
            maxAttempts: MAX_ATTEMPTS,
            reportProgress: async (p) => {
              await deps.store.setProgress(runId, p);
              notify(runId);
            },
          },
          deps,
        );
        return;
      } catch (err) {
        const reason = err instanceof Error ? err.name : "unknown";
        console.error(`backtest ${runId} attempt ${attempt} failed: ${reason}`);
        if (err instanceof PermanentJobError) return;
      }
    }
  }

  async function work(runId: string) {
    try {
      await attemptRun(runId);
      // Covers failures the job could not record itself.
      if (!closed) await deps.store.failIfUnfinished(runId, LOST_JOB_MESSAGE);
    } catch (err) {
      console.error(`backtest ${runId} lost: ${err instanceof Error ? err.name : "unknown"}`);
    } finally {
      active--;
      notify(runId);
      startNext();
    }
  }

  function startNext() {
    while (!closed && active < CONCURRENCY) {
      const runId = waiting.shift();
      if (runId === undefined) return;
      active++;
      void work(runId);
    }
  }

  return {
    async enqueue(runId) {
      waiting.push(runId);
      startNext();
    },
    async resume() {
      waiting.push(...(await deps.store.unfinishedRunIds()));
      startNext();
    },
    subscribe(runId, listener) {
      const set = listeners.get(runId) ?? new Set();
      set.add(listener);
      listeners.set(runId, set);
      return () => {
        set.delete(listener);
        if (set.size === 0) listeners.delete(runId);
      };
    },
    close() {
      closed = true;
    },
  };
}
