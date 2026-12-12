-- Milestone 5: fulfilment and payouts (DECISIONS D51–D58).

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "deliveryCodeAttempts" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Payout" ADD COLUMN     "lastCheckedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PlatformConfig" ADD COLUMN     "acceptTimeoutHours" INTEGER NOT NULL DEFAULT 24;

-- CreateIndex
CREATE INDEX "Order_runnerId_status_idx" ON "Order"("runnerId", "status");

-- Guards (hand-written).
ALTER TABLE "Order" ADD CONSTRAINT "Order_delivery_code_attempts" CHECK ("deliveryCodeAttempts" BETWEEN 0 AND 100);

ALTER TABLE "PlatformConfig" DROP CONSTRAINT "PlatformConfig_ranges";
ALTER TABLE "PlatformConfig" ADD CONSTRAINT "PlatformConfig_ranges" CHECK (
  "platformFeeBps" BETWEEN 0 AND 10000
  AND "minPayoutKobo" >= 0
  AND "autoCompleteHours" > 0
  AND "acceptTimeoutHours" > 0
  AND "disputeWindowHours" > 0
  AND "paymentTimeoutMinutes" > 0
  AND "maxOrderKobo" > 0
  AND "podMaxOrderKobo" >= 0
  AND "podTrustedMinOrders" >= 0
  AND "podMaxSupplierDebtKobo" >= 0
  AND "boostSlotsPerPage" BETWEEN 0 AND 10
);

-- One payout in flight per user and source: a second request can't race the first for the same balance.
CREATE UNIQUE INDEX "Payout_one_open_per_source" ON "Payout" ("userId", "source") WHERE "status" IN ('REQUESTED', 'PROCESSING');
