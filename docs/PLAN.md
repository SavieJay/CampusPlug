# CampusPlug: plan, architecture and data model

Status: **for review** (written before Milestone 1; Milestone 1 builds on it).
The authoritative data model is [`prisma/schema.prisma`](../prisma/schema.prisma) plus the DB guards in
[`prisma/migrations/*_db_guards`](../prisma/migrations). Decisions and their reasons are logged in
[`DECISIONS.md`](../DECISIONS.md).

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
    money/            kobo maths, pricing, fee split       (M3–M4)
    ledger/           double-entry postings                 (M4)
    orders/           state machine, delivery codes         (M4–M5)
    payouts/          balances, transfer requests           (M5)
    providers/        interfaces + mock/real implementations
       sms/   mock · Termii · Africa's Talking · WhatsApp (Termii channel)
       payments/ mock · Paystack · Flutterwave              (M4)
       kyc/   mock · stub provider (BVN/NIN)                (M6)
       storage/ local-disk mock · Cloudinary/S3             (M2)
  src/lib/            shared utilities (phone, i18n, validation)
        │
        ▼
 PostgreSQL ── append-only ledger, CHECK constraints, deferred zero-sum trigger
        ▲
 worker (cron runner): payment reconciliation, auto-complete after 48h,
                       payout batches, stale-order cancellation, reminders
