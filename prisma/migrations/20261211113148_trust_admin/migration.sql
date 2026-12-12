-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('OWED', 'SENDING', 'SENT');

-- AlterEnum
ALTER TYPE "LedgerTxnType" ADD VALUE 'REFUND_SENT';

-- AlterEnum
ALTER TYPE "OtpPurpose" ADD VALUE 'REFUND_ACCOUNT';

-- AlterTable
ALTER TABLE "Dispute" ADD COLUMN     "sellerRespondedAt" TIMESTAMP(3),
ADD COLUMN     "sellerResponse" TEXT;

-- AlterTable
ALTER TABLE "LedgerTransaction" ADD COLUMN     "refundId" TEXT;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "moderationNote" TEXT;

-- AlterTable
ALTER TABLE "Report" ADD COLUMN     "actionNote" TEXT,
ADD COLUMN     "reporterIpHash" TEXT;

-- AlterTable
ALTER TABLE "Storefront" ADD COLUMN     "suspendedAt" TIMESTAMP(3),
ADD COLUMN     "suspendedReason" TEXT;

-- CreateTable
CREATE TABLE "Refund" (
    "id" TEXT NOT NULL,
    "orderId" TEXT,
    "paymentId" TEXT,
    "buyerPhone" TEXT NOT NULL,
    "amountKobo" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'OWED',
    "bankCode" TEXT,
    "bankName" TEXT,
    "accountNumber" TEXT,
    "accountName" TEXT,
    "provider" "PaymentProvider",
    "reference" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "providerTransferCode" TEXT,
    "failureReason" TEXT,
    "manualNote" TEXT,
    "sentById" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Refund_reference_key" ON "Refund"("reference");

-- CreateIndex
CREATE INDEX "Refund_status_createdAt_idx" ON "Refund"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Refund_orderId_idx" ON "Refund"("orderId");

-- CreateIndex
CREATE INDEX "Refund_paymentId_idx" ON "Refund"("paymentId");

-- CreateIndex
CREATE INDEX "Report_productId_idx" ON "Report"("productId");

-- CreateIndex
CREATE INDEX "Report_storefrontId_idx" ON "Report"("storefrontId");

-- CreateIndex
CREATE INDEX "Report_reporterIpHash_createdAt_idx" ON "Report"("reporterIpHash", "createdAt");

-- AddForeignKey
ALTER TABLE "LedgerTransaction" ADD CONSTRAINT "LedgerTransaction_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "Refund"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ───────────── Milestone 6: trust and admin (DECISIONS D59–D66). Hand-written below. ─────────────

ALTER TABLE "Refund" ADD CONSTRAINT "Refund_values" CHECK (
  "amountKobo" > 0
  AND "attempts" >= 0
  AND ("status" <> 'SENT' OR "sentAt" IS NOT NULL)
  AND ("status" <> 'SENDING' OR "reference" IS NOT NULL)
);

-- One identity number verifies one account only (D65).
CREATE UNIQUE INDEX "KycCheck_one_verified_per_id" ON "KycCheck" ("idNumberHash") WHERE "status" = 'VERIFIED';

-- Refunds already owed (Milestones 4–5 recorded them on the payment only): one row for an order that wasn't
-- filled, and one for the rest (wrong amounts). Nothing had been sent yet.
INSERT INTO "Refund" ("id", "orderId", "paymentId", "buyerPhone", "amountKobo", "reason", "createdAt", "updatedAt")
SELECT 'rf' || substr(md5(random()::text || o."id"), 1, 23), o."id", p."id", p."buyerPhone", o."refundedKobo", 'order_not_filled', o."updatedAt", NOW()
FROM "Order" o JOIN "Payment" p ON p."id" = o."paymentId"
WHERE o."status" = 'REFUNDED' AND o."refundedKobo" > 0;

INSERT INTO "Refund" ("id", "orderId", "paymentId", "buyerPhone", "amountKobo", "reason", "createdAt", "updatedAt")
SELECT 'rf' || substr(md5(random()::text || p."id"), 1, 23),
       (SELECT o."id" FROM "Order" o WHERE o."paymentId" = p."id" LIMIT 1),
       p."id", p."buyerPhone",
       p."refundDueKobo" - COALESCE((SELECT SUM(r."amountKobo") FROM "Refund" r WHERE r."paymentId" = p."id"), 0),
       CASE p."issue" WHEN 'UNDERPAID' THEN 'underpaid' WHEN 'LATE' THEN 'late' ELSE 'overpaid' END,
       p."updatedAt", NOW()
FROM "Payment" p
WHERE p."refundDueKobo" - COALESCE((SELECT SUM(r."amountKobo") FROM "Refund" r WHERE r."paymentId" = p."id"), 0) > 0;
