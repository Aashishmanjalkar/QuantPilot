import type { Client, InStatement } from "@libsql/client";
import type { SqlDatabase, SqlStatement, SqlValue } from "./db";

// The stores' SQL over Turso (hosted SQLite), for Vercel, where a local file does not last.

class Statement implements SqlStatement {
  constructor(
    private readonly client: Client,
    private readonly sql: string,
    private readonly values: SqlValue[] = [],
  ) {}

  bind(...values: SqlValue[]): Statement {
    return new Statement(this.client, this.sql, values);
  }
  toStatement(): InStatement {
    return { sql: this.sql, args: this.values };
  }
  async first<T>(): Promise<T | null> {
    return (await this.all<T>()).results[0] ?? null;
  }
  async all<T>(): Promise<{ results: T[] }> {
    const { columns, rows } = await this.client.execute(this.toStatement());
    // Plain objects, as node:sqlite and D1 return them: callers spread and serialize rows.
    const results = rows.map((row) => Object.fromEntries(columns.map((c, i) => [c, row[i]])) as T);
    return { results };
  }
  async run() {
    const { rowsAffected } = await this.client.execute(this.toStatement());
    return { meta: { changes: rowsAffected } };
  }
}

export function createTursoDatabase(client: Client): SqlDatabase {
  return {
    prepare: (sql) => new Statement(client, sql),
    batch: (statements) =>
      client.batch(
        statements.map((s) => (s as Statement).toStatement()),
        "write",
      ),
  };
}

export interface Migration {
  name: string;
  sql: string;
}

/** Applies pending migrations, each in its own transaction. Returns the names applied. */
export async function migrateTurso(client: Client, migrations: Migration[]): Promise<string[]> {
  await client.execute("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY)");
  const { rows } = await client.execute("SELECT name FROM schema_migrations");
  const done = new Set(rows.map((r) => r.name));
  const applied: string[] = [];
  for (const { name, sql } of migrations) {
    if (done.has(name)) continue;
    const tx = await client.transaction("write");
    try {
      await tx.executeMultiple(sql);
      await tx.execute({ sql: "INSERT INTO schema_migrations (name) VALUES (?)", args: [name] });
      await tx.commit();
    } finally {
      tx.close(); // rolls back unless committed
    }
    applied.push(name);
  }
  return applied;
}