```

Principles

- **Domain logic lives in `src/server`**, not in components or route handlers, so money and state
  rules are tested without HTTP or React.
- **Every external service sits behind an interface** with a mock, selected by env var
  (`SMS_PROVIDER=mock|termii|africastalking`, `PAYMENTS_PROVIDER=mock|paystack|flutterwave`, …).
  With no keys set, the whole app runs on mocks.
- **Authorization is checked in the server code for every route and action** (`requireUser`,
  `requireRole`, ownership checks), never only in the UI.
- **The database protects the money.** Integer kobo everywhere, CHECK constraints on order maths,
  an append-only ledger and a commit-time trigger that rejects unbalanced ledger transactions.
- **Low-data first.** No web fonts, server-rendered HTML, client-side WebP compression (≤200 KB),
  lazy images, skeleton screens, and a service worker that caches the shell (and, in M7, the catalogue).

## 2. Data model

34 tables, grouped:

| Area | Tables | Notes |
|---|---|---|
| Identity | `User`, `Session`, `OtpChallenge` | Phone (E.164) is the identity. Roles are an enum array (`SUPPLIER`, `RESELLER`, `RUNNER`, `ADMIN`); buying needs no role or account. Sessions store only a SHA-256 of the cookie token. OTP codes are stored as HMACs. |
| Campuses | `Campus`, `DeliveryZone`, `Hostel`, `PickupPoint` | Delivery fees per zone, falling back to campus defaults. Adding a campus is an admin action. |
| Profiles & trust | `SupplierProfile`, `ResellerProfile`, `RunnerProfile`, `KycCheck`, `StudentVerification` | KYC keeps only a hash and last 4 digits of BVN/NIN. Pause ("exam mode") lives on supplier profiles and storefronts. |
| Catalogue | `Category`, `Product`, `ProductImage`, `ProductVariant` | Every product has ≥1 variant (a "Default" one if it has no options); stock is per variant; a variant may override the base price. Supplier sets `marginMinKobo`/`marginMaxKobo`. |
| Storefronts | `Storefront`, `StorefrontItem` | `/s/<slug>` per reseller; each item carries the reseller's margin (`FIXED` kobo or `PERCENT` bps) and a short `code` for share links `/s/<slug>/p/<code>`. |
| Orders | `Order`, `OrderItem`, `OrderEvent` | One supplier per order. Every price, fee and earning is snapshotted at checkout; `feeSnapshot` records the rates used. `OrderEvent` is the append-only status history. |
| Payments | `Payment`, `WebhookEvent` | `Payment.reference` and `WebhookEvent(provider, eventKey)` are unique, which makes verify/webhook processing idempotent. One payment can cover several orders (multi-item stretch). |
| Ledger | `LedgerAccount`, `LedgerTransaction`, `LedgerEntry` | Accounts per `(type, owner)`. Entries are signed (debit +, credit −). Each transaction has an `idempotencyKey` (e.g. `capture:<ref>`, `release:<orderId>`). |
| Payouts | `BankAccount`, `Payout` | Account name comes from the provider's resolve-account call; Paystack recipient code stored. Payout `source` says which balance it draws from. |
| Trust & safety | `Rating`, `Dispute`, `Report` | One rating per order per target; one dispute per order; reports cover products and storefronts with prohibited-item reasons. |
| Ops | `Notification`, `AuditLog`, `PlatformConfig` | `PlatformConfig` is a single row of admin-editable settings (fees, payout minimum, timers, pay-on-delivery limits). |

### DB-level guarantees (migration `db_guards`)

- `Order`: `total = base + margin + delivery`, `platformFee ≤ margin`, `resellerEarnings = margin − platformFee`,
  `supplierEarnings = base − supplierFee`, `0 ≤ refunded ≤ total`.
- `OrderItem`: `unitPrice = unitBase + unitMargin`, `lineTotal = unitPrice × qty`.
- Non-negative stock, positive prices and payouts, ratings 1–5, sane `PlatformConfig` ranges.
- `LedgerEntry`, `LedgerTransaction`, `OrderEvent` reject UPDATE/DELETE (and TRUNCATE for the ledger).
- A deferred constraint trigger rejects, at commit, any ledger transaction with fewer than 2 entries or a non-zero sum.

## 3. Money flow (worked example)

Supplier base ₦1,500 · reseller margin ₦300 · runner delivery ₦200 · platform fee 10% of margin · supplier flat fee ₦0.

| | Amount |
|---|---|
| Buyer pays | **₦2,000** (1,500 + 300 + 200) |
| Supplier gets | ₦1,500 (base − flat fee) |
| Reseller gets | ₦270 (300 − 10% fee) |
| Runner gets | ₦200 |
| Platform keeps | ₦30 |

Ledger postings (all in one DB transaction with the state change):

| Event | Debit | Credit |
|---|---|---|
| Payment confirmed | `BUYER_PAYMENTS` 2,000 | `ESCROW` 2,000 |
| Order completed | `ESCROW` 2,000 | `SUPPLIER_BALANCE` 1,500 · `RESELLER_BALANCE` 270 · `RUNNER_BALANCE` 200 · `PLATFORM_REVENUE` 30 |
| Payout requested | `RESELLER_BALANCE` 270 | `PAYOUTS_IN_TRANSIT` 270 |
| Transfer succeeded | `PAYOUTS_IN_TRANSIT` 270 | `BUYER_PAYMENTS` 270 |
| Transfer failed | `PAYOUTS_IN_TRANSIT` 270 | `RESELLER_BALANCE` 270 (back to available) |
| Full refund | `ESCROW` 2,000 | `REFUNDS` 2,000, then `REFUNDS` → `BUYER_PAYMENTS` when sent |
| Gateway fee | `GATEWAY_FEES` | `BUYER_PAYMENTS` |

Reseller dashboard: **pending** = earnings on orders still in escrow; **available** = `RESELLER_BALANCE`;
**paid out** = settled payouts. Fees use integer maths with round-half-up to the kobo, and the platform fee
is computed on the order's total margin, never per unit, so rounding happens once.

## 4. Order lifecycle

```
pending_payment ─► paid_escrow ─► supplier_accepted ─► packed ─┬─► out_for_delivery ─┐
      │                 │                  │                   └─► ready_for_pickup ─┴─► delivered ─► completed
      ▼                 ▼                  ▼                                               │   ▲
  cancelled          refunded           refunded                                       disputed ┘ (release / partial refund)
 (unpaid, timeout)  (supplier declines / times out)                                        └─► refunded
