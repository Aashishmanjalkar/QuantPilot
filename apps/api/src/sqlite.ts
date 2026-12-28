import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SqlDatabase, SqlStatement, SqlValue } from "./db";

const MIGRATIONS_DIR = join(import.meta.dirname, "../migrations");

class Statement implements SqlStatement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly values: SqlValue[] = [],
  ) {}

  bind(...values: SqlValue[]): Statement {
    return new Statement(this.db, this.sql, values);
  }
  async first<T>(): Promise<T | null> {
    return (this.db.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
  }
  async all<T>(): Promise<{ results: T[] }> {
    return { results: this.db.prepare(this.sql).all(...this.values) as T[] };
  }
  async run() {
    return this.runSync();
  }
  runSync(): { meta: { changes: number } } {
    const { changes } = this.db.prepare(this.sql).run(...this.values);
    return { meta: { changes: Number(changes) } };
  }
}

/** Opens (creating if needed) a SQLite file, or `:memory:`, and applies pending migrations. */
export function openSqlite(path: string): SqlDatabase & { close(): void } {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(db);
  return {
    prepare: (sql) => new Statement(db, sql),
    async batch(statements) {
      transaction(db, () => {
        for (const s of statements) (s as Statement).runSync();
      });
    },
    close: () => db.close(),
  };
}

function transaction(db: DatabaseSync, work: () => void): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    work();
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function migrate(db: DatabaseSync): void {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY)");
  const done = new Set(
    db
      .prepare("SELECT name FROM schema_migrations")
      .all()
      .map((r) => r.name),
  );
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    if (done.has(file)) continue;
    transaction(db, () => {
      db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
      db.prepare("INSERT INTO schema_migrations (name) VALUES (?)").run(file);
    });
  }
}
