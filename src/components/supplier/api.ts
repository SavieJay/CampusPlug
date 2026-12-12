"use client";

import { compressImage } from "@/lib/image-compress";
import { api } from "../api";

export { api, type ApiError, type ApiResult } from "../api";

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
