import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

export type Db = PrismaClient;
/** The client handed to `db.$transaction(async (tx) => …)`. */
export type DbTx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
/** Either the root client or a transaction client; services accept both. */
export type DbLike = Db | DbTx;

export function createDbClient(url = process.env.DATABASE_URL): PrismaClient {
  if (!url) throw new Error("DATABASE_URL is not set");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

const globalForPrisma = globalThis as unknown as { __campusplugPrisma?: PrismaClient };

function client(): PrismaClient {
  globalForPrisma.__campusplugPrisma ??= createDbClient();
  return globalForPrisma.__campusplugPrisma;
}

/**
 * Shared client, created on first use (so importing this module never needs DATABASE_URL, e.g. during
 * `next build`) and reused across hot reloads in development.
 */
export const db: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const c = client();
    const value = Reflect.get(c, prop, c);
    return typeof value === "function" ? value.bind(c) : value;
  },
});
