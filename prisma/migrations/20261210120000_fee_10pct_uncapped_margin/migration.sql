-- Owner decisions, 10 Dec 2026 (DECISIONS D31, D32):
--  * the platform fee is 10% of the reseller's profit (was 2%);
--  * resellers set any profit, so suppliers no longer set profit limits.

-- Suppliers' profit limits are gone (the CHECK on them is dropped first, explicitly).
ALTER TABLE "Product" DROP CONSTRAINT IF EXISTS "Product_margin_limits";
ALTER TABLE "Product" DROP COLUMN "marginMaxKobo",
DROP COLUMN "marginMinKobo";

-- AlterTable
ALTER TABLE "PlatformConfig" ALTER COLUMN "platformFeeBps" SET DEFAULT 1000;

-- Only rewrites the previous default (2%); an admin-chosen rate is left alone.
UPDATE "PlatformConfig" SET "platformFeeBps" = 1000 WHERE "platformFeeBps" = 200;
