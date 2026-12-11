-- Milestone 5: a fresh SMS code before a payout bank account is added or changed (DECISIONS D55).

-- AlterEnum
ALTER TYPE "OtpPurpose" ADD VALUE 'BANK_ACCOUNT';
