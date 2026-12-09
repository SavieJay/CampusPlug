-- Fee structure, delivery and pay-on-delivery decisions (DECISIONS D19-D22), boosts, OPay.
-- Generated from the schema diff, then edited by hand: the enum value and fee columns are renamed in
-- place so existing data survives, and the hand-written guards affected by the change are recreated.

-- CreateEnum
CREATE TYPE "PaymentPurpose" AS ENUM ('ORDER', 'BOOST');

-- CreateEnum
CREATE TYPE "BoostStatus" AS ENUM ('PENDING_PAYMENT', 'ACTIVE', 'EXPIRED', 'CANCELLED', 'REFUNDED');

-- AlterEnum (renamed in place so existing rows keep their value)
ALTER TYPE "DeliveryMethod" RENAME VALUE 'CAMPUS_RUNNER' TO 'CAMPUS_DELIVERY';

-- AlterEnum
ALTER TYPE "PaymentProvider" ADD VALUE 'OPAY';

-- AlterEnum
BEGIN;
CREATE TYPE "LedgerAccountType_new" AS ENUM ('BUYER_PAYMENTS', 'ESCROW', 'SUPPLIER_BALANCE', 'RESELLER_BALANCE', 'PLATFORM_REVENUE', 'REFUNDS', 'PAYOUTS_IN_TRANSIT', 'GATEWAY_FEES');
ALTER TABLE "LedgerAccount" ALTER COLUMN "type" TYPE "LedgerAccountType_new" USING ("type"::text::"LedgerAccountType_new");
ALTER TYPE "LedgerAccountType" RENAME TO "LedgerAccountType_old";
ALTER TYPE "LedgerAccountType_new" RENAME TO "LedgerAccountType";
DROP TYPE "LedgerAccountType_old";
COMMIT;

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LedgerTxnType" ADD VALUE 'POD_SETTLED';
ALTER TYPE "LedgerTxnType" ADD VALUE 'BOOST_PURCHASED';

-- AlterEnum
BEGIN;
CREATE TYPE "PayoutSource_new" AS ENUM ('SUPPLIER', 'RESELLER');
ALTER TABLE "Payout" ALTER COLUMN "source" TYPE "PayoutSource_new" USING ("source"::text::"PayoutSource_new");
ALTER TYPE "PayoutSource" RENAME TO "PayoutSource_old";
ALTER TYPE "PayoutSource_new" RENAME TO "PayoutSource";
DROP TYPE "PayoutSource_old";
COMMIT;

-- AlterTable
ALTER TABLE "Campus" RENAME COLUMN "defaultRunnerFeeKobo" TO "defaultDeliveryFeeKobo";

-- AlterTable
ALTER TABLE "DeliveryZone" RENAME COLUMN "runnerFeeKobo" TO "deliveryFeeKobo";

-- AlterTable (the old Order_amounts CHECK references the dropped column; it is recreated below)
ALTER TABLE "Order" DROP CONSTRAINT "Order_amounts";
ALTER TABLE "Order" DROP COLUMN "supplierFeeKobo";

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "purpose" "PaymentPurpose" NOT NULL DEFAULT 'ORDER',
ADD COLUMN     "transferAccountName" TEXT,
ADD COLUMN     "transferAccountNumber" TEXT,
ADD COLUMN     "transferBankName" TEXT;

-- AlterTable
ALTER TABLE "LedgerTransaction" ADD COLUMN     "boostId" TEXT;

-- AlterTable (PlatformConfig_ranges references the dropped column; it is recreated below)
ALTER TABLE "PlatformConfig" DROP CONSTRAINT "PlatformConfig_ranges";
ALTER TABLE "PlatformConfig" DROP COLUMN "supplierFlatFeeKobo",
ADD COLUMN     "boostSlotsPerPage" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "podMaxSupplierDebtKobo" INTEGER NOT NULL DEFAULT 2000000,
ALTER COLUMN "platformFeeBps" SET DEFAULT 200;