```

- **Delivery code.** On payment the buyer gets a 6-digit delivery code by SMS. At handover they read it out and
  the runner or supplier enters it: that records `delivered` *and* the buyer's confirmation, so the order completes
  and funds are released straight away.
- **No code at handover** (buyer absent, left with a porter, off-campus delivery): the order sits in `delivered`.
  The buyer confirms on the tracking page (phone OTP) or opens a dispute within 48 h; otherwise it auto-completes.
- Unpaid orders are cancelled after 30 min and their reserved stock is restored.

## 5. Milestones

Each milestone ends with: tests green, typecheck + lint clean, README/DECISIONS updated, one commit.

| # | Milestone | Deliverables | Done when |
|---|---|---|---|
| 1 | **Foundation** | Repo, full schema + migrations + DB guards, seed (15 campuses with hostels, pickup points, zones; categories; demo supplier/reseller/admin; demo products), phone-OTP auth with sessions, roles + onboarding with NDPA consent, account deletion, role dashboard shells, PWA manifest + service worker + install prompt, i18n layer, README, DECISIONS, CI | Unit + DB integration tests pass; a user can sign in with OTP on mock SMS at 360px; app installs as a PWA |
| 2 | **Supplier side** | Product CRUD, variants & stock, margin limits, client-side WebP compression + server validation/resizing, storage provider (local mock + Cloudinary/S3) | Supplier can list a product with photos from a phone; tests for validation and ownership |
| 3 | **Reseller side** | Catalogue with filters, margin calculator (live price/profit), "My store", public storefront `/s/<slug>`, WhatsApp `wa.me` share, OG image card generator | Pricing/margin-limit tests; share card renders under 100 KB |
| 4 | **Checkout & payments** | Product page + variant picker, single-product checkout with phone OTP and campus location, Paystack (with mock) behind a payment interface, webhooks (signature + idempotency), ledger postings, tracking page, reconciliation job | Tests for pricing, fee split, kobo rounding, ledger balance, webhook replay; Playwright checkout on mocks |
| 5 | **Fulfilment & payouts** | Supplier order workflow, runner assignment, delivery codes, buyer confirmation, auto-complete job, payouts via Transfers (mocked) with resolve-account, SMS/WhatsApp-link/in-app notifications | State-machine tests; **end-to-end Playwright test of the definition of done** |
| 6 | **Trust & admin** | Ratings, disputes with full/partial refunds, reports + moderation, admin dashboard (verification, campuses, fees, GMV, payouts), verification badges, store pause mode | Refund/partial-refund ledger tests; admin authorization tests |
| 7 | **Polish** | Pidgin strings, offline catalogue cache, Lighthouse mobile ≥ 90, accessibility pass, security review (OTP rate limits, validation, authz audit), deployment notes | Lighthouse report committed; security checklist in README |

## 6. Open questions (defaults already chosen; tell me to change any)

1. **Delivery code completes the order immediately.** It gives sellers fast payouts but no post-handover dispute
   window when the code was used. Alternative: still wait 48 h after a code handover.
2. **Fees default to 10% of the reseller margin and ₦0 supplier flat fee; the platform absorbs gateway fees.**
   On small orders the gateway's processing fee can exceed the platform's cut. Alternative: a small buyer
   service fee shown at checkout.
3. **Delivery fee goes to the runner** for runner delivery, **to the platform** for pickup points, and **to the
   supplier** for supplier-arranged delivery.
4. **Pay on delivery**: allowed when the product allows it and the order is ≤ ₦10,000, or the buyer's phone has
   ≥ 3 completed orders. The supplier collects the cash; the reseller's margin and fees are then deducted from
   the supplier's balance (payouts pause while it is negative).
5. **One storefront per reseller and one supplier per order** (a multi-supplier cart becomes several orders
   paid in one payment).
