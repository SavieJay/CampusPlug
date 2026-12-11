# CampusPlug: plan, architecture and data model

Status: **reviewed** on 9 Dec 2026, updated 11 Dec 2026 (Milestone 3 done). Fees, delivery and pay-on-delivery follow the owner's
decisions (DECISIONS D19–D23, D31–D32). The authoritative data model is [`prisma/schema.prisma`](../prisma/schema.prisma) plus the
hand-written guards in the migrations. Decisions and their reasons are logged in [`DECISIONS.md`](../DECISIONS.md).

## 1. Architecture

One Next.js app (App Router, TypeScript, Tailwind) deployed as a single Node service, backed by
PostgreSQL through Prisma. A background worker (same codebase, separate process) runs scheduled jobs.

```
 Phone browser / installed PWA (360px+, 3G)
        │  HTML streaming, small JS, service worker cache
        ▼
 Next.js app ──────────────────────────────────────────────────────────────
  src/app/            routes: public storefronts, checkout, dashboards, API
  src/server/         domain services (pure TS, unit-tested, no React)
    auth/             phone OTP, sessions, RBAC guards
    catalogue/        products, variants, images, delivery rates,
                      reseller catalogue search + boost ranking       (M2–M3)
    storefront/       reseller stores, buyer pages, share picture     (M3)
    money/            kobo maths, pricing, fee split, pay on delivery
    ledger/           double-entry postings                           (M4)
    orders/           checkout, tracking, notifications;
                      state machine, delivery codes                   (M4–M5)
    payments/         settle verified payments, webhooks, reconcile   (M4)
    boosts/           boost purchases and expiry                      (M4)
    jobs/             scheduled jobs run by the worker or cron call   (M4)
    payouts/          bank accounts, withdrawals, transfer tracking   (M5)
    providers/        interfaces + mock/real implementations
       sms/      mock · Termii (SMS + WhatsApp) · Africa's Talking
       payments/ mock · OPay · Paystack                               (M4)
       kyc/      mock · stub provider (BVN/NIN)                       (M6)
       storage/  local disk · S3-compatible (R2, Spaces, AWS)         (M2)
  src/lib/            shared utilities (phone, money, i18n, validation)
        │
        ▼
 PostgreSQL ── append-only ledger, CHECK constraints, deferred zero-sum trigger
        ▲
 worker (cron runner): payment reconciliation, auto-complete after 48h,
                       payout batches, boost expiry, stale-order cancellation
```

Principles

- **Domain logic lives in `src/server`**, not in components or route handlers, so money and state
  rules are tested without HTTP or React.
- **Every external service sits behind an interface** with a mock, selected by env var. With no keys set,
  the whole app runs on mocks.
- **Authorization is checked in the server code for every route and action**, never only in the UI.
- **The database protects the money.** Integer kobo everywhere, CHECK constraints on order maths,
  an append-only ledger and a commit-time trigger that rejects unbalanced ledger transactions.
- **Low-data first.** No web fonts, server-rendered HTML, WebP images ≤200 KB with small thumbnails,
  lazy loading, skeleton screens, and a service worker cache.

## 2. Data model

37 tables, grouped:

