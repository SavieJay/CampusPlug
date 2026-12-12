import { env, type Env } from "@/lib/env";
import { ManualKycProvider } from "./manual";
import { MockKycProvider } from "./mock";
import type { KycProvider } from "./types";

export type { KycIdType, KycLookup, KycLookupRequest, KycProvider } from "./types";
export { KycProviderError } from "./types";
export { MockKycProvider } from "./mock";
export { ManualKycProvider } from "./manual";

export function createKycProvider(e: Env = env()): KycProvider {
  return e.KYC_PROVIDER === "manual" ? new ManualKycProvider() : new MockKycProvider();
}

let cached: KycProvider | undefined;
export function kycProvider(): KycProvider {
  cached ??= createKycProvider();
  return cached;
}
