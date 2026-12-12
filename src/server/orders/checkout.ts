import { z } from "zod";
import type { OrderStatus } from "@/generated/prisma/enums";
import { randomShortCode, randomToken } from "@/lib/crypto";
import { formatNaira, type Kobo } from "@/lib/money";
import { MAX_ORDER_QUANTITY, quoteOrder, type OrderQuote } from "@/lib/order-quote";
import { normalizeNgPhone, type NgPhone } from "@/lib/phone";
import { optionBaseKobo, unitSellingPriceKobo, type MarginSetting } from "@/lib/pricing";
import { verifyOtp } from "@/server/auth/otp";
import type { DeliveryMethod } from "@/server/catalogue/delivery-rates";
import type { Db, DbLike, DbTx } from "@/server/db";
import { AppError } from "@/server/errors";
import { userBalanceKobo } from "@/server/ledger/balances";
import { checkPayOnDelivery, type PodConfig } from "@/server/money/pay-on-delivery";
import { lockUserFunds } from "@/server/payouts/payouts";
import { paymentReference } from "@/server/payments/flow";
import type { GatewayName } from "@/server/providers/payments";

/**
 * Checkout (PLAN §4–5, DECISIONS D42–D45). One product per order (one option, any quantity), bought
 * through a reseller's link by a buyer without an account: their phone is confirmed with a one-time code
 * (or by being signed in with that number). Stock is taken when the order is placed and given back if it
 * isn't paid in time. Prices are always recomputed here; the browser's totals are only a preview.
 */

const CODE = /^[A-Z0-9]{4,12}$/;
const SLUG = /^[a-z0-9-]{3,60}$/;

/** A buyer can have this many orders waiting for payment at once, so stock can't be hoarded. */
export const MAX_OPEN_UNPAID_ORDERS = 3;

/** The live store item behind a share link, with what checkout needs. Null if it can't be ordered. */
async function orderableItem(db: DbLike, slug: string, code: string) {
  if (!SLUG.test(slug) || !CODE.test(code)) return null;
  const item = await db.storefrontItem.findUnique({
    where: { code },
    select: {
      id: true,
      isActive: true,
      marginType: true,
      marginValue: true,
      storefront: {
        select: {
          id: true,
          slug: true,
          name: true,
          isPaused: true,
          pauseMessage: true,
          suspendedAt: true,
          campusId: true,
          resellerId: true,
          reseller: { select: { user: { select: { status: true } } } },
        },
      },
      product: {
        select: {
          id: true,
          title: true,
          status: true,
          basePriceKobo: true,
          allowPayOnDelivery: true,
          supplierId: true,
          images: { take: 1, orderBy: { position: "asc" }, select: { url: true, thumbUrl: true } },
          variants: { where: { isActive: true }, orderBy: { position: "asc" }, select: { id: true, label: true, stock: true, priceOverrideKobo: true } },
          supplier: { select: { id: true, isPaused: true, userId: true, kycStatus: true, user: { select: { status: true } } } },
        },
      },
    },
  });
  if (!item || item.storefront.slug !== slug || item.storefront.suspendedAt || item.storefront.reseller.user.status !== "ACTIVE") return null;
  const p = item.product;
  const live = item.isActive && p.status === "ACTIVE" && !p.supplier.isPaused && p.supplier.user.status === "ACTIVE";
  return live ? item : null;
}