| Area | Tables | Notes |
|---|---|---|
| Identity | `User`, `Session`, `OtpChallenge` | Phone (E.164) is the identity. Roles are an enum array (`SUPPLIER`, `RESELLER`, `RUNNER`, `ADMIN`); buying needs no role or account. Sessions store only a SHA-256 of the cookie token. OTP codes are stored as HMACs. |
| Campuses | `Campus`, `DeliveryZone`, `Hostel`, `PickupPoint` | Campus and zone fees are *suggested* delivery fees that pre-fill a new supplier's rates. Adding a campus is an admin action. |
| Profiles & trust | `SupplierProfile`, `SupplierDeliveryRate`, `ResellerProfile`, `RunnerProfile`, `KycCheck`, `StudentVerification` | Suppliers set their own delivery fee per campus and method. Runners are campus helpers a supplier assigns and pays directly; they have no platform balance. KYC keeps only a hash and the last 4 digits of the BVN/NIN. |
| Catalogue | `Category`, `Product`, `ProductImage`, `ProductVariant` | Every product has ≥1 variant (a "Default" one if it has no options); stock is per variant; a variant may override the base price. The supplier decides, per product, whether pay on delivery is allowed. Suppliers don't limit reseller profit. |
| Boosts | `BoostPlan`, `ProductBoost` | Suppliers pay for a time-limited boost; boosted products are shown first, marked "Promoted", in reseller catalogue and search results they already match. |
| Storefronts | `Storefront`, `StorefrontItem` | `/s/<slug>` per reseller; each item carries the reseller's margin (`FIXED` kobo or `PERCENT` bps, any amount) and a short `code` for share links. |
| Orders | `Order`, `OrderItem`, `OrderEvent` | One supplier per order. Every price, fee and earning is snapshotted at checkout. `OrderEvent` is the append-only status history. |
| Payments | `Payment`, `WebhookEvent` | `purpose` is `ORDER` or `BOOST`. For bank transfer the dynamic virtual account (number, bank, name, expiry) is stored on the payment. Unique references make webhooks idempotent. |
| Ledger | `LedgerAccount`, `LedgerTransaction`, `LedgerEntry` | Accounts per `(type, owner)`: buyer payments (gateway clearing), escrow, supplier balance, reseller balance, platform revenue, refunds, payouts in transit, gateway fees. Entries are signed (debit +, credit −). Each transaction has an idempotency key. |
| Payouts | `BankAccount`, `Payout` | Account name comes from the provider's name-enquiry call. Payouts draw from a supplier or reseller balance. |
| Trust & safety | `Rating`, `Dispute`, `Report` | One rating per order per target; one dispute per order; reports cover products and storefronts. |
| Ops | `Notification`, `AuditLog`, `PlatformConfig` | `PlatformConfig` holds admin-editable settings: fee rate, payout minimum, timers, pay-on-delivery limits, boost slots. |

### DB-level guarantees

- `Order`: `total = base + margin + delivery`, `platformFee ≤ margin`, `resellerEarnings = margin − platformFee`,
  `supplierEarnings = base + delivery`, `0 ≤ refunded ≤ total`.
- `OrderItem`: `unitPrice = unitBase + unitMargin`, `lineTotal = unitPrice × qty`.
- Non-negative stock and delivery fees, positive prices, payouts and boost prices, ratings 1–5, an active boost
  must have a start and an end, sane `PlatformConfig` ranges.
- `LedgerEntry`, `LedgerTransaction`, `OrderEvent` reject UPDATE/DELETE (and TRUNCATE for the ledger).
- A deferred constraint trigger rejects, at commit, any ledger transaction with fewer than 2 entries or a non-zero sum.

## 3. Money

### Fees (D19, D31, D32)

- **Resellers:** CampusPlug takes **10% of the reseller's profit (margin)** on each sale. It's the only per-order fee.
  Resellers set any profit they like (D32); the only ceiling is the platform's maximum order total (₦500,000,
  admin-editable), which one item's selling price can't exceed.
- **Suppliers:** no per-order fee. Suppliers can **pay for boosts** to rank first in the reseller catalogue
  and search.
- **Buyers:** pay the selling price plus the supplier's delivery fee. They never see the base price or the split.

### Worked example: paid online

Supplier base ₦1,500 · reseller margin ₦300 · campus delivery ₦200 (set by the supplier).

| | Amount |
|---|---|
| Buyer pays | **₦2,000** (1,500 + 300 + 200) |
| Supplier gets | ₦1,700 (base + delivery fee) |
| Reseller gets | ₦270 (300 − 10%) |
| Platform keeps | ₦30 |

