-- Milestone 2: thumbnails for product images.

-- AlterTable
ALTER TABLE "ProductImage" ADD COLUMN     "thumbStorageKey" TEXT,
ADD COLUMN     "thumbUrl" TEXT;

ALTER TABLE "ProductImage" ADD CONSTRAINT "ProductImage_values"
  CHECK ("width" > 0 AND "height" > 0 AND "bytes" >= 0 AND "position" >= 0);