/** Everything the checkout page shows: options at selling prices and where the supplier delivers. */
export async function checkoutContext(db: DbLike, slug: string, code: string) {
  const item = await orderableItem(db, slug, code);
  if (!item) return null;
  const margin: MarginSetting = { type: item.marginType, value: item.marginValue };
  const p = item.product;
  const [config, rates] = await Promise.all([
    db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { podEnabled: true, podMaxOrderKobo: true, maxOrderKobo: true, paymentTimeoutMinutes: true } }),
    db.supplierDeliveryRate.findMany({
      where: { supplierId: p.supplierId, isActive: true, campus: { isActive: true } },
      orderBy: [{ feeKobo: "asc" }],
      select: {
        method: true,
        feeKobo: true,
        note: true,
        campus: {
          select: {
            id: true,
            shortName: true,
            name: true,
            pickupPoints: { where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, description: true } },
            hostels: { where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } },
          },
        },
      },
    }),
  ]);
  const campuses = new Map<string, { id: string; shortName: string; name: string; methods: { method: DeliveryMethod; feeKobo: Kobo; note: string | null }[]; pickupPoints: { id: string; name: string; description: string | null }[]; hostels: { id: string; name: string }[] }>();
  for (const r of rates) {
    const c = campuses.get(r.campus.id) ?? { id: r.campus.id, shortName: r.campus.shortName, name: r.campus.name, methods: [], pickupPoints: r.campus.pickupPoints, hostels: r.campus.hostels };
    c.methods.push({ method: r.method, feeKobo: r.feeKobo, note: r.note });
    campuses.set(r.campus.id, c);
  }
  const campusList = [...campuses.values()]
    .map((c) => ({ ...c, methods: c.methods.filter((m) => m.method !== "PICKUP_POINT" || c.pickupPoints.length > 0) }))
    .filter((c) => c.methods.length > 0)
    .sort((a, b) => Number(b.id === item.storefront.campusId) - Number(a.id === item.storefront.campusId) || a.shortName.localeCompare(b.shortName));
  return {
    store: { slug: item.storefront.slug, name: item.storefront.name, isPaused: item.storefront.isPaused, pauseMessage: item.storefront.pauseMessage },
    code,
    title: p.title,
    image: p.images[0] ? (p.images[0].thumbUrl ?? p.images[0].url) : null,
    options: p.variants.map((v) => ({
      id: v.id,
      label: v.label,
      priceKobo: unitSellingPriceKobo(optionBaseKobo(p.basePriceKobo, v.priceOverrideKobo), margin),
      maxQuantity: Math.max(0, Math.min(v.stock, MAX_ORDER_QUANTITY)),
    })),
    campuses: campusList,
    payOnDelivery: { offered: config.podEnabled && p.allowPayOnDelivery, maxOrderKobo: config.podMaxOrderKobo },
    maxOrderKobo: config.maxOrderKobo,
    paymentMinutes: config.paymentTimeoutMinutes,
  };
}
export type CheckoutContext = NonNullable<Awaited<ReturnType<typeof checkoutContext>>>;

const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .optional()
    .transform((v) => v || null);

export const placeOrderSchema = z
  .object({
    storeSlug: z.string().max(60),
    itemCode: z.string().max(12),
    variantId: z.string().min(1, "Choose an option").max(40),
    quantity: z.coerce.number().int("Choose how many").min(1, "Choose how many").max(MAX_ORDER_QUANTITY, `You can order up to ${MAX_ORDER_QUANTITY} at once`),
    campusId: z.string().min(1, "Choose a campus").max(40),
    deliveryMethod: z.enum(["PICKUP_POINT", "CAMPUS_DELIVERY", "SUPPLIER_ARRANGED"], { error: "Choose how you'll get it" }),
    pickupPointId: optionalText(40, "Choose a pickup point"),
    hostelId: optionalText(40, "Choose your hostel"),
    deliveryNote: optionalText(200, "Keep it under 200 characters"),
    buyerName: z.string().trim().min(2, "Enter your name").max(60, "Keep your name under 60 characters"),
    buyerPhone: z.string().trim().min(1, "Enter your phone number").max(20, "Enter a Nigerian phone number"),
    paymentMethod: z.enum(["BANK_TRANSFER", "PAY_ON_DELIVERY"], { error: "Choose how you'll pay" }),
    otpCode: optionalText(10, "Enter the 6-digit code"),
  })
  .strict();
export type PlaceOrderInput = z.input<typeof placeOrderSchema>;

function fieldError(field: string, message: string, status = 422, code = "validation_failed"): AppError {
  return new AppError(code, message, status, { fields: { [field]: message } });
}

const POD_REFUSAL: Record<PodRefusal, string> = {
  pod_disabled: "Pay on delivery isn't available right now. Pay by bank transfer instead.",
  product_not_allowed: "The seller doesn't take pay on delivery for this product. Pay by bank transfer instead.",
  amount_over_limit: "Pay on delivery is for orders up to {limit} until you've completed a few orders. Pay by bank transfer instead.",
  buyer_open_orders: "You already have pay-on-delivery orders on the way. Pay by bank transfer, or wait for one to arrive.",
  supplier_debt_limit: "Pay on delivery isn't available from this seller right now. Pay by bank transfer instead.",
};

