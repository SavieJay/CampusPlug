import { readdirSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/server/auth/sessions";
import { createDbClient } from "@/server/db";

/**
 * Admin authorization (PLAN §6 milestone 6, DECISIONS D66): every handler under /api/admin is called as a
 * signed-out visitor, as each other role, as a suspended admin and cross-site. None may get past the
 * check, and nothing may change. Routes are found on disk, so a new admin route is covered automatically.
 */
const auth = vi.hoisted(() => ({ user: null as SessionUser | null }));
vi.mock("@/server/auth/current", () => ({ getCurrentUser: async () => auth.user }));

const db = createDbClient();
afterAll(() => db.$disconnect());

const ROOT = path.resolve(import.meta.dirname, "../../src/app/api/admin");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
type Handler = (request: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

const routes: { route: string; method: string; fn: Handler }[] = [];

function user(roles: SessionUser["roles"], status: SessionUser["status"] = "ACTIVE"): SessionUser {
  return { id: "user-auth-test", phone: "+2348099999999", name: "Auth Test", roles, locale: "en", status, homeCampusId: null, isVerifiedStudent: false, privacyConsentAt: new Date() };
}

function request(route: string, method: string, origin: string | null = "https://app.test") {
  const url = `https://app.test/api/admin/${route.replace(/\[(\w+)\]/g, "x$1")}`;
  const headers = new Headers({ host: "app.test", "content-type": "application/json" });
  if (origin) headers.set("origin", origin);
  else headers.set("sec-fetch-site", "cross-site");
  return new Request(url, { method, headers, body: method === "GET" ? undefined : JSON.stringify({ decision: "approve", outcome: "refund", note: "authorization test" }) });
}

const ctx = () => ({ params: Promise.resolve({ id: "xid", orderId: "xorder", placeId: "xplace" }) });

beforeAll(async () => {
  const files = readdirSync(ROOT, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("route.ts"));
  for (const file of files) {
    const mod = (await import(path.join(ROOT, file))) as Record<string, unknown>;
    for (const method of METHODS) {
      if (typeof mod[method] === "function") routes.push({ route: path.dirname(file), method, fn: mod[method] as Handler });
    }
  }
});

describe("admin APIs refuse everyone but active admins", () => {
  it("finds the admin routes, all built on adminHandler", () => {
    expect(routes.length).toBeGreaterThanOrEqual(17);
    expect(routes.map((r) => `${r.method} ${r.route}`)).toEqual(expect.arrayContaining(["POST disputes/[orderId]", "POST refunds/[id]", "PUT config", "POST users/[id]"]));
  });

  const cases: { who: string; user: SessionUser | null; status: number; origin?: string | null }[] = [
    { who: "signed out", user: null, status: 401 },
    { who: "a supplier", user: user(["SUPPLIER"]), status: 403 },
    { who: "a reseller and runner", user: user(["RESELLER", "RUNNER"]), status: 403 },
    { who: "a suspended admin", user: user(["ADMIN"], "SUSPENDED"), status: 403 },
    { who: "an admin, from another site", user: user(["ADMIN"]), status: 403, origin: "https://evil.example" },
    { who: "an admin, cross-site without an origin", user: user(["ADMIN"]), status: 403, origin: null },
  ];

  for (const c of cases) {
    it(`${c.who}: ${c.status} from every handler, and nothing is written`, async () => {
      auth.user = c.user;
      const auditsBefore = await db.auditLog.count();
      for (const r of routes) {
        const res = await r.fn(request(r.route, r.method, c.origin === undefined ? "https://app.test" : c.origin), ctx());
        expect(res.status, `${r.method} /api/admin/${r.route}`).toBe(c.status);
        const body = (await res.json()) as { ok?: boolean };
        expect(body.ok, `${r.method} /api/admin/${r.route}`).not.toBe(true);
      }
      expect(await db.auditLog.count()).toBe(auditsBefore);
    });
  }

  it("an active admin gets through to the handler", async () => {
    auth.user = user(["ADMIN"]);
    const banks = routes.find((r) => r.route === "banks" && r.method === "GET")!;
    const res = await banks.fn(request("banks", "GET"), ctx());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, banks: expect.any(Array) });
    // Past the check, a bad body is a validation error (not 401/403).
    const config = routes.find((r) => r.route === "config" && r.method === "PUT")!;
    expect((await config.fn(request("config", "PUT"), ctx())).status).toBe(422);
  });
});

it("every admin route file uses adminHandler", async () => {
  const { readFileSync } = await import("node:fs");
  const files = readdirSync(ROOT, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("route.ts"));
  for (const file of files) {
    const exported = [...readFileSync(path.join(ROOT, file), "utf8").matchAll(/export (?:const|async function|function) (\w+)(?: = (\w+)\()?/g)];
    expect(exported.length, file).toBeGreaterThan(0);
    for (const [, name, wrapper] of exported) expect(`${file} ${name} = ${wrapper}`).toBe(`${file} ${name} = adminHandler`);
  }
});
