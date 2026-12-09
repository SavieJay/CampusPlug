import { env } from "@/lib/env";
import { LocalStorage } from "./local";
import { S3Storage } from "./s3";
import type { StorageProvider } from "./types";

export type { StorageProvider } from "./types";
export { LocalStorage } from "./local";

let cached: StorageProvider | undefined;

export function storageProvider(): StorageProvider {
  if (cached) return cached;
  const e = env();
  cached =
    e.STORAGE_PROVIDER === "s3"
      ? new S3Storage({
          endpoint: e.S3_ENDPOINT!,
          bucket: e.S3_BUCKET!,
          region: e.S3_REGION,
          accessKeyId: e.S3_ACCESS_KEY_ID!,
          secretAccessKey: e.S3_SECRET_ACCESS_KEY!,
          publicBaseUrl: e.S3_PUBLIC_BASE_URL!,
        })
      : new LocalStorage(e.UPLOAD_DIR);
  return cached;
}

/** The local provider when it's the active one (the /media route serves only local files). */
export function localStorageIfActive(): LocalStorage | null {
  const s = storageProvider();
  return s instanceof LocalStorage ? s : null;
}
