import { TEST_DATABASE_URL } from "../support/test-db";

// Point every module (including the shared `db` client) at the test database.
process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.AUTH_SECRET ??= "test-secret-test-secret-test-secret-0123456789";
process.env.SMS_PROVIDER = "mock";
