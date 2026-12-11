/**
 * The process environment without the app's own settings, for tests that build an environment from scratch.
 * CI sets some of them for the whole job (`SMS_PROVIDER=mock`, `ALLOW_MOCK_PROVIDERS`, `ALLOW_MOCK_OUTBOX`, …), and
 * they must not leak into a case that expects them unset. Keep in step with the schema in `src/lib/env.ts`.
 */
const APP_SETTINGS = [
  "ALLOW_MOCK_OUTBOX", "ALLOW_MOCK_PROVIDERS", "APP_URL", "AT_API_KEY", "AT_SANDBOX", "AT_SENDER_ID", "AT_USERNAME",
  "AUTH_SECRET", "CRON_SECRET", "DATABASE_URL", "KYC_PROVIDER", "OPAY_BASE_URL", "OPAY_MERCHANT_ID", "OPAY_PAYOUT_BASE_URL",
  "OPAY_PUBLIC_KEY", "OPAY_SECRET_KEY", "PAYMENT_PROVIDER", "PAYSTACK_BASE_URL", "PAYSTACK_SECRET_KEY", "S3_ACCESS_KEY_ID",
  "S3_BUCKET", "S3_ENDPOINT", "S3_PUBLIC_BASE_URL", "S3_REGION", "S3_SECRET_ACCESS_KEY", "SEED_DEMO_DATA", "SMS_PROVIDER",
  "STORAGE_PROVIDER", "TERMII_API_KEY", "TERMII_BASE_URL", "TERMII_SENDER_ID", "TRUSTED_PROXY_HOPS", "UPLOAD_DIR",
  "WHATSAPP_OTP_ENABLED",
];

export function envWithoutAppSettings(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...source };
  for (const key of APP_SETTINGS) delete env[key];
  return env;
}
