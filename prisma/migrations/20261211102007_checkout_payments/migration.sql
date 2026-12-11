-- Milestone 4: checkout and payments (DECISIONS D42–D50).

-- CreateEnum
CREATE TYPE "PaymentIssue" AS ENUM ('UNDERPAID', 'OVERPAID', 'LATE');

-- AlterEnum: pay-on-delivery orders wait in PLACED until the supplier accepts (no money is held).
ALTER TYPE "OrderStatus" ADD VALUE 'PLACED' AFTER 'PENDING_PAYMENT';

-- AlterTable: what actually arrived, and what has to go back to the payer.
ALTER TABLE "Payment" ADD COLUMN     "amountReceivedKobo" INTEGER,
ADD COLUMN     "issue" "PaymentIssue",
ADD COLUMN     "refundDueKobo" INTEGER NOT NULL DEFAULT 0;

-- Hand-written guards (not tracked by Prisma).
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_received_amounts" CHECK (
  ("amountReceivedKobo" IS NULL OR "amountReceivedKobo" >= 0)
  AND "refundDueKobo" >= 0
  AND "refundDueKobo" <= COALESCE("amountReceivedKobo", 0)
);

-- Stock reserved by an order can never go below zero (already guarded by ProductVariant_stock_nonneg).
-- Reconciliation looks up open payments by expiry.
CREATE INDEX "Payment_status_expiresAt_idx" ON "Payment"("status", "expiresAt");
