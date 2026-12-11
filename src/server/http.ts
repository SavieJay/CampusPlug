import "server-only";
import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";
import { env } from "@/lib/env";
import { clientIpFromHeaders } from "@/lib/request-ip";
import { AppError } from "./errors";
import { getCurrentUser } from "./auth/current";
import { canAccessArea, type Area } from "./auth/rbac";
import type { SessionUser } from "./auth/sessions";

export function jsonError(code: string, message: string, status = 400, details?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, error: { code, message, ...(details ? { details } : {}) } }, { status });
}

/** Wraps a route handler: maps AppError/ZodError to JSON errors and hides unexpected errors. */
export function handler<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return async (...args: Args): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      // Next's own control flow (e.g. a GET handler reading cookies or headers bails out of prerendering
      // so it runs per request): never turn that into an error response.
      unstable_rethrow(err);
      if (err instanceof AppError) return jsonError(err.code, err.message, err.status, err.details);
      if (err instanceof ZodError) {
        const fields: Record<string, string> = {};
        for (const issue of err.issues) fields[issue.path.join(".") || "_"] ??= issue.message;
        return jsonError("validation_failed", "Please check the highlighted fields", 422, { fields });
      }
      console.error("[api] unexpected error", err);
      return jsonError("internal_error", "Something went wrong. Please try again.", 500);
    }
  };
}

/** Reads and validates a JSON body. Rejects bodies over `maxBytes`. */
export async function readJson<T>(request: Request, schema: ZodType<T>, maxBytes = 16_384): Promise<T> {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > maxBytes) throw new AppError("payload_too_large", "Request is too large", 413);
  const text = await request.text();
  if (text.length > maxBytes) throw new AppError("payload_too_large", "Request is too large", 413);
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new AppError("invalid_json", "Request body must be JSON", 400);
  }
  return schema.parse(data);
}

/**
 * CSRF defence for cookie-authenticated mutations: browsers always send Origin on cross-site POSTs,
 * so reject any request whose Origin does not match the host it was sent to.
 */
export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) {
    if (request.headers.get("sec-fetch-site") === "cross-site") throw new AppError("bad_origin", "Cross-site request blocked", 403);
    return;
  }
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new AppError("bad_origin", "Cross-site request blocked", 403);
  }
  if (!host || originHost !== host) throw new AppError("bad_origin", "Cross-site request blocked", 403);
}

/** Client IP for rate limiting; see `clientIpFromHeaders` for why the right-most hops are used. */
export function clientIp(request: Request): string | null {
  return clientIpFromHeaders(request.headers, env().TRUSTED_PROXY_HOPS);
}

export async function requireApiUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AppError("unauthorized", "Please sign in", 401);
  return user;
}

export async function requireApiArea(area: Area): Promise<SessionUser> {
  const user = await requireApiUser();
  if (!canAccessArea(user, area)) throw new AppError("forbidden", "You don't have access to this", 403);
  return user;
}

/** Suppliers and resellers: the people with earnings to withdraw. */
export async function requireApiEarner(): Promise<SessionUser> {
  const user = await requireApiUser();
  if (!canAccessArea(user, "supplier") && !canAccessArea(user, "reseller")) throw new AppError("forbidden", "You don't have access to this", 403);
  return user;
}
