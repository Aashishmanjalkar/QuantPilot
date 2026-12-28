/**
 * The part of Cloudflare D1's API the stores use. On Cloudflare the D1 binding is passed in
 * as is; elsewhere src/sqlite.ts provides the same calls over a local SQLite file, so there
 * is one set of SQL and one set of migrations.
 */
export type SqlValue = string | number | null;

export interface SqlStatement {
  bind(...values: SqlValue[]): SqlStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}

export interface SqlDatabase {
  prepare(sql: string): SqlStatement;
  /** Runs the statements in one transaction. */
  batch(statements: SqlStatement[]): Promise<unknown>;
}
