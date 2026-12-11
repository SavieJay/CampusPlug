import type { KycLookup, KycProvider } from "./types";

/**
 * Stand-in for a real BVN/NIN provider (Dojah, Prembly, Smile ID, …) until a contract is signed: every
 * check waits for an admin, who confirms the number and name by hand (D65). A real provider implements
 * `KycProvider.lookup` and is picked with `KYC_PROVIDER`.
 */
export class ManualKycProvider implements KycProvider {
  readonly name = "manual";
  async lookup(): Promise<KycLookup> {
    return { status: "manual", providerRef: null };
  }
}
