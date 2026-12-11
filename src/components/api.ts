"use client";

/** Shape of API errors from src/server/http.ts. */
export type ApiError = { code: string; message: string; details?: { fields?: Record<string, string>; [k: string]: unknown } };
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

const OFFLINE: ApiError = { code: "offline", message: "You seem to be offline. Check your connection and try again." };

/** fetch() for our JSON APIs: sends `json` as the body and turns every failure into an ApiError. */
export async function api<T = Record<string, unknown>>(url: string, init: RequestInit & { json?: unknown } = {}): Promise<ApiResult<T>> {
  const { json, headers, ...rest } = init;
  try {
    const res = await fetch(url, {
      ...rest,
      headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body?.ok) return { ok: true, data: body as T };
    return { ok: false, error: body?.error ?? { code: `http_${res.status}`, message: "Something went wrong. Please try again." } };
  } catch {
    return { ok: false, error: OFFLINE };
  }
}
