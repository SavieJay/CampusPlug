-- CreateEnum
CREATE TYPE "AccountNameReview" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "BankAccount" ADD COLUMN     "nameReviewReason" TEXT,
ADD COLUMN     "nameReviewRequest" TEXT,
ADD COLUMN     "nameReviewRequestedAt" TIMESTAMP(3),
ADD COLUMN     "nameReviewStatus" "AccountNameReview",
ADD COLUMN     "nameReviewedAt" TIMESTAMP(3),
ADD COLUMN     "nameReviewedById" TEXT;

-- CreateIndex
CREATE INDEX "BankAccount_nameReviewStatus_idx" ON "BankAccount"("nameReviewStatus");
