import { describe, expect, it } from "vitest";
import { isTopRated, ratingSummary, storeBadges, supplierBadges } from "@/lib/badges";
import { namesMatch } from "@/lib/names";
import { splitAfterRefund } from "@/lib/refund-split";
import { MockKycProvider } from "@/server/providers/kyc/mock";

// The worked example from PLAN §3: buyer pays 2,000 = supplier 1,700 + reseller 270 + platform 30 (naira).
const order = { totalKobo: 200_000, supplierEarningsKobo: 170_000, resellerEarningsKobo: 27_000, platformFeeKobo: 3_000 };

describe("splitAfterRefund (D59)", () => {
  it("no refund keeps the order's own split", () => {
    expect(splitAfterRefund(order, 0)).toEqual({ refundKobo: 0, supplierKobo: 170_000, resellerKobo: 27_000, platformKobo: 3_000 });
  });

  it("a partial refund comes out of the supplier's share first", () => {
    expect(splitAfterRefund(order, 50_000)).toEqual({ refundKobo: 50_000, supplierKobo: 120_000, resellerKobo: 27_000, platformKobo: 3_000 });
  });

  it("past the supplier's share, from the reseller, then the platform", () => {
    expect(splitAfterRefund(order, 180_000)).toEqual({ refundKobo: 180_000, supplierKobo: 0, resellerKobo: 17_000, platformKobo: 3_000 });
    expect(splitAfterRefund(order, 198_000)).toEqual({ refundKobo: 198_000, supplierKobo: 0, resellerKobo: 0, platformKobo: 2_000 });
  });

  it("a full refund leaves nobody anything", () => {
    expect(splitAfterRefund(order, 200_000)).toEqual({ refundKobo: 200_000, supplierKobo: 0, resellerKobo: 0, platformKobo: 0 });
  });

  it("always adds up to the total", () => {
    for (const r of [1, 999, 50_001, 169_999, 170_000, 170_001, 196_999, 197_001, 199_999]) {
      const s = splitAfterRefund(order, r);
      expect(s.refundKobo + s.supplierKobo + s.resellerKobo + s.platformKobo).toBe(order.totalKobo);
      expect(Math.min(s.supplierKobo, s.resellerKobo, s.platformKobo)).toBeGreaterThanOrEqual(0);
    }
  });

  it("refuses refunds outside 0..total, fractions of a kobo, and shares that don't add up", () => {
    expect(() => splitAfterRefund(order, -1)).toThrow();
    expect(() => splitAfterRefund(order, 200_001)).toThrow();
    expect(() => splitAfterRefund(order, 1.5)).toThrow();
    expect(() => splitAfterRefund({ ...order, platformFeeKobo: 2_999 }, 0)).toThrow();
  });
});

describe("badges and ratings (D61, D62)", () => {
  it("averages to one decimal, nothing without ratings", () => {
    expect(ratingSummary(0, 0)).toBeNull();
    expect(ratingSummary(14, 3)).toEqual({ average: 4.7, count: 3 });
  });

  it("top rated needs 5+ ratings averaging 4.5+", () => {
    expect(isTopRated(20, 4)).toBe(false);
    expect(isTopRated(23, 5)).toBe(true);
    expect(isTopRated(22, 5)).toBe(false);
  });

  it("suppliers are verified by KYC; stores by a checked student", () => {
    expect(supplierBadges({ kycStatus: "VERIFIED", ratingSum: 50, ratingCount: 10 })).toEqual(["verified_supplier", "top_rated"]);
    expect(supplierBadges({ kycStatus: "PENDING", ratingSum: 0, ratingCount: 0 })).toEqual([]);
    expect(storeBadges({ isVerifiedStudent: true, ratingSum: 3, ratingCount: 1 })).toEqual(["verified_student"]);
  });
});

describe("namesMatch (D65)", () => {
  it("two words in common, in any order, ignoring case and accents", () => {
    expect(namesMatch("Titi Adebayo", "ADEBAYO TITILOPE TITI")).toBe(true);
    expect(namesMatch("Adébáyọ̀ Titi", "TITI ADEBAYO")).toBe(true);
    expect(namesMatch("Tunde Bello", "BELLO, BABATUNDE OLUWASEUN")).toBe(false);
  });

  it("someone else's record doesn't match", () => {
    expect(namesMatch("Titi Adebayo", "CHUKWUEMEKA OBI")).toBe(false);
    expect(namesMatch("", "CHUKWUEMEKA OBI")).toBe(false);
  });

  it("a one-word name needs that word", () => {
    expect(namesMatch("Kemi", "OKAFOR KEMI GRACE")).toBe(true);
  });
});

describe("mock KYC provider", () => {
  const kyc = new MockKycProvider();
  const ask = (idNumber: string) => kyc.lookup({ idType: "BVN", idNumber, fullName: "Titi Adebayo", reference: "t" });

  it("follows the documented test numbers", async () => {
    expect((await ask("22222220000")).status).toBe("not_found");
    expect(await ask("22222221111")).toMatchObject({ status: "found", nameOnRecord: "CHUKWUEMEKA OBI" });
    expect((await ask("22222222222")).status).toBe("manual");
    expect(await ask("22233344455")).toMatchObject({ status: "found", nameOnRecord: "TITI ADEBAYO" });
  });
});
