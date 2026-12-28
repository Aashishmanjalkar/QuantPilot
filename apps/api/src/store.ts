import { randomUUID } from "node:crypto";
import type { BacktestResult, Strategy } from "@quantpilot/shared";
import type { SqlDatabase } from "./db";

export type RunStatus = "queued" | "running" | "completed" | "failed";

export interface RunView {
  id: string;
  status: RunStatus;
  progress: number;
  strategy: Strategy;
  result: BacktestResult | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One line of a user's backtest list. */
export interface RunSummary {
  id: string;
  status: RunStatus;
  name: string;
  ticker: string;
  startDate: string;
  endDate: string;
  totalReturnPct: number | null;
  createdAt: string;
}

/** Persistence for backtest runs. */
export interface RunStore {
  /** `userId` null: a run made without signing in. */
  createRun(strategy: Strategy, userId?: string | null): Promise<RunView>;
  getRun(id: string): Promise<RunView | null>;
  /** A user's latest runs, newest first. */
  listRuns(userId: string, limit: number): Promise<RunSummary[]>;
  /** Runs still queued or running, oldest first. */
  unfinishedRunIds(): Promise<string[]>;
  markRunning(id: string, progress: number): Promise<void>;
  setProgress(id: string, progress: number): Promise<void>;
  markCompleted(id: string, result: BacktestResult): Promise<void>;
  /** Marks the run failed unless it already completed. */
  markFailed(id: string, error: string): Promise<void>;
  /** Marks the run failed only if it is still queued or running (reconciliation). */
  failIfUnfinished(id: string, error: string): Promise<void>;
}

interface RunRow {
  id: string;
  strategy: string;
  status: RunStatus;
  progress: number;
  total_return_pct: number | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

/** Characters per stored part; at most 3 bytes each, so a part stays under D1's 2 MB row. */
const PART_CHARS = 500_000;

export function createRunStore(db: SqlDatabase, partChars = PART_CHARS): RunStore {
  const now = () => new Date().toISOString();
  // Rows were validated before they were written; JSON columns are read back as stored.
  const view = (row: RunRow, result: BacktestResult | null): RunView => ({
    id: row.id,
    status: row.status,
    progress: row.progress,
    strategy: JSON.parse(row.strategy) as Strategy,
    result,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

  return {
    async createRun(strategy, userId = null) {
      const at = now();
      const row: RunRow = {
        id: randomUUID(),
        strategy: JSON.stringify(strategy),
        status: "queued",
        progress: 0,
        total_return_pct: null,
        error: null,
        created_at: at,
        updated_at: at,
      };
      await db
        .prepare(
          "INSERT INTO backtest_runs (id, user_id, strategy, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(row.id, userId, row.strategy, at, at)
        .run();
      return view(row, null);
    },
    async getRun(id) {
      const row = await db
        .prepare("SELECT * FROM backtest_runs WHERE id = ?")
        .bind(id)
        .first<RunRow>();
      if (!row) return null;
      if (row.status !== "completed") return view(row, null);
      const { results: parts } = await db
        .prepare("SELECT data FROM backtest_results WHERE run_id = ? ORDER BY part")
        .bind(id)
        .all<{ data: string }>();
      return view(row, JSON.parse(parts.map((p) => p.data).join("")) as BacktestResult);
    },
    async listRuns(userId, limit) {
      const { results } = await db
        .prepare("SELECT * FROM backtest_runs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?")
        .bind(userId, limit)
        .all<RunRow>();
      return results.map((row) => {
        const s = JSON.parse(row.strategy) as Strategy;
        return {
          id: row.id,
          status: row.status,
          name: s.name,
          ticker: s.ticker,
          startDate: s.start_date,
          endDate: s.end_date,
          totalReturnPct: row.total_return_pct,
          createdAt: row.created_at,
        };
      });
    },
    async unfinishedRunIds() {
      const { results } = await db
        .prepare(
          "SELECT id FROM backtest_runs WHERE status IN ('queued', 'running') ORDER BY created_at",
        )
        .all<{ id: string }>();
      return results.map((r) => r.id);
    },
    async markRunning(id, progress) {
      await db
        .prepare(
          "UPDATE backtest_runs SET status = 'running', progress = ?, error = NULL, updated_at = ? WHERE id = ?",
        )
        .bind(progress, now(), id)
        .run();
    },
    async setProgress(id, progress) {
      await db
        .prepare("UPDATE backtest_runs SET progress = ?, updated_at = ? WHERE id = ?")
        .bind(progress, now(), id)
        .run();
    },
    async markCompleted(id, result) {
      const json = JSON.stringify(result);
      const parts = [];
      for (let i = 0; i * partChars < json.length; i++) {
        parts.push(
          db
            .prepare("INSERT INTO backtest_results (run_id, part, data) VALUES (?, ?, ?)")
            .bind(id, i, json.slice(i * partChars, (i + 1) * partChars)),
        );
      }
      await db.batch([
        db.prepare("DELETE FROM backtest_results WHERE run_id = ?").bind(id),
        ...parts,
        db
          .prepare(
            "UPDATE backtest_runs SET status = 'completed', progress = 100, error = NULL, total_return_pct = ?, updated_at = ? WHERE id = ?",
          )
          .bind(result.metrics.total_return_pct, now(), id),
      ]);
    },
    async markFailed(id, error) {
      // Never overwrite a completed run.
      await db
        .prepare(
          "UPDATE backtest_runs SET status = 'failed', error = ?, updated_at = ? WHERE id = ? AND status <> 'completed'",
        )
        .bind(error, now(), id)
        .run();
    },
    async failIfUnfinished(id, error) {
      await db
        .prepare(
          "UPDATE backtest_runs SET status = 'failed', error = ?, updated_at = ? WHERE id = ? AND status IN ('queued', 'running')",
        )
        .bind(error, now(), id)
        .run();
    },
  };
}