| Event | Debit | Credit |
|---|---|---|
| Payment confirmed | `BUYER_PAYMENTS` 2,000 | `ESCROW` 2,000 |
| Order completed | `ESCROW` 2,000 | `SUPPLIER_BALANCE` 1,700 · `RESELLER_BALANCE` 270 · `PLATFORM_REVENUE` 30 |
| Payout requested | `RESELLER_BALANCE` 270 | `PAYOUTS_IN_TRANSIT` 270 |
| Transfer succeeded | `PAYOUTS_IN_TRANSIT` 270 | `BUYER_PAYMENTS` 270 |
| Transfer failed | `PAYOUTS_IN_TRANSIT` 270 | `RESELLER_BALANCE` 270 (back to available) |
| Full refund | `ESCROW` 2,000 | `REFUNDS` 2,000 |
| Partial refund of ₦500 after a dispute (D59) | `ESCROW` 2,000 | `SUPPLIER_BALANCE` 1,200 · `RESELLER_BALANCE` 270 · `PLATFORM_REVENUE` 30 · `REFUNDS` 500 |
| Refund sent to the buyer (D60) | `REFUNDS` 500 | `BUYER_PAYMENTS` 500 |
| Gateway fee | `GATEWAY_FEES` | `BUYER_PAYMENTS` |

### Worked example: pay on delivery (D21)

Same order. The buyer hands the supplier ₦2,000 in cash at delivery; no money passes through the platform.
When the order completes, the margin is taken from the supplier's balance:

| Event | Debit | Credit |
|---|---|---|
| Order completed (`POD_SETTLED`) | `SUPPLIER_BALANCE` 300 | `RESELLER_BALANCE` 270 · `PLATFORM_REVENUE` 30 |

The supplier ends up with ₦1,700 (cash) and a balance ₦300 lower, which can go negative. Pay on delivery
needs the supplier to allow it on the product, and an order of ₦10,000 or less **or** a buyer with 3+ completed
orders. It stops for a supplier whose balance would fall below −₦20,000 (open pay-on-delivery orders included);
payouts pause while a balance is negative.

### Worked example: boost (D22)

7-day boost at ₦1,000, paid by bank transfer: `BUYER_PAYMENTS` 1,000 → `PLATFORM_REVENUE` 1,000.
Paid from the supplier's available balance: `SUPPLIER_BALANCE` 1,000 → `PLATFORM_REVENUE` 1,000.

### Rounding and dashboards

Fees use integer maths with round-half-up to the kobo, computed once on the order's total margin.
Reseller dashboard: **pending** = earnings on orders still in escrow; **available** = `RESELLER_BALANCE`;
**paid out** = settled payouts. Supplier dashboard adds money owed from pay-on-delivery orders.

### Processing costs (open question 2)

The platform absorbs payment processing. At published Paystack rates (1.5% + ₦100, the ₦100 waived under
₦2,500, capped at ₦2,000; transfers ₦10–₦50) the example order costs about ₦30 to collect plus ₦10–₦20 to pay
out, against ₦30 of revenue: roughly break-even. Orders of ₦2,500 and up pay the ₦100 flat part: a ₦5,000 order
with a ₦500 margin costs about ₦175 to collect against ₦50. OPay's merchant rates aren't published; get them in
writing before launch.

## 4. Payments (D23)

- **Primary method: bank transfer to a dynamic virtual account.** At checkout the buyer gets a one-time account
  number for the exact amount, valid for a short window (30 minutes by default), and pays from any bank app,
  OPay or USSD banking. Students already pay this way, and it avoids card failures.
- **Provider: OPay** (Cashier API: per-order virtual accounts, card, USSD, OPay wallet; transfer-to-bank and
  account name enquiry for payouts). **Paystack** implements the same interface (Pay with Transfer, cards,
  Transfers API) as the fallback. Switching is one env var.
- **Payouts go out from the provider that holds the money**, so funds never have to be moved between providers.
- Webhooks are verified with each provider's signature scheme, stored once per event, and confirmed with a
  status query to the provider before any money moves. A reconciliation job
  re-queries pending payments.
- **Edge cases handled explicitly (D46):** underpayment (order cancelled, money refunded), overpayment (order paid,
  excess refunded), transfer after the account expired (refunded unless the order can still be filled), more money
  on a payment already settled (refunded). Refunds are recorded at once and sent to an account the buyer gives on the
  tracking page (D60).

## 5. Order lifecycle

