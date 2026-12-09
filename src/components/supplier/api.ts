"use client";

import { compressImage } from "@/lib/image-compress";

/** Shape of API errors from src/server/http.ts. */
export type ApiError = { code: string; message: string; details?: { fields?: Record<string, string>; [k: string]: unknown } };
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

const OFFLINE: ApiError = { code: "offline", message: "You seem to be offline. Check your connection and try again." };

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

export type PreparedPhoto = { blob: Blob; previewUrl: string; bytes: number };

const MAX_RAW_UPLOAD = 2 * 1024 * 1024;

/** Compresses a picked photo on the phone. Falls back to the original if it's small enough. */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  let blob: Blob;
  try {
    blob = await compressImage(file);
  } catch {
    if (file.size > MAX_RAW_UPLOAD) throw new Error("This photo couldn't be processed on your phone. Try another photo or a screenshot of it.");
    blob = file;
  }
  return { blob, previewUrl: URL.createObjectURL(blob), bytes: blob.size };
}

export type UploadedImage = { id: string; url: string; thumbUrl: string | null };

export function uploadPhoto(productId: string, blob: Blob) {
  return api<{ image: UploadedImage }>(`/api/supplier/products/${productId}/images`, {
    method: "POST",
    headers: { "Content-Type": blob.type || "application/octet-stream" },
    body: blob,
  });
}

export function formatKB(bytes: number) {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
