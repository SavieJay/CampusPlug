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

### D33. Buyer pages read the database on every request (for now)
D1 planned `"use cache"` with tags for public catalogue data. Milestone 3 does not use it yet: storefronts and
product pages show stock and selling prices that change with every supplier edit, reseller reprice and (from M4)
order, and tagging every one of those mutation sites is easy to get wrong. The pages are small indexed queries
behind `loading.tsx` skeletons. Revisit in M7 (Lighthouse) with tags on store and product, if measurements call for it.

### D34. Store items
Adding a product that's already in the store updates its profit. Removing one is a soft delete (`isActive=false`),
because orders will point at the row and because adding it back restores the same share code, so links already
sent work again. New and re-added products go to the top; resellers move them up and down. A store lists up to
200 products. The store link (slug) can't be changed after onboarding: it has already been shared. Every store
action takes the store from the session; another store's item id returns 404 (as D30).

### D35. A read-only product page arrives in M3
PLAN put the product page in M4. A share link needs somewhere to land, so `/s/<store>/p/<code>` ships now with
photos, options, price, "Only N left" (at 3 or fewer), and delivery options for the store's campus, plus a note
that ordering opens soon. M4 adds the variant picker and checkout to the same page. A product the reseller removed,
or the supplier paused or deleted, shows "no longer available" and links to the store; a code used with another
store's slug is a 404.

### D36. What resellers see in the catalogue
Live products with at least one active option in stock, from suppliers who aren't paused or deleted. The campus
filter means "the supplier delivers there" (an active delivery rate); it defaults to the store's campus, and
"Any campus" lifts it. Search splits the query into up to 5 words and every word must appear (case-insensitive) in
the title, description, category name or supplier name; `%` and `_` are dropped rather than used as wildcards. It's
`ILIKE` without a trigram index, which is fine at today's catalogue size (index in M7 if needed). Sorts: newest,
supplier price low to high and high to low. 20 per page.

### D37. How promoted products are picked (implements D22)
Running boosts (status ACTIVE, `startsAt ≤ now < endsAt`) on products that match the current filters and search are
the candidates (up to 100, by id). Each page shows `boostSlotsPerPage` of them first, starting at an offset that
moves with the page number and with the hour, so every boosted product gets turns across pages and through the day,
and a page doesn't reshuffle on every refresh. A promoted product isn't repeated in the normal list on the same
page. Setting `boostSlotsPerPage` to 0 switches promotion off. The demo seed adds one running boost (the reading
lamp) without a payment, so "Promoted" can be seen before boost purchases exist (M4/M5).

### D38. Margin calculator
Profit in naira or percent (up to 2 decimals). The starting suggestion is about 15%, rounded so the price ends in
₦50; quick picks offer prices at about 10, 15, 20 and 30%. The breakdown shows buyer pays, supplier gets, your
profit, the 10% fee and "you keep per sale", per option when options are priced differently. The client and the
server use the same functions (`src/lib/margin.ts`, `src/lib/pricing.ts`); the server re-checks the only limit, the
maximum order total (D32), and names the option that would pass it.

### D39. Share picture
`/s/<store>/p/<code>/card` is a 1080px square JPEG under 100 KB: photo, product name, price, "Pay on delivery",
"Delivered on X" and a footer with the store name and link. It's drawn with `next/og` and re-encoded with sharp,
stepping down size (to 540px) and quality until it fits. Text is limited to characters the bundled font has, so
rendering never fetches fonts or emoji from the internet: Yoruba and Igbo letters keep the accents that compose
into one character, Hausa hooked letters become their plain forms, emoji are dropped and ₦ is drawn as a shape.
Cached by ETag, 5 minutes of HTTP cache, and an in-memory LRU of 64; a new price, title or photo makes a new card.
Cover photos are read from storage or the seed folder, or fetched over https with a 5 s timeout and a 3 MB cap.
The service worker doesn't cache cards (prices change).

### D40. What buyers are told
Only selling prices: never the supplier's price, the reseller's margin, the fee, or the supplier's name. Sold-out
products sit at the end of the storefront. A store whose reseller account isn't active is a 404. "Delivered on X
campus" (page, WhatsApp message, picture) is only said when the supplier delivers to the store's campus.

### D41. `Card` and `ProductPhoto` take overrides
Both joined their default classes with the caller's, so `p-0`, `bg-brand-50` or `rounded-none` could lose to the
default depending on stylesheet order (the dashboard's green tile was white). A background, padding, ring colour
or rounding passed in now replaces the default instead of competing with it.
