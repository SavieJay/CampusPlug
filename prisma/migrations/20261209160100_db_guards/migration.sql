-- Hand-written guards that Prisma's schema language cannot express.
-- Prisma does not track CHECK constraints, functions or triggers, so these cause no drift.
-- Keep in sync with prisma/schema.prisma and src/server/ledger.

-- ───────────── Money: integer kobo, never negative where it must not be ─────────────

ALTER TABLE "Campus" ADD CONSTRAINT "Campus_fees_nonneg"
  CHECK ("defaultPickupFeeKobo" >= 0 AND "defaultRunnerFeeKobo" >= 0);

ALTER TABLE "DeliveryZone" ADD CONSTRAINT "DeliveryZone_fees_nonneg"
  CHECK ("pickupFeeKobo" >= 0 AND "runnerFeeKobo" >= 0);

ALTER TABLE "Product" ADD CONSTRAINT "Product_price_positive"
  CHECK ("basePriceKobo" > 0);

ALTER TABLE "Product" ADD CONSTRAINT "Product_margin_limits"
  CHECK ("marginMinKobo" >= 0 AND ("marginMaxKobo" IS NULL OR "marginMaxKobo" >= "marginMinKobo"));

ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_stock_nonneg"
  CHECK ("stock" >= 0);

ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_price_positive"
  CHECK ("priceOverrideKobo" IS NULL OR "priceOverrideKobo" > 0);

ALTER TABLE "StorefrontItem" ADD CONSTRAINT "StorefrontItem_margin_nonneg"
  CHECK ("marginValue" >= 0);

ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_amounts" CHECK (
  "quantity" > 0
  AND "unitBaseKobo" > 0
  AND "unitMarginKobo" >= 0
  AND "unitPriceKobo" = "unitBaseKobo" + "unitMarginKobo"
  AND "lineTotalKobo" = "unitPriceKobo" * "quantity"
);

-- selling price = base + margin; the platform fee comes out of the margin, the flat fee out of the base.
ALTER TABLE "Order" ADD CONSTRAINT "Order_amounts" CHECK (
  "itemsBaseKobo" > 0
  AND "itemsMarginKobo" >= 0
  AND "deliveryFeeKobo" >= 0
  AND "totalKobo" = "itemsBaseKobo" + "itemsMarginKobo" + "deliveryFeeKobo"
  AND "platformFeeKobo" BETWEEN 0 AND "itemsMarginKobo"
  AND "supplierFeeKobo" BETWEEN 0 AND "itemsBaseKobo"
  AND "resellerEarningsKobo" = "itemsMarginKobo" - "platformFeeKobo"
  AND "supplierEarningsKobo" = "itemsBaseKobo" - "supplierFeeKobo"
  AND "refundedKobo" BETWEEN 0 AND "totalKobo"
);

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amounts"
  CHECK ("amountKobo" > 0 AND ("gatewayFeeKobo" IS NULL OR "gatewayFeeKobo" >= 0));

ALTER TABLE "Payout" ADD CONSTRAINT "Payout_amount_positive"
  CHECK ("amountKobo" > 0);

ALTER TABLE "Dispute" ADD CONSTRAINT "Dispute_refund_nonneg"
  CHECK ("refundKobo" IS NULL OR "refundKobo" >= 0);

ALTER TABLE "Rating" ADD CONSTRAINT "Rating_stars_range"
  CHECK ("stars" BETWEEN 1 AND 5);

ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_amount_nonzero"
  CHECK ("amountKobo" <> 0);

ALTER TABLE "PlatformConfig" ADD CONSTRAINT "PlatformConfig_singleton"
  CHECK ("id" = 1);

ALTER TABLE "PlatformConfig" ADD CONSTRAINT "PlatformConfig_ranges" CHECK (
  "platformFeeBps" BETWEEN 0 AND 10000
  AND "supplierFlatFeeKobo" >= 0
  AND "minPayoutKobo" >= 0
  AND "autoCompleteHours" > 0
  AND "disputeWindowHours" > 0
  AND "paymentTimeoutMinutes" > 0
  AND "maxOrderKobo" > 0
  AND "podMaxOrderKobo" >= 0
  AND "podTrustedMinOrders" >= 0
);

-- ───────────── Append-only tables ─────────────

CREATE FUNCTION "campusplug_reject_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'append-only: % on "%" is not allowed', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER "LedgerEntry_append_only"
  BEFORE UPDATE OR DELETE ON "LedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION "campusplug_reject_mutation"();
CREATE TRIGGER "LedgerEntry_no_truncate"
  BEFORE TRUNCATE ON "LedgerEntry"
  FOR EACH STATEMENT EXECUTE FUNCTION "campusplug_reject_mutation"();

CREATE TRIGGER "LedgerTransaction_append_only"
  BEFORE UPDATE OR DELETE ON "LedgerTransaction"
  FOR EACH ROW EXECUTE FUNCTION "campusplug_reject_mutation"();
CREATE TRIGGER "LedgerTransaction_no_truncate"
  BEFORE TRUNCATE ON "LedgerTransaction"
  FOR EACH STATEMENT EXECUTE FUNCTION "campusplug_reject_mutation"();

CREATE TRIGGER "OrderEvent_append_only"
  BEFORE UPDATE OR DELETE ON "OrderEvent"
  FOR EACH ROW EXECUTE FUNCTION "campusplug_reject_mutation"();

-- ───────────── Double entry: every ledger transaction sums to zero ─────────────
-- Checked at COMMIT (deferred), so a transaction can insert its entries one by one.

CREATE FUNCTION "campusplug_check_ledger_txn"(txn_id TEXT) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  total BIGINT;
  n INT;
BEGIN
  SELECT COALESCE(SUM("amountKobo"), 0), COUNT(*) INTO total, n
  FROM "LedgerEntry" WHERE "transactionId" = txn_id;
  IF n < 2 OR total <> 0 THEN
    RAISE EXCEPTION 'unbalanced ledger transaction % (entries: %, sum: % kobo)', txn_id, n, total
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

CREATE FUNCTION "campusplug_ledger_entry_balanced"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM "campusplug_check_ledger_txn"(NEW."transactionId");
  RETURN NULL;
END;
$$;

CREATE FUNCTION "campusplug_ledger_txn_balanced"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM "campusplug_check_ledger_txn"(NEW."id");
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "LedgerEntry_balanced"
  AFTER INSERT ON "LedgerEntry"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "campusplug_ledger_entry_balanced"();

-- Catches a transaction header committed with no entries at all.
CREATE CONSTRAINT TRIGGER "LedgerTransaction_balanced"
  AFTER INSERT ON "LedgerTransaction"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "campusplug_ledger_txn_balanced"();
