# Decision log

Defaults picked without asking, and why. Newest at the bottom of each milestone. Change any of them by
editing this file in the same PR as the code.

## Milestone 0–1: Foundation

### D1. Next.js 16.5 with Cache Components on
`create-next-app` now enables `cacheComponents` and `partialPrefetching`, and the Next.js docs say both become
mandatory in the next major. Building with them from day one avoids a migration later. Consequence: anything
that reads cookies or queries the DB at request time sits behind a `<Suspense>` boundary (we use `loading.tsx`
skeletons, which the brief wants anyway), and public catalogue data will use `"use cache"` with tags.

### D2. Prisma pinned to 7.10.1
npm's `latest` tag for Prisma currently points at an 8.0 release candidate. We pin the last stable 7.x and the
matching `@prisma/adapter-pg`. Prisma 7 needs a driver adapter and a `prisma.config.ts`; both are in place.

### D3. Money is `integer` kobo in Postgres and `number` in TypeScript
Postgres `integer` holds up to ₦21,474,836.47 per amount. Single prices, order totals and ledger entries are far
below that (orders are capped by `PlatformConfig.maxOrderKobo`, default ₦500,000). Balances and GMV are computed
with `SUM()`, which Postgres returns as `bigint`, and converted with a safe-integer check. This keeps the code
simple (no `bigint` plumbing through React) while staying exact. If single amounts ever need to exceed the cap,
the columns can be migrated to `bigint`. All arithmetic goes through `src/lib/money.ts`, which rejects
non-integers.

### D4. Ledger integrity is enforced by the database, not only by code
Signed entries (debit +, credit −). A deferred constraint trigger rejects any ledger transaction with fewer than
2 entries or a non-zero sum at COMMIT; triggers reject UPDATE/DELETE/TRUNCATE on ledger tables and UPDATE/DELETE
on `OrderEvent`. CHECK constraints enforce the order arithmetic (`total = base + margin + delivery`, etc.).
Corrections are new reversing transactions, never edits.

### D5. Custom phone-OTP auth with database sessions (not Auth.js)
Auth.js has no first-class phone-OTP provider, and buyers need OTP at checkout without creating an account, so
the OTP service is needed regardless. Database sessions (random 256-bit token in an httpOnly cookie, SHA-256 in
the DB) can be revoked instantly, which account deletion, suspension and "log out everywhere" need.

### D6. OTP rules
6 digits from `crypto.randomInt`, stored as HMAC-SHA256 keyed with `AUTH_SECRET`, valid 10 minutes, 5 wrong
attempts per code, 60 s resend cooldown, at most 5 codes per phone per hour and 20 per IP per hour (IP stored
only as a salted hash). Verification uses a constant-time compare. Responses do not reveal whether a phone
number has an account.

### D7. Roles as an enum array on `User`; buyer is implicit
`SUPPLIER`, `RESELLER`, `RUNNER`, `ADMIN`. Anyone can buy, so there is no buyer role. Users add supplier/reseller
roles themselves in onboarding; `RUNNER` is approved by an admin (M5); `ADMIN` is granted only by seed or the
`npm run admin:grant` script.

### D8. Hand-written service worker instead of next-pwa/Serwist
Next 16 builds with Turbopack by default, and the popular PWA plugins hook into webpack. A ~100-line
`public/sw.js` covers what we need: precache the shell and offline page, cache-first for static assets and
images, network-first for pages. M7 adds the offline catalogue cache.

### D9. No web fonts
The scaffold's Google fonts were removed. A system font stack costs zero bytes on 3G and renders instantly.

### D10. Account deletion anonymises, it does not erase financial records
NDPA lets us keep records we are legally required to keep. Deleting an account removes sessions, profile
details, bank accounts and verification data, replaces the phone with a tombstone (`deleted:<id>`), and keeps
orders and ledger entries (anonymised) for accounting. Implemented in M1 for users with no money in flight;
M5 adds the "settle balance first" check.

### D11. Seed campuses are real; hostels and pickup points are samples
Campus names and locations are real. Hostel and pickup-point lists are a starting sample, marked "verify
locally" in the seed, for admins to correct through the admin UI (M6).

### D12. Integration tests apply the migration SQL files directly to a throwaway database
The test setup recreates the `campusplug_test` schema and runs every `prisma/migrations/*/migration.sql` in
order, so tests exercise the exact production DDL (including triggers) and do not depend on the Prisma CLI.