```
pending_payment ─► paid_escrow ─► supplier_accepted ─► packed ─┬─► out_for_delivery ─┐
      │                 │                  │                   └─► ready_for_pickup ─┴─► delivered ─► completed
      ▼                 ▼                  ▼                                               │   ▲
  cancelled          refunded           refunded                                       disputed ┘ (release / partial refund)
 (unpaid, timeout)  (supplier declines / times out)                                        └─► refunded
```

- Pay-on-delivery orders skip `pending_payment` and `paid_escrow`: they start at `placed` and move to
  `supplier_accepted` once the supplier accepts (D45), and settle through the supplier's balance on completion.
- **The supplier arranges every delivery** (D20): drop-off at a pickup point, delivery to the buyer's hostel or
  department (by the supplier or a runner they assign), or a supplier-arranged delivery to another campus with
  a tracking note.
- **Delivery code.** The buyer gets a 6-digit code by SMS. At handover they read it out and the supplier or runner
  enters it: that records `delivered` *and* the buyer's confirmation, so the order completes straight away.
- **No code at handover:** the order sits in `delivered`. The buyer confirms on the tracking page or opens a
  dispute within 48 h; otherwise it auto-completes. A dispute is decided by an admin: release, partial refund
  (from the supplier's share first) or full refund; the buyer can also withdraw it (D59).
- Unpaid orders are cancelled when the virtual account expires and their reserved stock is restored.
- A paid order the supplier doesn't accept within 24 h is refunded; a pay-on-delivery one is cancelled (D53).
  The full table of actions, statuses and who may take each is `src/lib/order-flow.ts` (D51).

## 6. Milestones

Each milestone ends with: tests green, typecheck + lint clean, README/DECISIONS updated, one commit.

| # | Milestone | Deliverables | Done when |
|---|---|---|---|
| 1 | **Foundation** ✅ | Repo, schema + migrations + DB guards, seed, phone-OTP auth, roles + onboarding with NDPA consent, account deletion, dashboard shells, PWA, i18n, README, DECISIONS, CI | Done |
| 2 | **Supplier side** ✅ | Product CRUD, variants & stock, pay-on-delivery toggle, client-side WebP compression + server validation/resizing, storage provider (local + S3-compatible), delivery rate settings | Done |
| 3 | **Reseller side** ✅ | Catalogue with filters and search (boosted products first, marked "Promoted"), margin calculator (any profit, take-home after the 10% fee), "My store", storefront, WhatsApp share, image card. Also a read-only buyer product page per share link (pulled forward from M4, D35) | Done |
| 4 | **Checkout & payments** ✅ | Variant picker and "Order" on the product page, checkout with phone OTP, campus location and the supplier's delivery options, OPay dynamic virtual accounts (with Paystack and mock behind one interface), pay on delivery, webhooks, ledger postings, tracking page, reconciliation, boost purchases | Done (D42–D50) |
| 5 | **Fulfilment & payouts** ✅ | Supplier order workflow, runner assignment, delivery codes, buyer confirmation, auto-complete, pay-on-delivery settlement, payouts with name enquiry, boost from balance, notifications | Done (D51–D58) |
| 6 | **Trust & admin** ✅ | Ratings, disputes with full/partial refunds, reports + moderation, admin dashboard (verification, campuses, fees, boost plans, GMV, payouts), badges, store pause | Done (D59–D66) |
| 7 | **Polish** ✅ | Pidgin strings, offline catalogue cache, Lighthouse mobile ≥ 90, accessibility, security review, deployment notes | Done (D67–D71): report in `docs/lighthouse/`, security checklist in README |

## 7. Open questions

1. **Delivery code completes the order immediately** (default kept). Fast payouts for sellers, but no
   post-handover dispute window when the code was used. Alternative: still wait 48 h.
2. **Who pays for payment processing?** The platform absorbs it today (see §3). At 10% it roughly breaks even on
   orders under ₦2,500 but loses money on larger orders with small margins, until boost revenue covers it.
   Options: a small buyer service fee shown at checkout, or accept the loss while growing. Needed before
   Milestone 4.
3. **One storefront per reseller and one supplier per order** (default kept).
