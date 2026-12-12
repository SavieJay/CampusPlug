/**
 * The background worker (PLAN §1): runs the scheduled jobs every minute until stopped.
 *   npm run worker
 * Checks open payments and payouts with the provider, closes expired payment windows (stock goes back),
 * refunds orders not accepted in time, completes delivered orders, ends boosts. On hosts without a
 * long-running process, call POST /api/cron/run instead (see .env.example).
 */
import "dotenv/config";
import { env } from "../src/lib/env";
import { createDbClient } from "../src/server/db";
import { runScheduledJobs } from "../src/server/jobs";
import { createPaymentGateway } from "../src/server/providers/payments";
import { createSmsProvider } from "../src/server/providers/sms";

const INTERVAL_MS = 60_000;

async function main() {
  const e = env();
  const db = createDbClient();
  const deps = { db, gateway: createPaymentGateway(e), secret: e.AUTH_SECRET, notify: { db, sms: createSmsProvider(e), appUrl: e.APP_URL } };
  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  console.info(`[worker] started (payments: ${deps.gateway.name}); running every ${INTERVAL_MS / 1000}s`);
  while (!stopping) {
    const started = Date.now();
    try {
      const result = await runScheduledJobs(deps);
      // Log only runs that did something.
      if (Object.values(result as Record<string, unknown>).some((v) => (typeof v === "number" ? v > 0 : Array.isArray(v) && v.length > 0))) console.info("[worker]", JSON.stringify(result));
    } catch (err) {
      console.error("[worker] run failed:", err);
    }
    const wait = Math.max(1_000, INTERVAL_MS - (Date.now() - started));
    for (let waited = 0; waited < wait && !stopping; waited += 500) await new Promise((r) => setTimeout(r, 500));
  }
  await db.$disconnect();
  console.info("[worker] stopped");
}

void main();