### D13. IDs are `cuid()`; timestamps are UTC
Displayed in `Africa/Lagos` (WAT, UTC+1, no DST).

### D14. i18n is a small typed dictionary, not a library
`en` is the source of truth; `pcm` (Pidgin) entries are optional and fall back to English. Locale comes from a
cookie, then the user's saved preference. Keeps the bundle small; can move to `next-intl` later if needed.

### D15. Phone numbers
Accepted inputs: `0803…`, `803…`, `234803…`, `+234 803…` (spaces, dashes and brackets ignored). Stored as
E.164 `+234XXXXXXXXXX`; the national number must be 10 digits starting with 7, 8 or 9. Nigerian numbers only
for now.

### D16. Delivery code and dispute window
See PLAN.md §5 and open question 1. Code entered at handover = buyer confirmation (completes immediately).
Without a code, 48 h to confirm or dispute, then auto-complete.

### D17. Migration SQL in this repo was generated with Prisma's WASM schema engine
The build sandbox could not download Prisma's native engine, so the initial migration was produced by
`@prisma/schema-engine-wasm` at the exact engine commit used by prisma 7.10.1 (same output as
`prisma migrate dev`). On a normal machine use the usual `npx prisma migrate dev`.

### D18. Client IP comes from the right-hand end of X-Forwarded-For
The per-IP OTP limit exists to stop SMS pumping (someone triggering thousands of paid SMS to many numbers).
Proxies append to `X-Forwarded-For`, so its left-most entry is whatever the client sent and is trivially forged.
We take the entry `TRUSTED_PROXY_HOPS` from the right (default 1: Vercel, Render, Fly or one Nginx). With 0 or
no header, the per-IP limit is skipped and the per-phone limits still hold. `next start` itself only fills the
header with the socket address when it's missing (it never appends), so with no proxy the single entry is the
real client. M7's security review adds a global hourly SMS budget as a final backstop.

## Owner decisions, 9 Dec 2026 (after the plan review)

### D19. Fees: 2% of the reseller margin; suppliers pay only for boosts (rate superseded by D31: now 10%)
The owner set the fee structure: 2% from resellers, plus optional paid boosts for suppliers. Implemented as
`PlatformConfig.platformFeeBps = 200` applied to the order's total reseller margin (rounded half-up once), which
keeps the brief's "percentage of the reseller's margin" model. The per-order supplier flat fee is removed
(column dropped). The migration resets the rate from the old 10% default to 2% only if nobody had changed it.
The owner later confirmed the fee is a percentage of the reseller's profit, and set it to 10% (D31).

### D20. The supplier arranges delivery and receives the delivery fee
Owner decision. Every delivery method is the supplier's job: drop-off at a pickup point, delivery to the buyer's
hostel or department, or supplier-arranged delivery to another campus. So:
- Suppliers set their own fees in `SupplierDeliveryRate` (per campus and method). No row, or an inactive one,
  means the method isn't offered there. New suppliers start with pickup point and campus delivery on their home
  campus at the campus's suggested fees (`Campus.defaultPickupFeeKobo`/`defaultDeliveryFeeKobo`, zone fees).
- The buyer pays the fee at checkout; the supplier earns `base + delivery` (DB CHECK on `Order`).
- `CAMPUS_RUNNER` became `CAMPUS_DELIVERY`. Runners stay as campus helpers a supplier can assign to an order
  (so they can enter the delivery code), but the supplier pays them directly: `RUNNER_BALANCE` and runner
  payouts are removed.
- Delivery fees are capped at ₦20,000 to catch typos.

### D21. Pay on delivery
Owner decision: allowed when the supplier enables it on the product, and the order is ₦10,000 or less or the
buyer's phone has 3+ completed orders. The supplier collects the cash and keeps base + delivery; on completion
the margin is debited from the supplier's balance and credited to the reseller (minus the platform fee) and the platform
(`POD_SETTLED`). Supplier balances may go negative. Default added on top: pay on delivery stops for a supplier
whose balance would fall below −₦20,000 counting open pay-on-delivery orders (`podMaxSupplierDebtKobo`), and payouts
pause while a balance is negative. Without a limit, a supplier could collect cash on many orders and never cover
the resellers' margins. Rules live in `src/server/money/pay-on-delivery.ts` with tests.

