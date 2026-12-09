import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://localhost:${PORT}`;

/**
 * End-to-end tests run against a production build on mock providers:
 *   npm run build && npm run test:e2e
 * The database in DATABASE_URL must be migrated and seeded.
 * Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to use an installed Chrome instead of `npx playwright install chromium`.
 */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "mobile-360",
      use: {
        ...devices["Pixel 5"],
        // The brief's minimum supported width.
        viewport: { width: 360, height: 740 },
        launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
          ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
          : {},
      },
    },
  ],
  webServer: {
    command: `npm run start -- -p ${PORT}`,
    url: `${baseURL}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: {
      SMS_PROVIDER: "mock",
      // Every test signs up fresh numbers from this one machine, which would hit the 20-codes-per-IP
      // hourly limit. That limit has its own unit and integration tests.
      TRUSTED_PROXY_HOPS: "0",
      ALLOW_MOCK_PROVIDERS: "true",
      ALLOW_MOCK_OUTBOX: "true",
      APP_URL: baseURL,
    },
  },
});
