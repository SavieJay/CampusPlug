import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { assertStorageKey, type StorageProvider } from "./types";

/**
 * Stores files on local disk under UPLOAD_DIR and serves them from /media/<key>.
 * For development and single-server deployments (a VPS with a persistent disk). Serverless hosts
 * (Vercel, Netlify) lose local files between requests: use the S3-compatible provider there.
 */
export class LocalStorage implements StorageProvider {
  readonly name = "local" as const;
  private readonly root: string;

  constructor(dir: string) {
    this.root = resolve(dir);
  }

  /** Absolute path for a key, guaranteed to be inside the upload directory. */
  pathFor(key: string): string {
    assertStorageKey(key);
    const full = resolve(join(this.root, key));
    if (!full.startsWith(this.root + sep)) throw new Error("storage key escapes the upload directory");
    return full;
  }

  async put(key: string, body: Uint8Array): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }

  async read(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.pathFor(key));
    } catch {
      return null;
    }
  }

  publicUrl(key: string): string {
    assertStorageKey(key);
    return `/media/${key}`;
  }
}