-- CreateTable
CREATE TABLE "SupplierDeliveryRate" (
    "id" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "campusId" TEXT NOT NULL,
    "method" "DeliveryMethod" NOT NULL,
    "feeKobo" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierDeliveryRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoostPlan" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "durationHours" INTEGER NOT NULL,
    "priceKobo" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BoostPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductBoost" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "priceKobo" INTEGER NOT NULL,
    "durationHours" INTEGER NOT NULL,
    "status" "BoostStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "paidFromBalance" BOOLEAN NOT NULL DEFAULT false,
    "paymentId" TEXT,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductBoost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupplierDeliveryRate_supplierId_campusId_method_key" ON "SupplierDeliveryRate"("supplierId", "campusId", "method");

-- CreateIndex
CREATE INDEX "ProductBoost_status_endsAt_idx" ON "ProductBoost"("status", "endsAt");

-- CreateIndex
CREATE INDEX "ProductBoost_productId_status_idx" ON "ProductBoost"("productId", "status");

-- AddForeignKey
ALTER TABLE "SupplierDeliveryRate" ADD CONSTRAINT "SupplierDeliveryRate_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "SupplierProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierDeliveryRate" ADD CONSTRAINT "SupplierDeliveryRate_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "Campus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTransaction" ADD CONSTRAINT "LedgerTransaction_boostId_fkey" FOREIGN KEY ("boostId") REFERENCES "ProductBoost"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductBoost" ADD CONSTRAINT "ProductBoost_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductBoost" ADD CONSTRAINT "ProductBoost_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "SupplierProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductBoost" ADD CONSTRAINT "ProductBoost_planId_fkey" FOREIGN KEY ("planId") REFERENCES "BoostPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductBoost" ADD CONSTRAINT "ProductBoost_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ───────────── Data: the platform fee is now 2% of the reseller margin (D19) ─────────────
-- Only rewrites the old default; an admin-chosen value is left alone.
UPDATE "PlatformConfig" SET "platformFeeBps" = 200 WHERE "platformFeeBps" = 1000;

-- ───────────── Guards (hand-written; Prisma does not track these) ─────────────

-- The supplier earns the base price and the delivery fee; the reseller earns the margin less the platform fee.
ALTER TABLE "Order" ADD CONSTRAINT "Order_amounts" CHECK (
  "itemsBaseKobo" > 0
  AND "itemsMarginKobo" >= 0
  AND "deliveryFeeKobo" >= 0
  AND "totalKobo" = "itemsBaseKobo" + "itemsMarginKobo" + "deliveryFeeKobo"
  AND "platformFeeKobo" BETWEEN 0 AND "itemsMarginKobo"
  AND "resellerEarningsKobo" = "itemsMarginKobo" - "platformFeeKobo"
  AND "supplierEarningsKobo" = "itemsBaseKobo" + "deliveryFeeKobo"
  AND "refundedKobo" BETWEEN 0 AND "totalKobo"
);

ALTER TABLE "PlatformConfig" ADD CONSTRAINT "PlatformConfig_ranges" CHECK (
  "platformFeeBps" BETWEEN 0 AND 10000
  AND "minPayoutKobo" >= 0
  AND "autoCompleteHours" > 0
  AND "disputeWindowHours" > 0
  AND "paymentTimeoutMinutes" > 0
  AND "maxOrderKobo" > 0
  AND "podMaxOrderKobo" >= 0
  AND "podTrustedMinOrders" >= 0
  AND "podMaxSupplierDebtKobo" >= 0
  AND "boostSlotsPerPage" BETWEEN 0 AND 10
);

ALTER TABLE "SupplierDeliveryRate" ADD CONSTRAINT "SupplierDeliveryRate_fee_nonneg"
  CHECK ("feeKobo" >= 0);

ALTER TABLE "BoostPlan" ADD CONSTRAINT "BoostPlan_values"
  CHECK ("priceKobo" > 0 AND "durationHours" > 0);

ALTER TABLE "ProductBoost" ADD CONSTRAINT "ProductBoost_values" CHECK (
  "priceKobo" > 0
  AND "durationHours" > 0
  AND ("startsAt" IS NULL OR "endsAt" IS NULL OR "endsAt" > "startsAt")
  AND ("status" <> 'ACTIVE' OR ("startsAt" IS NOT NULL AND "endsAt" IS NOT NULL))
);
