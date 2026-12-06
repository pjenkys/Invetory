import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool, withTransaction } from "./pool.js";

function resolveMigrationsDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const localMigrations = path.join(currentDir, "migrations");
  if (fsSync.existsSync(localMigrations)) {
    return localMigrations;
  }
  return path.resolve(currentDir, "../../src/db/migrations");
}

export async function runMigrations(): Promise<string[]> {
  const migrationsDir = resolveMigrationsDir();
  const entries = await fs.readdir(migrationsDir);
  const sqlFiles = entries.filter((name) => name.endsWith(".sql")).sort();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);

  const appliedRes = await pool.query<{ filename: string }>(
    "SELECT filename FROM schema_migrations",
  );
  const applied = new Set(appliedRes.rows.map((r) => r.filename));

  const newlyApplied: string[] = [];

  for (const file of sqlFiles) {
    if (applied.has(file)) {
      continue;
    }
    const sql = await fs.readFile(path.join(migrationsDir, file), "utf8");
    await withTransaction(async (client) => {
      await client.query(sql);
      await client.query(
        "INSERT INTO schema_migrations (filename) VALUES ($1)",
        [file],
      );
    });
    newlyApplied.push(file);
  }

  return newlyApplied;
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  try {
    const applied = await runMigrations();
    if (applied.length === 0) {
      console.log("Migrace: databáze je aktuální (žádné nové soubory).");
    } else {
      console.log(`Migrace dokončeny: ${applied.join(", ")}`);
    }
  } finally {
    await pool.end();
  }
}
