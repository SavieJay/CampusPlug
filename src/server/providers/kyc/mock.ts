import type { KycLookup, KycLookupRequest, KycProvider } from "./types";

/**
 * Test identity records (D65). Numbers ending 0000 don't exist; ending 1111 belong to someone else
 * ("Chukwuemeka Obi"); ending 2222 need a manual check; any other number belongs to whoever asks.
 */
export class MockKycProvider implements KycProvider {
  readonly name = "mock";

  async lookup(req: KycLookupRequest): Promise<KycLookup> {
    const ref = `mock_${req.reference}`;
    if (req.idNumber.endsWith("0000")) return { status: "not_found", providerRef: ref };
    if (req.idNumber.endsWith("1111")) return { status: "found", nameOnRecord: "CHUKWUEMEKA OBI", providerRef: ref };
    if (req.idNumber.endsWith("2222")) return { status: "manual", providerRef: ref };
    return { status: "found", nameOnRecord: req.fullName.toUpperCase(), providerRef: ref };
  }
}