### D22. Boosts
Suppliers buy a `BoostPlan` (seeded at 1 day ₦200, 3 days ₦500, 7 days ₦1,000; admins change them) for one product.
While active, the product is shown first in reseller catalogue pages and searches **that it already matches**,
labelled "Promoted", up to `boostSlotsPerPage` (3) per page, rotated when more qualify. A boost never overrides
filters, moderation, stock or a paused store. Buyers never see the catalogue, so boosts don't change what
buyers see on a reseller's storefront. Paid by bank transfer (M4) or from the supplier's balance (M5).

### D23. Payments: OPay dynamic virtual accounts first, Paystack behind the same interface
The owner suggested OPay's dynamic virtual accounts. Bank transfer is how Nigerian students pay, so a one-time
account number per order is the primary checkout method. OPay's Cashier API offers per-order virtual accounts,
cards, USSD and OPay wallet payments, plus transfer-to-bank and name enquiry for payouts. Paystack (Pay with
Transfer, cards, Transfers API) implements the same interface as the fallback; Flutterwave is dropped from
scope unless needed. Payouts go out from the provider that collected the money. OPay's merchant pricing isn't
published, so it has to be agreed with OPay before launch. `PaymentProvider` gains `OPAY`; `Payment` gains
`purpose` (order or boost) and the virtual account details.

### D24. Schema changes after Milestone 1 are new migrations
`20261209200000_fees_delivery_boosts` changes the schema for D19–D23 without editing committed migrations, so a
database that already ran Milestone 1 upgrades in place. Enum values and fee columns are renamed (not dropped and
re-added) to keep data. In this sandbox the SQL comes from a schema-to-schema diff by Prisma's WASM engine,
reviewed by hand; on a normal machine use `npx prisma migrate dev`.

## Milestone 2: Supplier side

### D25. Photo storage: local disk or any S3-compatible bucket (not Cloudinary)
The server already resizes and re-encodes every photo with sharp, so Cloudinary's on-the-fly transformations
would go unused. An S3-compatible provider covers Cloudflare R2 (no egress fees, good for image-heavy
pages), DigitalOcean Spaces and AWS S3 with one implementation. It signs requests with `aws4fetch` (a few KB)
instead of the AWS SDK. Local storage writes under `UPLOAD_DIR` and is served by `/media/<key>`; it suits
development and single-server deployments, not serverless hosts.

### D26. Photo pipeline: shrink on the phone, re-check and re-encode on the server
- **Phone:** the browser decodes the photo (applying its rotation) and re-encodes it as WebP (JPEG on browsers
  that can't encode WebP), longest side 1280px, stepping quality and size down until it's ≤200 KB. A 4 MB camera
  photo costs ~150 KB of data.
- **Server:** never trusts the upload. Reads at most 2 MB (streamed, so a lying `Content-Length` can't make
  it buffer more), detects the real type from the first bytes (JPEG/PNG/WebP only; HEIC and SVG refused with
  a clear message), decodes with a pixel limit, applies EXIF rotation, then writes a main WebP (≤1080px,
  ≤200 KB) and a thumbnail (≤360px). All metadata is dropped, including GPS location, which phones embed by
  default and which would reveal where a supplier lives.
- Keys are random and never reused, so photos are cached as immutable for a year. Lists and grids load the
  thumbnail; pages render our pre-sized files directly instead of through the Next.js image optimizer (which
  would need every S3 host configured and re-encode work we've already done).
- Up to 6 photos per product; the first is the cover. A listed product can't lose its last photo.

### D27. Product lifecycle and moderation
`DRAFT → ACTIVE ⇄ PAUSED`, `REMOVED` at any time (a soft delete, kept for order history; boosts are cancelled).
Publishing needs a photo and an available option. Listings are screened against a short, specific list of
prohibited terms (drugs, weapons, counterfeit, exam leaks). A match sends the listing to `PENDING_REVIEW` for an
admin (M6) instead of blocking the supplier, and logs the match. The list avoids common false positives (glue
guns, Expo markers, Arizona iced tea). Editing a live listing re-runs the screen.

### D28. Options (variants)
Every product has at least one option; a product without sizes or colours has a single "Default". Options have
their own stock and an optional price override. An option that has been ordered can't be deleted, only hidden,
because order items reference it.

### D29. Forms and Next.js 16 route preservation
With Cache Components on, Next.js keeps recently visited pages mounted (hidden) for instant back navigation.
"Add a product" therefore clears its fields and photos after saving, so the next visit starts empty. The edit form
is keyed on the product's `updatedAt` so it reloads fresh data after a save. End-to-end tests use role-based
selectors, which skip hidden pages.

### D30. Product APIs check ownership in the query
Every product, photo and status operation loads the product with `supplierId` from the session in the `WHERE`
clause. Another supplier's product id returns 404, never 403, so ids can't be probed.

## Owner decisions, 10 Dec 2026

### D31. The platform fee is 10% of the reseller's profit
Owner decision, replacing the 2% of D19. The fee is still a percentage of the reseller's margin (not of the
selling price), applied once to the order's total margin and rounded half-up to the kobo. It stays an
admin-editable setting (`PlatformConfig.platformFeeBps = 1000`). Migration
`20261210120000_fee_10pct_uncapped_margin` changes the default and moves an existing 2% row to 10%, leaving any
other admin-chosen rate alone. Worked example: on a ₦300 margin the reseller keeps ₦270 and the platform ₦30.

### D32. Resellers set any profit; suppliers no longer limit it
Owner decision. The brief had suppliers set a minimum and maximum reseller margin per product; these are removed
(`Product.marginMinKobo`/`marginMaxKobo` and their CHECK constraint are dropped, and the fields are gone from the
product form). A reseller's profit can be any amount from ₦0 up, fixed or as a percentage (the old 1000% cap on
percentages is gone too). The one remaining ceiling is the platform's maximum order total
(`PlatformConfig.maxOrderKobo`, ₦500,000 by default): a single item's selling price can't exceed it
(`checkResellerMargin` in `src/server/money/pricing.ts`). That cap keeps amounts inside the database's integer range
and limits fraud exposure; admins can raise it. Suppliers' product form now explains that resellers add their own
profit on top and that the supplier always gets their own price in full.

