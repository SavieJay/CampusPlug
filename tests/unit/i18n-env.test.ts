import { afterEach, describe, expect, it } from "vitest";
import { env, isMockOutboxExposed, resetEnvCache } from "@/lib/env";
import { translate } from "@/lib/i18n";
import { en, pcm } from "@/lib/i18n/messages";
import { envWithoutAppSettings } from "../support/env";

describe("i18n", () => {
  it("interpolates variables", () => {
    expect(translate("en", "dashboard.title", { name: "Ada" })).toBe("Hi Ada");
    expect(translate("pcm", "dashboard.title", { name: "Ada" })).toBe("How far, Ada");
  });

  it("falls back to English for missing Pidgin strings", () => {
    expect(translate("pcm", "onboarding.storeSlug")).toBe(en["onboarding.storeSlug"]);
  });

  it("Pidgin strings use the same placeholders as English", () => {
    const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const [key, value] of Object.entries(pcm)) {
      expect(placeholders(value!), key).toEqual(placeholders(en[key as keyof typeof en]));
    }
  });
});

describe("environment validation", () => {
  const original = { ...process.env };
  afterEach(() => {
    process.env = { ...original };
    resetEnvCache();
  });

  function setEnv(vars: Record<string, string | undefined>) {
    process.env = { ...envWithoutAppSettings(original), DATABASE_URL: "postgresql://u:p@localhost:5432/x", AUTH_SECRET: "x".repeat(40), ...vars };
    resetEnvCache();
  }

  it("refuses mock SMS in production unless explicitly allowed", () => {
    setEnv({ NODE_ENV: "production", SMS_PROVIDER: "mock" });
    expect(() => env()).toThrow(/ALLOW_MOCK_PROVIDERS/);
    setEnv({ NODE_ENV: "production", SMS_PROVIDER: "mock", ALLOW_MOCK_PROVIDERS: "true" });
    expect(env().SMS_PROVIDER).toBe("mock");
  });

  it("requires provider keys for real SMS providers", () => {
    setEnv({ SMS_PROVIDER: "termii" });
    expect(() => env()).toThrow(/TERMII_API_KEY/);
  });

  it("requires a long AUTH_SECRET", () => {
    setEnv({ AUTH_SECRET: "short" });
    expect(() => env()).toThrow(/AUTH_SECRET/);
  });

  it("exposes the mock outbox only in development with mock SMS, or when explicitly allowed", () => {
    setEnv({ NODE_ENV: "development", SMS_PROVIDER: "mock" });
    expect(isMockOutboxExposed()).toBe(true);
    setEnv({ NODE_ENV: "production", SMS_PROVIDER: "mock", ALLOW_MOCK_PROVIDERS: "true" });
    expect(isMockOutboxExposed()).toBe(false);
    setEnv({ NODE_ENV: "production", SMS_PROVIDER: "mock", ALLOW_MOCK_PROVIDERS: "true", ALLOW_MOCK_OUTBOX: "true" });
    expect(isMockOutboxExposed()).toBe(true);
    setEnv({ NODE_ENV: "development", SMS_PROVIDER: "termii", TERMII_API_KEY: "k", TERMII_SENDER_ID: "CampusPlug" });
    expect(isMockOutboxExposed()).toBe(false);
  });
});
