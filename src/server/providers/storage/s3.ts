import { AwsClient } from "aws4fetch";
import { assertStorageKey, type StorageProvider } from "./types";

/**
 * S3-compatible object storage: Cloudflare R2, DigitalOcean Spaces, AWS S3, MinIO. Objects are
 * public-read through `publicBaseUrl` (a bucket domain or CDN) and immutable, so they're cached forever.
 */
export class S3Storage implements StorageProvider {
  readonly name = "s3" as const;
  private readonly client: AwsClient;

  constructor(
    private readonly opts: {
      endpoint: string;
      bucket: string;
      region: string;
      accessKeyId: string;
      secretAccessKey: string;
      publicBaseUrl: string;
    },
  ) {
    this.client = new AwsClient({
      accessKeyId: opts.accessKeyId,
      secretAccessKey: opts.secretAccessKey,
      region: opts.region,
      service: "s3",
    });
  }

  objectUrl(key: string): string {
    assertStorageKey(key);
    return `${this.opts.endpoint.replace(/\/+$/, "")}/${this.opts.bucket}/${key}`;
  }

  async put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    const res = await this.client.fetch(this.objectUrl(key), {
      method: "PUT",
      body: new Blob([new Uint8Array(body)], { type: contentType }),
      headers: { "Content-Type": contentType, "Cache-Control": "public, max-age=31536000, immutable" },
    });
    if (!res.ok) throw new Error(`storage upload failed: ${res.status} ${await res.text().catch(() => "")}`.trim());
  }

  async delete(key: string): Promise<void> {
    const res = await this.client.fetch(this.objectUrl(key), { method: "DELETE" });
    if (!res.ok && res.status !== 404) throw new Error(`storage delete failed: ${res.status}`);
  }

  publicUrl(key: string): string {
    assertStorageKey(key);
    return `${this.opts.publicBaseUrl.replace(/\/+$/, "")}/${key}`;
  }
}
