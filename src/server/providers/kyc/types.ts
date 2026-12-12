/**
 * Identity checks against BVN or NIN records (PLAN §2, DECISIONS D65). A provider only looks the number
 * up and says whose it is; deciding whether that's the user is ours (`namesMatch`).
 */
export type KycIdType = "BVN" | "NIN";

/** `fullName` is the name the user gave us; some providers match it themselves (the mock echoes it). */
export type KycLookupRequest = { idType: KycIdType; idNumber: string; fullName: string; reference: string };

export type KycLookup =
  /** The number exists; this is the name on the record. */
  | { status: "found"; nameOnRecord: string; providerRef: string | null }
  /** No record for that number. */
  | { status: "not_found"; providerRef: string | null }
  /** The provider can't say now: an admin checks it by hand. */
  | { status: "manual"; providerRef: string | null };

export interface KycProvider {
  readonly name: string;
  lookup(req: KycLookupRequest): Promise<KycLookup>;
}

export class KycProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KycProviderError";
  }
}