type PodRefusal = Extract<ReturnType<typeof checkPayOnDelivery>, { ok: false }>["reason"];
const POD_OPEN = { notIn: ["COMPLETED", "CANCELLED", "REFUNDED"] as OrderStatus[] };

/**
 * Pay-on-delivery limits (D21, D71). Inside a transaction, call it after `lockPayOnDelivery` so parallel
 * checkouts for the same supplier or buyer are checked one after another.
 */
async function assertPayOnDelivery(
  db: DbLike,
  a: {
    phone: NgPhone;
    product: { supplierId: string; allowPayOnDelivery: boolean; supplier: { userId: string; kycStatus: string } };
    config: PodConfig;
    quote: OrderQuote;
  },
) {
  const { phone, product: p, config, quote } = a;
  const [completed, openForBuyer, supplierBalance, openPod] = await Promise.all([
    db.order.count({ where: { buyerPhone: phone, status: "COMPLETED" } }),
    db.order.count({ where: { buyerPhone: phone, paymentMethod: "PAY_ON_DELIVERY", status: POD_OPEN } }),
    userBalanceKobo(db, p.supplier.userId, "SUPPLIER_BALANCE"),
    db.order.aggregate({
      where: { supplierId: p.supplierId, paymentMethod: "PAY_ON_DELIVERY", status: POD_OPEN },
      _sum: { itemsMarginKobo: true },
    }),
  ]);
  const pod = checkPayOnDelivery({
    config,
    productsAllowPod: p.allowPayOnDelivery,
    orderTotalKobo: quote.totalKobo,
    itemsMarginKobo: quote.itemsMarginKobo,
    buyerCompletedOrders: completed,
    buyerOpenPodOrders: openForBuyer,
    supplierVerified: p.supplier.kycStatus === "VERIFIED",
    supplierBalanceKobo: supplierBalance,
    supplierOpenPodMarginKobo: openPod._sum.itemsMarginKobo ?? 0,
  });
  if (!pod.ok) throw fieldError("paymentMethod", POD_REFUSAL[pod.reason].replace("{limit}", formatNaira(config.podMaxOrderKobo)));
}

/** Serialises pay-on-delivery checkouts per buyer phone, then per supplier (the same lock as their withdrawals). */
async function lockPayOnDelivery(tx: DbTx, phone: NgPhone, supplierUserId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pod-buyer:${phone}`}, 0))`;
  await lockUserFunds(tx, supplierUserId);
}

export type PlaceOrderDeps = {
  db: Db;
  secret: string;
  gatewayName: GatewayName;
  now?: () => Date;
};

export type PlacedOrder = { orderId: string; code: string; trackingToken: string; paymentId: string | null; quote: OrderQuote; buyer: { name: string; phone: NgPhone } };

/**
 * Validates and places an order. The phone is proven by `otpCode` (purpose CHECKOUT) unless the buyer is
 * signed in with that same number. For a bank transfer, the order and a payment row are created here
 * and the caller asks the provider for the account (`startTransferPayment`) right after.
 */
