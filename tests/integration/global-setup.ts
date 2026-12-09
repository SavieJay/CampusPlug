import { createDbClient } from "../../src/server/db";
import { seedReference } from "../../prisma/seed";
import { resetTestDatabase, TEST_DATABASE_URL } from "../support/test-db";

/** Runs once before all integration tests: fresh schema from migrations + reference data. */
export default async function setup() {
  await resetTestDatabase(TEST_DATABASE_URL);
  const db = createDbClient(TEST_DATABASE_URL);
  try {
    await seedReference(db);
  } finally {
    await db.$disconnect();
  }
}
