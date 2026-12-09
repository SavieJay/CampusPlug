import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://campusplug:campusplug@localhost:5432/campusplug_test";

const MIGRATIONS_DIR = join(__dirname, "../../prisma/migrations");

/**
 * Recreates the public schema and applies every migration.sql in order, so tests run against the exact
 * production DDL, triggers included (DECISIONS D12). Refuses to touch a database whose name lacks "test".
 */
export async function resetTestDatabase(url = TEST_DATABASE_URL) {
  const dbName = new URL(url).pathname.slice(1);
  if (!/test/i.test(dbName)) throw new Error(`Refusing to reset "${dbName}": test database names must contain "test"`);

  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("SET client_min_messages TO warning");
    await client.query("DROP SCHEMA IF EXISTS public CASCADE");
    await client.query("CREATE SCHEMA public");
    const dirs = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    for (const dir of dirs) {
      await client.query(readFileSync(join(MIGRATIONS_DIR, dir, "migration.sql"), "utf8"));
    }
  } finally {
    await client.end();
  }
}
