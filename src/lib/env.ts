import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0", ""])
  .optional()
  .transform((v) => v === "true" || v === "1");

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    DATABASE_URL: z.string().url(),
    APP_URL: z.string().url().default("http://localhost:3000"),
    /** HMAC key for OTP codes, IP hashes and delivery codes. 32+ random characters. */
    AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
    /** Proxies in front of the app that append to X-Forwarded-For (1 on Vercel/Render/Fly/single Nginx). */
    TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),

    SMS_PROVIDER: z.enum(["mock", "termii", "africastalking"]).default("mock"),
    WHATSAPP_OTP_ENABLED: bool,
    TERMII_API_KEY: z.string().optional(),
    TERMII_SENDER_ID: z.string().optional(),
    TERMII_BASE_URL: z.string().url().default("https://api.ng.termii.com"),
    AT_USERNAME: z.string().optional(),
    AT_API_KEY: z.string().optional(),
    AT_SENDER_ID: z.string().optional(),
    AT_SANDBOX: bool,

    /** Where product photos are stored: local disk (dev, single server) or S3-compatible storage. */
    STORAGE_PROVIDER: z.enum(["local", "s3"]).default("local"),
    UPLOAD_DIR: z.string().default("./uploads"),
    S3_ENDPOINT: z.string().url().optional(),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().default("auto"),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    /** Public base URL for stored objects, e.g. https://media.campusplug.ng (an R2 custom domain or CDN). */
    S3_PUBLIC_BASE_URL: z.string().url().optional(),

    /** Lets a production build expose the mock SMS outbox. For CI/E2E only; never set on a real deployment. */
    ALLOW_MOCK_OUTBOX: bool,
    /** Required to run production with mock providers (e.g. a demo deployment). */
    ALLOW_MOCK_PROVIDERS: bool,
  })
  .superRefine((env, ctx) => {
    if (env.SMS_PROVIDER === "termii" && (!env.TERMII_API_KEY || !env.TERMII_SENDER_ID)) {
      ctx.addIssue({ code: "custom", message: "TERMII_API_KEY and TERMII_SENDER_ID are required when SMS_PROVIDER=termii" });
    }
    if (env.SMS_PROVIDER === "africastalking" && (!env.AT_USERNAME || !env.AT_API_KEY)) {
      ctx.addIssue({ code: "custom", message: "AT_USERNAME and AT_API_KEY are required when SMS_PROVIDER=africastalking" });
    }
    if (env.WHATSAPP_OTP_ENABLED && env.SMS_PROVIDER === "africastalking") {
      ctx.addIssue({ code: "custom", message: "WhatsApp OTP needs SMS_PROVIDER=termii (or mock)" });
    }
    if (
      env.STORAGE_PROVIDER === "s3" &&
      (!env.S3_ENDPOINT || !env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY || !env.S3_PUBLIC_BASE_URL)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "STORAGE_PROVIDER=s3 needs S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY and S3_PUBLIC_BASE_URL",
      });
    }
    if (env.NODE_ENV === "production" && env.SMS_PROVIDER === "mock" && !env.ALLOW_MOCK_PROVIDERS) {
      ctx.addIssue({ code: "custom", message: "SMS_PROVIDER=mock in production needs ALLOW_MOCK_PROVIDERS=true" });
    }
  });

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

/** Parsed, validated environment. Parsed lazily so `next build` works without runtime secrets. */
export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".") || "env"}: ${i.message}`).join("\n");
      throw new Error(`Invalid environment configuration:\n${issues}`);
    }
    cached = parsed.data;
  }
  return cached;
}

/** For tests only. */
export function resetEnvCache() {
  cached = undefined;
}

/** The mock SMS outbox is readable over HTTP only when no real SMS can be sent and we are not on a real deployment. */
export function isMockOutboxExposed(e: Env = env()): boolean {
  return e.SMS_PROVIDER === "mock" && (e.NODE_ENV !== "production" || e.ALLOW_MOCK_OUTBOX);
}