export async function placeOrder(deps: PlaceOrderDeps, raw: PlaceOrderInput, ctx: { signedInPhone?: string | null }): Promise<PlacedOrder> {
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  const input = placeOrderSchema.parse(raw);
  const phone = normalizeNgPhone(input.buyerPhone);
  if (!phone) throw fieldError("buyerPhone", "Enter a Nigerian phone number, e.g. 0803 123 4567");

  const item = await orderableItem(db, input.storeSlug, input.itemCode);
  if (!item) throw new AppError("not_available", "This product isn't available any more.", 404);
  if (item.storefront.isPaused) throw new AppError("store_paused", item.storefront.pauseMessage ?? "This store is on a break. Check back soon.", 409);
  const p = item.product;
  const variant = p.variants.find((v) => v.id === input.variantId);
  if (!variant) throw fieldError("variantId", "Choose one of the options");
  if (variant.stock < input.quantity) {
    throw fieldError("quantity", variant.stock === 0 ? "That option has just sold out." : `Only ${variant.stock} left. Choose ${variant.stock} or fewer.`, 409, "out_of_stock");
  }

  // Delivery: one of the supplier's rates on that campus, and the place for it.
  const rate = await db.supplierDeliveryRate.findFirst({
    where: { supplierId: p.supplierId, campusId: input.campusId, method: input.deliveryMethod, isActive: true, campus: { isActive: true } },
    select: { feeKobo: true },
  });
  if (!rate) throw fieldError("deliveryMethod", "The seller doesn't deliver that way there. Choose another option.");
  let pickupPointId: string | null = null;
  let hostelId: string | null = null;
  let deliveryZoneId: string | null = null;
  if (input.deliveryMethod === "PICKUP_POINT") {
    const point = input.pickupPointId
      ? await db.pickupPoint.findFirst({ where: { id: input.pickupPointId, campusId: input.campusId, isActive: true }, select: { id: true, zoneId: true } })
      : null;
    if (!point) throw fieldError("pickupPointId", "Choose a pickup point");
    pickupPointId = point.id;
    deliveryZoneId = point.zoneId;
  } else if (input.deliveryMethod === "CAMPUS_DELIVERY") {
    if (input.hostelId) {
      const hostel = await db.hostel.findFirst({ where: { id: input.hostelId, campusId: input.campusId, isActive: true }, select: { id: true, zoneId: true } });
      if (!hostel) throw fieldError("hostelId", "Choose your hostel");
      hostelId = hostel.id;
      deliveryZoneId = hostel.zoneId;
    }
    if (!input.deliveryNote || input.deliveryNote.length < 2) {
      throw fieldError("deliveryNote", hostelId ? "Add your room or block" : "Say where to bring it: your department or a meeting point");
    }
  } else if (!input.deliveryNote || input.deliveryNote.length < 5) {
    throw fieldError("deliveryNote", "Enter the address or the place to send it to");
  }

  const config = await db.platformConfig.findUniqueOrThrow({ where: { id: 1 } });
  const quote = quoteOrder({
    unitBaseKobo: optionBaseKobo(p.basePriceKobo, variant.priceOverrideKobo),
    margin: { type: item.marginType, value: item.marginValue },
    quantity: input.quantity,
    deliveryFeeKobo: rate.feeKobo,
    platformFeeBps: config.platformFeeBps,
  });
  if (quote.totalKobo > config.maxOrderKobo) {
    throw fieldError("quantity", `That comes to ${formatNaira(quote.totalKobo)}, over the ${formatNaira(config.maxOrderKobo)} limit for one order. Choose fewer.`);
  }

  if (input.paymentMethod === "PAY_ON_DELIVERY") {
    // Checked here for a quick answer, and again inside the order transaction under locks.
    await assertPayOnDelivery(db, { phone, product: p, config, quote });
  } else {
    const unpaid = await db.order.count({ where: { buyerPhone: phone, status: "PENDING_PAYMENT" } });
    if (unpaid >= MAX_OPEN_UNPAID_ORDERS) {
      throw new AppError("too_many_unpaid", "You have orders waiting for payment. Pay for one, or wait for it to expire, before ordering more.", 429);
    }
  }

  // Last: prove the phone. A wrong code doesn't use up anything above.
  if (ctx.signedInPhone !== phone) {
    if (!input.otpCode) throw fieldError("otpCode", "Enter the 6-digit code we sent to your phone");
    const check = await verifyOtp({ db, secret: deps.secret, now: deps.now }, { phone, purpose: "CHECKOUT", code: input.otpCode });
    if (!check.ok) {
      const message =
        check.reason === "wrong_code"
          ? `That code is not correct. ${check.attemptsLeft} ${check.attemptsLeft === 1 ? "attempt" : "attempts"} left.`
          : check.reason === "invalid_format"
            ? "Enter the 6-digit code"
            : check.reason === "too_many_attempts"
              ? "Too many wrong codes. Send a new one."
              : "That code has expired. Send a new one.";
      throw fieldError("otpCode", message);
    }
  }

  return createOrder(db, {
    now,
    phone,
    input,
    item,
    variant,
    quote,
    deliveryZoneId,
    pickupPointId,
    hostelId,
    gatewayName: deps.gatewayName,
    paymentMinutes: config.paymentTimeoutMinutes,
    platformFeeBps: config.platformFeeBps,
    podConfig: config,
  });
}

