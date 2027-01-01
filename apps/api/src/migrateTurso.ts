import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@libsql/client/web";
import { migrateTurso } from "./turso";

// Run by the Vercel build (vercel.json), before the new code serves requests.
const url = process.env.TURSO_DATABASE_URL;
if (!url) throw new Error("Invalid environment configuration: TURSO_DATABASE_URL");

const dir = join(import.meta.dirname, "../migrations");
const migrations = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") }));

const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
const applied = await migrateTurso(client, migrations);
console.log(applied.length ? `applied: ${applied.join(", ")}` : "no pending migrations");
client.close();
