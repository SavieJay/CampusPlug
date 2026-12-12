import { afterEach, describe, expect, it } from "vitest";
import { env, resetEnvCache } from "@/lib/env";
import { envWithoutAppSettings } from "../support/env";

describe("production environment (deployment checklist)", () => {
  const original = { ...process.env };
  afterEach(() => {
    process.env = { ...original };
    resetEnvCache();
  });

  const prod = (vars: Record<string, string>) => {
    process.env = {
      ...envWithoutAppSettings(original),
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://u:p@db:5432/x",
      AUTH_SECRET: "x".repeat(40),
      ALLOW_MOCK_PROVIDERS: "true",
      ...vars,
    };
    resetEnvCache();
    return env;
  };

  it("needs an https APP_URL, except on localhost (CI and e2e)", () => {
    expect(prod({ APP_URL: "http://campusplug.ng" })).toThrow(/APP_URL must be https/);
    expect(prod({ APP_URL: "http://10.0.0.5:3000" })).toThrow(/APP_URL must be https/);
    expect(prod({ APP_URL: "http://localhost.evil.ng" })).toThrow(/APP_URL must be https/);
    expect(prod({ APP_URL: "https://campusplug.ng" })().APP_URL).toBe("https://campusplug.ng");
    expect(prod({ APP_URL: "http://localhost:3100" })().APP_URL).toBe("http://localhost:3100");
  });

  it("refuses mock identity checks unless mocks are explicitly allowed", () => {
    expect(prod({ APP_URL: "https://campusplug.ng", ALLOW_MOCK_PROVIDERS: "false", SMS_PROVIDER: "termii", TERMII_API_KEY: "k", TERMII_SENDER_ID: "CampusPlug", PAYMENT_PROVIDER: "paystack", PAYSTACK_SECRET_KEY: "sk", KYC_PROVIDER: "mock" })).toThrow(/KYC_PROVIDER=mock/);
    expect(prod({ APP_URL: "https://campusplug.ng", ALLOW_MOCK_PROVIDERS: "false", SMS_PROVIDER: "termii", TERMII_API_KEY: "k", TERMII_SENDER_ID: "CampusPlug", PAYMENT_PROVIDER: "paystack", PAYSTACK_SECRET_KEY: "sk", KYC_PROVIDER: "manual" })().KYC_PROVIDER).toBe("manual");
  });
});