async function createOrder(
  db: Db,
  a: {
    now: Date;
    phone: NgPhone;
    input: z.output<typeof placeOrderSchema>;
    item: NonNullable<Awaited<ReturnType<typeof orderableItem>>>;
    variant: { id: string; label: string };
    quote: OrderQuote;
    deliveryZoneId: string | null;
    pickupPointId: string | null;
    hostelId: string | null;
    gatewayName: GatewayName;
    paymentMinutes: number;
    platformFeeBps: number;
    podConfig: PodConfig;
  },
): Promise<PlacedOrder> {
  const { input, item, quote, now } = a;
  const pod = input.paymentMethod === "PAY_ON_DELIVERY";
  const expiresAt = new Date(now.getTime() + a.paymentMinutes * 60_000);

  return db.$transaction(async (tx) => {
    if (pod) {
      await lockPayOnDelivery(tx, a.phone, item.product.supplier.userId);
      await assertPayOnDelivery(tx, { phone: a.phone, product: item.product, config: a.podConfig, quote });
    }
    const { count } = await tx.productVariant.updateMany({
      where: { id: a.variant.id, isActive: true, stock: { gte: quote.quantity } },
      data: { stock: { decrement: quote.quantity } },
    });
    if (count === 0) throw fieldError("quantity", "Someone just bought the last ones. Choose fewer, or another option.", 409, "out_of_stock");

    let code = "";
    for (let i = 0; i < 5 && !code; i++) {
      const candidate = randomShortCode(6);
      if (!(await tx.order.findUnique({ where: { code: `CP-${candidate}` }, select: { id: true } }))) code = candidate;
    }
    if (!code) throw new AppError("try_again", "Couldn't place the order. Please try again.", 409);

    const buyer = await tx.user.findUnique({ where: { phone: a.phone }, select: { id: true, status: true } });
    const payment = pod
      ? null
      : await tx.payment.create({
          data: {
            provider: a.gatewayName,
            purpose: "ORDER",
            method: "BANK_TRANSFER",
            reference: paymentReference("order", code),
            amountKobo: quote.totalKobo,
            buyerPhone: a.phone,
            expiresAt,
          },
          select: { id: true },
        });
    const trackingToken = randomToken(24);
    const order = await tx.order.create({
      data: {
        code: `CP-${code}`,
        trackingToken,
        storefrontId: item.storefront.id,
        resellerId: item.storefront.resellerId,
        supplierId: item.product.supplierId,
        buyerUserId: buyer?.status === "ACTIVE" ? buyer.id : null,
        buyerPhone: a.phone,
        buyerName: input.buyerName,
        campusId: input.campusId,
        deliveryMethod: input.deliveryMethod,
        deliveryZoneId: a.deliveryZoneId,
        pickupPointId: a.pickupPointId,
        hostelId: a.hostelId,
        deliveryNote: input.deliveryNote,
        status: pod ? "PLACED" : "PENDING_PAYMENT",
        paymentMethod: input.paymentMethod,
        paymentId: payment?.id ?? null,
        itemsBaseKobo: quote.itemsBaseKobo,
        itemsMarginKobo: quote.itemsMarginKobo,
        deliveryFeeKobo: quote.deliveryFeeKobo,
        totalKobo: quote.totalKobo,
        platformFeeKobo: quote.platformFeeKobo,
        supplierEarningsKobo: quote.supplierEarningsKobo,
        resellerEarningsKobo: quote.resellerEarningsKobo,
        feeSnapshot: { platformFeeBps: a.platformFeeBps },
        paymentExpiresAt: pod ? null : expiresAt,
        items: {
          create: {
            productId: item.product.id,
            variantId: a.variant.id,
            storefrontItemId: item.id,
            titleSnapshot: item.product.title,
            variantLabel: a.variant.label,
            imageUrl: item.product.images[0] ? (item.product.images[0].thumbUrl ?? item.product.images[0].url) : null,
            quantity: quote.quantity,
            unitBaseKobo: quote.unitBaseKobo,
            unitMarginKobo: quote.unitMarginKobo,
            unitPriceKobo: quote.unitPriceKobo,
            lineTotalKobo: quote.lineTotalKobo,
          },
        },
        events: {
          create: { toStatus: pod ? "PLACED" : "PENDING_PAYMENT", actorType: "BUYER", note: pod ? "Order placed, pay on delivery" : "Order placed, waiting for payment" },
        },
      },
      select: { id: true, code: true },
    });
    return { orderId: order.id, code: order.code, trackingToken, paymentId: payment?.id ?? null, quote, buyer: { name: input.buyerName, phone: a.phone } };
  });
}
