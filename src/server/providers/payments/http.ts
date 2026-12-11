import { PaymentGatewayError, type GatewayName } from "./types";

/** JSON over HTTPS with a timeout. Network errors and 5xx are retryable; 4xx are not. */
export async function gatewayFetch(
  provider: GatewayName,
  url: string,
  init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string },
  timeoutMs = 15_000,
): Promise<{ status: number; json: unknown }> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
  } catch (err) {
    throw new PaymentGatewayError(`${provider} request failed: ${(err as Error).message}`, provider, true);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    throw new PaymentGatewayError(`${provider} returned non-JSON (HTTP ${res.status})`, provider, res.status >= 500);
  }
  if (res.status >= 500) throw new PaymentGatewayError(`${provider} HTTP ${res.status}`, provider, true);
  return { status: res.status, json };
}

export function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : typeof value === "number" ? String(value) : null;
}

/** A non-negative integer amount in kobo, or null. */
export function koboField(value: unknown): number | null {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
}