## Milestone 3: Reseller side

### D33. Share card: next/og with a bundled Noto Sans subset, re-encoded as JPEG
`/s/<store>/p/<code>/card.jpg` is the image resellers post to WhatsApp Status and the page's link preview
(`og:image`). It's 800×1000 (Instagram's 4:5 portrait): photo, store name, title, selling price, store link and
"Order now". The font bundled with `next/og` has no ₦, so `assets/fonts/` carries Noto Sans (OFL) subset to Latin
plus ₦ (~22 KB per weight). Satori renders PNG (~1 MB with a photo); sharp re-encodes it as JPEG at stepped quality
until it's ≤100 KB (a noisy worst-case photo lands at ~90 KB, real ones at ~30 KB). An ETag built from the item,
product, price and photo lets phones and CDNs revalidate with a 304 instead of downloading it again. "Share photo
card" uses the phone's share sheet with the image file where the browser supports it, and downloads it otherwise.

### D34. Catalogue rules
- Defaults to the reseller's own campus; "All campuses" or any single campus can be picked. Filters: category,
  price range (on the supplier's price, which is what resellers see), minimum average supplier rating (ratings
  arrive in M6, so the filter shows only rated suppliers), search in title and description, sort by newest or
  price. Malformed URL parameters are ignored rather than shown as errors.
- Only live, in-stock products from open suppliers appear.
- Promoted (D22): up to `boostSlotsPerPage` active boosts **matching the current filters** go first, picked at
  random on each page view so every boosted product gets seen; a promoted product isn't repeated in the same
  page's ordinary results. Pages are numbered (20 per page, up to 50 pages); cursor paging can replace it if
  the catalogue grows large.

### D35. Removing a product from a store hides it; share links keep working
A store item is never deleted: removing it hides it. Links already shared open a "no longer available" page
pointing to the rest of the store instead of a dead page, the item's short code is never reused for another
product, and adding the product back restores the same link. Changing the store link itself does break old
links; the settings form warns before saving. A redirect from old store links can be added later if needed.

### D36. One calculator for the browser and the server
`src/lib/margin.ts` parses the profit (₦ amount or %, any size) and computes, per option, what the buyer pays and
what the reseller keeps after the 10% fee. The calculator and the server's save use the same code, so the
numbers can't disagree. The fee shown is per item; at checkout it's computed once on the order's total
profit (D19), which for several items can differ from the per-item sum by at most a kobo.

### D37. Buyer pages show selling prices only, and wait for checkout
The public store and product pages read through `src/server/storefront/public.ts`, which never returns the
supplier's price or the profit split; integration and end-to-end tests check that neither appears. Until
checkout lands in Milestone 4 the product page's "Order now" button is disabled with a note. These pages are
rendered per request for now; caching them with `"use cache"` and tags is part of the Milestone 7
performance pass.
