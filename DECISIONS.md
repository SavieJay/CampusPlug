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

## Milestone 4: Checkout and payments

### D42. One product per order, priced on the server
An order is one option of one product, any quantity up to 20, from one store (PLAN open question 3: one supplier per
order). Checkout is one page: option and quantity, campus and the supplier's delivery methods for it (a pickup point
must be chosen; hostel delivery needs a hostel or a place, plus a room or note; other-campus delivery needs an
address), name and phone, then bank transfer or pay on delivery. The browser's totals are a preview; the server
recomputes every price from the database (`quoteOrder` in `src/lib/order-quote.ts`, the same function the form uses),
snapshots the fee settings on the order, and the DB CHECKs re-verify the arithmetic. The product page's "Order now"
is a plain GET form, so it works before JavaScript loads.

### D43. Proving the buyer's phone
Buyers don't need an account. Their number is proved with a 6-digit code (purpose CHECKOUT, same limits as sign-in:
60 s cooldown, 5 codes per phone and 20 per IP per hour, 5 wrong attempts), or by being signed in with that same
number. The code is checked last, after everything else is valid, so a typo elsewhere doesn't burn it. If an active
account owns the number, the order is linked to it. A phone may have at most 3 transfer orders waiting for payment at
once: each one holds stock for up to 30 minutes, so this stops one number from emptying a shop.

### D44. The tracking link is the receipt
Each order gets a random 32-character token; `/o/<token>` shows its status, items, totals, delivery and updates,
and the account to pay into while payment is due. The link is texted to the buyer and anyone holding it can read the
order (like a paper receipt), so the page is `noindex`, sent with `Referrer-Policy: no-referrer` and
`Cache-Control: private, no-store`, isn't cached by the service worker, and never shows the supplier, their price or
the margin. Buyers sign in to nothing.

### D45. Stock is held when the order is placed; pay-on-delivery orders start as PLACED
Placing an order takes the stock straight away (a conditional decrement, so two buyers can't get the last one). A
transfer order waits in `PENDING_PAYMENT` for 30 minutes (`paymentTimeoutMinutes`); with nothing received 2 minutes
after that, it's cancelled and the stock goes back. A pay-on-delivery order starts in a new status, `PLACED`, until
the supplier accepts it in Milestone 5 (PLAN §5 had it start at `supplier_accepted`, but the supplier has to see and
accept it first). `PLACED` counts as a supplier to-do and as the reseller's pending earnings. Cancelled and unpaid
orders don't count as sales.

### D46. Money moves only on the provider's word, and wrong amounts are handled
A webhook is only a hint: its signature is checked, it's stored once per event (a replay returns 200 and does
nothing), and then the provider is asked for the payment's status. That answer is applied in one transaction that
locks the payment row; every ledger posting has an idempotency key. The reconciliation job asks the same question for
open payments a minute old or more, so a lost webhook only delays things. What's applied:

| Received | Result | Ledger |
|---|---|---|
| exactly the amount | order `PAID_ESCROW` | `BUYER_PAYMENTS` → `ESCROW` |
| more | order paid, the excess owed back (`OVERPAID`) | `BUYER_PAYMENTS` → `ESCROW` + `REFUNDS` |
| less | order cancelled, stock back, everything owed back (`UNDERPAID`) | `BUYER_PAYMENTS` → `REFUNDS` |
| after the window closed | order back on if its stock can be taken again, else all owed back (`LATE`) | as paid, or → `REFUNDS` |
| more money on a payment already settled | owed back | `BUYER_PAYMENTS` → `REFUNDS` |
| a gateway fee reported | absorbed by the platform (open question 2 is still open) | `GATEWAY_FEES` → `BUYER_PAYMENTS` |

An underpaid order is cancelled at once instead of waiting for a top-up (PLAN §4 said "stays unpaid"): the account is
one-time, the stock is released for other buyers, and the buyer can simply order again. Money owed back is recorded on
the payment (`refundDueKobo`, `issue`) and in `REFUNDS`, the buyer is told by SMS and on the tracking page, and the
refund is sent in Milestone 6 with the rest of the refund tooling.

### D47. Payment providers
`PaymentGateway` (`src/server/providers/payments/`) has three methods: create a one-time transfer account, verify a
reference, and parse/verify a webhook. `PAYMENT_PROVIDER` picks mock (default), OPay or Paystack; webhooks go to
`/api/webhooks/payments/<opay|paystack>`, and the other segments return 404. Each payment remembers its provider, so
switching providers never misroutes an old payment; open payments of the previous provider simply expire. An account is
never shown for longer than our own window: the provider's expiry is capped at ours. Notes per provider:
- **OPay** (Cashier `BankTransfer`): written from OPay's public docs, not yet run against their sandbox. Requests are
  signed with HMAC-SHA512 of the body; callbacks with HMAC-SHA3-512 over OPay's field template. To confirm with OPay
  before going live: which key signs the status query (the docs disagree), that `amount.total` is in kobo, and how a
  partial transfer is reported. OPay returns no account name, so the page shows "CampusPlug".
- **Paystack** (Charge API, `bank_transfer`): also not yet run against test mode. Paystack needs an email on every
  charge; buyers don't give one, so a per-payment placeholder on our own domain is sent, never the buyer's phone.
- **Mock:** an in-memory bank with test account numbers starting `99`, signed webhooks, and a "pretend to pay" action.
A provider failure when opening the account cancels the order (stock back) and tells the buyer nothing was charged.

### D48. Boosts are bought by bank transfer
On their product's page a supplier picks a boost plan and gets a one-time account, as buyers do. The boost becomes
`ACTIVE` once paid; bought while another boost on that product runs, it starts when that one ends. Unpaid boosts are
cancelled with the payment window. Only the supplier's own live products can be boosted. Paying from the supplier's
balance comes with payouts in Milestone 5 (PLAN §3 already has the posting).

### D49. Scheduled jobs: a worker, or a cron call
`npm run worker` runs the jobs every minute: reconcile open payments, expire unpaid orders and boosts, and mark ended
boosts `EXPIRED`. Hosts without a long-running process can call `POST /api/cron/run` with
`Authorization: Bearer $CRON_SECRET` instead (404 when `CRON_SECRET` isn't set). Both are safe to run at the same time
as webhooks: every step locks the payment it changes. Buyers, suppliers and resellers are texted when an order is
placed, paid, cancelled or owes money back (one `Notification` row per text; a failed SMS doesn't undo anything).

### D50. Test mode
With the mock provider (outside production, or with `ALLOW_MOCK_OUTBOX` on a demo build) the payment panel shows
"Pretend to pay (test mode)". It calls `/api/dev/payments/simulate`, which makes a mock transfer and feeds its signed
webhook through the same code path a real provider's takes. Both disappear with a real provider.

## Milestone 5: Fulfilment and payouts

### D51. The order state machine lives in one table
`src/lib/order-flow.ts` lists every action (accept, decline, pack, dispatch, cancel, deliver with code, mark delivered,
buyer confirm, auto-complete, accept timeout), the statuses it can start from, who may take it, and where it leads. The
server enforces it and the pages ask it which buttons to show, so they can't disagree. Each change locks the order row,
re-checks the table, updates the order guarded on the status it read, writes an `OrderEvent` and posts its money, all in
one transaction: two taps at once (accept and decline) can't both win (409 for the loser). Choices made:
- **Packing is optional.** A supplier can send an order straight after accepting.
- **Dispatch** leads to `READY_FOR_PICKUP` for pickup-point orders and `OUT_FOR_DELIVERY` otherwise. A
  supplier-arranged delivery (another campus) needs a note on how it was sent (courier, waybill number); the buyer sees it.
- **Backing out:** before accepting, the supplier declines; after accepting, they can cancel until it's sent out, not
  after. Either way the stock goes back and a paid order is `REFUNDED` (escrow → `REFUNDS`, owed to the buyer and sent
  with Milestone 6's refunds); a pay-on-delivery order is `CANCELLED`, with nothing to give back.
- **The buyer can confirm** from the tracking page as soon as the order is on its way, not only after "delivered":
  they may already have it.
- Unpaid transfer orders that expired (`CANCELLED` without payment) were never the seller's: suppliers and resellers
  don't see them.

### D52. The delivery code
The 6-digit code is derived from the order id with `AUTH_SECRET` (HMAC), and only an HMAC of it is stored. That lets the
tracking page show it again (until handover) without keeping it in the database. It's texted to the buyer when the
supplier accepts, first in the message so phones offer to copy it. The supplier or the assigned runner enters it at
handover; the right code completes the order at once (D16, PLAN open question 1). Wrong codes are counted on the order:
after 5 the code is locked, and the supplier marks the order delivered instead, so the buyer confirms it (or it
auto-completes). Changing `AUTH_SECRET` changes every code still out; the old ones stop working.

### D53. Timeouts: 24 hours to accept, 48 hours to complete
A paid order not accepted within `acceptTimeoutHours` (new platform setting, 24 by default) of payment is refunded; a
pay-on-delivery order, 24 hours after it was placed, is cancelled. Buyer, reseller and supplier are told. A delivered
order nobody confirmed or disputed completes `autoCompleteHours` (48) after it was marked delivered, and the buyer gets
a "complete" text. Both run in the worker (or the cron call), one order at a time through the same transition code.

### D54. Runners
On an on-campus order (pickup point or hostel delivery), once accepted and until it's handed over, the supplier can give
it to an approved, available runner on the order's campus (or take it back). The runner is texted and sees, on
`/runner`, the item, where to collect it, the buyer's name and phone and where to deliver, and a box for the buyer's code.
That's all a runner can do with an order; marking it delivered without a code stays with the supplier. Runners need an
approved `RunnerProfile`; approving runners is admin work (Milestone 6), and the demo has one (Segun, 0800 000 0006).
Runner pay is between the supplier and the runner for now. Resellers see their sales and earnings, never the buyer's phone.

### D55. Changing the payout account needs an SMS code
Saving a bank account runs a name enquiry first (the user sees the account holder's name), then needs a fresh 6-digit
code sent to the user's own phone (new OTP purpose `BANK_ACCOUNT`, same limits as sign-in). Someone holding an unlocked,
signed-in phone still can't redirect the earnings to their own account without also reading that phone's SMS. Each
user has one default account; saving another makes it the default.

### D56. Payout providers
Payouts go out through the provider that collects payments (PLAN §4), via four new `PaymentGateway` methods: list banks,
resolve an account, send a transfer, check a transfer.
- **Paystack Transfers:** a transfer recipient is created once per account and reused; transfer references are
  lowercase (Paystack requires it). `transfer.success`, `transfer.failed` and `transfer.reversed` webhooks arrive at the
  same webhook URL as payments and are matched to the payout by reference; the status is then fetched from Paystack, as
  for payments. A transfer waiting for an OTP in the Paystack dashboard stays pending: turn OTP off for API transfers.
- **OPay:** OPay's current docs don't cover payouts. The client uses the transfer-to-bank, transfer status and bank list
  endpoints of OPay's v3 merchant API as its official SDKs (2021) use them (`OPAY_PAYOUT_BASE_URL`, default the sandbox;
  bank list and name enquiry authorised with `OPAY_PUBLIC_KEY`, transfers signed with the secret key). The name enquiry
  endpoint isn't in the SDKs; it's the one community clients use. OPay sends no callback for transfers, so OPay payouts
  are followed by polling. **Confirm all of this with OPay before going live**, along with the points in D47.
- Requests to OPay are now signed over JSON with keys sorted alphabetically, as OPay's signing guide asks. This changes
  the M4 payment client too (the bytes sent and signed are the same object, only the key order differs).
- **Mock:** a test bank list (real CBN codes) and test accounts: numbers starting `000` don't resolve; ending `9999`
  fail; ending `8888` stay pending until settled; anything else is paid at once.

### D57. Payouts: money leaves the balance first
A withdrawal takes the amount out of the balance in the same transaction that records it (balance →
`PAYOUTS_IN_TRANSIT`), then asks the provider to send it. Paid: `PAYOUTS_IN_TRANSIT` → `BUYER_PAYMENTS`. Failed:
back to the balance. Reversed by the bank after being paid: back to the balance too (`BUYER_PAYMENTS` → balance).
- Balances are checked under a per-user Postgres advisory lock (also taken by boost-from-balance), and a partial
  unique index allows one open payout per user and source, so two taps can't spend the same naira twice.
- Each payout has a fixed reference sent with every attempt: a timeout leaves it `REQUESTED`, and reconciliation asks
  again with the same reference, which can't pay twice. A refused request is checked with the provider before the
  money goes back.
- Rules: minimum ₦1,000 (`minPayoutKobo`), no fee, one withdrawal at a time per balance, any amount up to what's
  available. **Supplier earnings need verified identity** (`kycStatus = VERIFIED`); the KYC flow itself is Milestone 6,
  and the demo suppliers are seeded as verified. Resellers can withdraw without KYC for now (open for Milestone 6). A
  supplier balance that's negative after pay-on-delivery orders simply has nothing to withdraw.
- Open payouts are reconciled every minute by the worker; users are texted when a payout is paid, fails or is reversed.

### D58. Boost from balance, notifications, and the definition of done
- **Boost from balance:** the product page's boost card offers "My earnings" when the supplier's available balance
  covers the plan. It starts at once (or after the running boost) and posts `SUPPLIER_BALANCE` → `PLATFORM_REVENUE`.
- **Notifications:** texts for every step a person has to know about (accepted with the delivery code, sent out or ready
  for pickup, delivered, completed with earnings, refunded or cancelled, runner assigned, payout paid or failed). Each is
  a `Notification` row; an SMS failure never undoes the order change. An in-app notifications page isn't built.
- **Definition of done** (the end-to-end test, `tests/e2e/fulfilment.spec.ts`): the original brief's definition wasn't
  in the repository, so it's taken to be the full money loop: a buyer orders from a reseller's link and pays; the
  supplier accepts, gives it to a runner and sends it out; the runner enters the buyer's code; the order completes and
  both balances are credited; the supplier and the reseller each add a bank account (name enquiry + SMS code) and
  withdraw, and see the payout paid.

## Milestone 6: Trust and admin

### D59. Disputes
- **Who and when:** the buyer opens one from the tracking page, only for an order in `DELIVERED` (handed over without
  the code) and within `disputeWindowHours` (48 h by default) of delivery. An order completed with the buyer's code
  can't be disputed: reading out the code is the buyer's confirmation (D52). The reasons are: didn't get it, wrong
  item, damaged, not as described, other, plus a description. Evidence photos aren't built yet; the admin can call
  both sides (their phone numbers are on the dispute).
- **Effect:** the order goes to `DISPUTED`, stops auto-completing, and the money stays in escrow (or, for pay on
  delivery, nothing is settled). The supplier and reseller are texted. The supplier can reply on the order page, and
  edit the reply, until it's decided. The buyer can withdraw the report: the order completes and settles as normal.
- **Decision (admins only, with a note both sides see):** *release* (the order completes as if confirmed), *partial
  refund* of R where 0 < R < total (completes; `refundedKobo` = R), or *full refund* (`REFUNDED`, also for pay on
  delivery, `cancelReason` "dispute_refunded"). Stock isn't returned: the goods were handed over.
- **Who pays for a refund** (`splitAfterRefund`): the supplier's share first, then the reseller's, then the platform's.
  A part-refund is nearly always about the goods, which the supplier sends; the reseller only loses their profit once
  the supplier's share is gone. Paid orders post one transaction under the order's release key (`release:<id>`, so
  nothing can also release it): `ESCROW` total → supplier s′, reseller r′, platform p′, `REFUNDS` R, typed
  `ESCROW_RELEASED`, `PARTIAL_REFUND` or `REFUND`. Pay on delivery: the supplier holds the cash, so
  `SUPPLIER_BALANCE` (total − s′) → reseller r′, platform p′, `REFUNDS` R (key `pod:<id>`); the balance may go
  negative, like any pay-on-delivery margin (D21).
- Every decision is in the order's history and the audit log, in the same transaction as the money.

### D60. Refunds are sent to an account the buyer proves is theirs
- A `Refund` row is created wherever a refund becomes owed, in the transaction that posts it into `REFUNDS`: order not
  filled (declined or not accepted in time), dispute, overpaid, underpaid, paid late. Refunds already owed before this
  milestone were backfilled by the migration.
- The buyer has no account, and a tracking link may have been forwarded (D44), so the tracking page asks for a bank
  account, runs a name enquiry, and needs an SMS code sent to the phone that placed the order (OTP purpose
  `REFUND_ACCOUNT`). The refund is then sent with the provider's transfer API, like a payout.
- Status `OWED` → `SENDING` → `SENT`. Each attempt gets a fresh reference (`cpr…`) kept while it's in flight, so a
  retry after a timeout can't pay twice. Failed: back to `OWED` with the reason, and the buyer (or an admin) gives
  another account. Sent: `REFUNDS` → `BUYER_PAYMENTS` (key `refund:<id>:sent:<attempt>`). Reversed by the bank after
  being sent: `BUYER_PAYMENTS` → `REFUNDS` and owed again.
- Transfer webhooks are matched to refunds by reference; the worker reconciles refunds in flight every minute.
- Admins can send a refund to an account the buyer gave them by phone (name enquiry), record one paid outside the app
  (e.g. from the provider's dashboard; a note is required and audited), or check one in flight.

### D61. Ratings
- One rating per completed order, by the buyer on the tracking page, within 30 days of completion: 1–5 stars and an
  optional comment. The buyer never sees who supplies the product, so the same stars count for the store (reseller)
  and for the supplier. If a runner delivered it, the buyer can rate the delivery separately (optional).
- Ratings are stored per target (`RESELLER`, `SUPPLIER`, `RUNNER`; unique per order and target), and the profiles'
  `ratingSum`/`ratingCount` are updated in the same transaction. A second rating is refused (409).
- Shown as "★ 4.6 from 12 buyers" on the storefront; suppliers' averages show in the reseller catalogue and to the
  supplier; runners' in the supplier's runner picker. Ratings can't be edited or removed (yet).

### D62. Badges are computed, never stored
- Supplier: **Verified supplier** (identity verified, D65) and **Top rated** (5+ ratings averaging 4.5+).
- Store: **Verified student** (the reseller's account is marked by an admin, who checks a student ID out of band) and
  **Top rated** (same rule).
- Store badges show to buyers on the storefront; supplier badges show to resellers in the catalogue (buyers never see
  the supplier).

### D63. Reports and moderation
- Anyone (signed in or not) can report a product as listed in a store, or a store, from its page: drugs, weapons,
  counterfeit, exam materials, scam, offensive, other. Visitors are limited by an HMAC of their IP (10 reports an
  hour); a repeat report of the same thing by the same person is folded into the first.
- Admins see open reports grouped by what was reported, most reported first, and close them all at once: *dismiss*,
  *remove the listing* (`REMOVED` with a note the supplier sees; its boosts are cancelled), or *take the store down*
  (`suspendedAt`/`suspendedReason`: the store and every link 404, checkout included, until reinstated). Listings the
  screen held for review (D27) are approved or rejected with a note in the same tab.
- Suspending a user (Users tab) is separate: it signs them out everywhere and hides their store and listings.

### D64. Store pause
- Suppliers pause their whole shop from their dashboard, with an optional message and an optional reopen date (up to
  90 days, reopening at midnight Lagos time). While paused their products can't be ordered from any store and leave
  the catalogue; orders already placed carry on. The worker reopens shops (and reseller stores) whose date has passed.
  Pausing one product, or a reseller's store, already existed (M2, M3).

### D65. Supplier identity verification (KYC)
- Suppliers verify with a BVN or NIN at `/supplier/verify`. A KYC provider looks the number up and the name on record
  is compared with the account's name: at least two words in common (accents, case and order ignored), or every word
  of a one-word name. Match: verified at once. No record: rejected. A different name, or a provider that can't say:
  `PENDING` for an admin, who approves or rejects with a reason (the supplier is texted).
- Only an HMAC of the number and its last 4 digits are stored, never the number. One number can verify one account
  (partial unique index on verified checks). 3 checks a day per account.
- Providers behind one interface (`KYC_PROVIDER`): `mock` (documented test numbers) and `manual` (every check goes to
  an admin). A real one (Dojah, Smile ID, Prembly/IdentityPass, YouVerify) is a small client against the same interface;
  which one is an open question for launch (price per lookup, NDPA terms). Production refuses the mock unless
  `ALLOW_MOCK_PROVIDERS=true`.
- **Resellers don't need KYC** to withdraw (D57's open point): their earnings are small and come only from completed,
  paid orders. Revisit if fraud appears; "Verified student" (D62) is the reseller trust signal.

### D66. Admin
- One area at `/admin` with tabs: overview (GMV for 7 days, 30 days and all time, net of refunds; orders by status;
  platform balances: escrow, revenue, refunds owed, payouts in transit; queues; the audit log), disputes, refunds,
  moderation, verification (KYC and runner applications), payouts (open, failed, all, with "check now"), users (search
  by phone, name, business or store; suspend with a reason, reactivate, mark verified student), campuses (campuses,
  hostels, pickup points: added and edited, never deleted, since orders point at them; switched off instead), settings
  (fees, limits, timers, pay on delivery, boost slots, and boost plans). Settings apply to new orders; each order keeps
  the fee settings it was placed with.
- Every admin API goes through `adminHandler`: same-origin check, then a signed-in, active user with the `ADMIN` role
  (401 / 403), before the handler reads anything. A test calls every exported handler under `src/app/api/admin` as
  signed out, as each other role, as a suspended admin and cross-site, and checks the file wraps each export.
- Every admin action writes an `AuditLog` row (who, what, which record, before/after or note), in the same
  transaction as the change. Admins can't suspend themselves or other admins here; admin is granted from the command
  line (`npm run admin:grant`).
- Runner applications: any signed-in student with a campus applies from their dashboard; approving gives the `RUNNER`
  role (D54).
- Route handlers rethrow Next.js's own control-flow errors (`unstable_rethrow`) before mapping errors to JSON, so a GET
  handler that reads the session is rendered per request instead of being caught as a 500 at build time.
- Re-seeding tops demo stock back up (never lowers it), so the demo and the e2e suite can be run again.

## Milestone 7: Polish

### D67. The reseller catalogue works offline (pages already visited)
- The service worker keeps the reseller catalogue pages a reseller has opened (`/reseller/catalogue`, its filtered
  views and product pages), network first, in their own cache of up to 40 pages. Offline, they open from the cache
  with a notice: when the page was saved, that prices and stock may have changed, and that adding products needs a
  connection. Anything not visited (another search, orders, payouts) shows the offline page.
- Only catalogue pages are kept, never orders, payouts, account pages or anything with buyer data. They hold supplier
  products and the reseller's own margins, nothing about other people. Redirected responses (signed out, wrong role)
  aren't cached. Signing out deletes this cache with the public page cache, so a shared phone doesn't keep them.
- Not a full offline sync (D1 rules out a client database): the useful offline case is a reseller on poor data
  checking prices and opening share links before they post.

### D68. Security headers, CSP and production configuration
- Every response gets a Content-Security-Policy: `default-src 'self'`, scripts and styles from the app only
  (`'unsafe-inline'` kept), images from the app, `data:`, `blob:` and the photo bucket's origin, no plugins, no
  framing (`frame-ancestors 'none'`), forms and `<base>` limited to the app. It is built at build time from `APP_URL`
  and `S3_PUBLIC_BASE_URL`. Nonces were left out on purpose: Next.js makes every page dynamic when it has to add a
  nonce, which would cost the static shell and the scores below; inline scripts are Next.js's own bootstrap, and no
  user content is rendered as HTML (no `dangerouslySetInnerHTML` anywhere).
- Also `Strict-Transport-Security` (2 years, subdomains) when `APP_URL` is https, `Cross-Origin-Opener-Policy:
  same-origin`, and the headers from M1 (`nosniff`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options`).
- In production `APP_URL` must be `https://` (http only for localhost); it builds SMS links and the origin check.
- A test reads every API route and fails if one has no auth guard and isn't on a short list of public routes (each
  with its reason), if a mutating handler lacks the same-origin check (webhooks and cron excepted, they're signed),
  or if a body is read without the size-limited readers.
- `npm audit` reported 3 high findings, all one ReDoS in `effect`, which Prisma's config loader pulls in (the CLI
  only, never at runtime and never on user input). `package.json` overrides it to the fixed 3.22.6 until Prisma
  updates; `npm audit` is clean.
- Deployment steps, the production variables and a go-live checklist are in [`docs/DEPLOY.md`](docs/DEPLOY.md).

### D69. What's in Pidgin
- The buyer journey is in Pidgin when the buyer picks it (switch in the header, or the cookie): home, storefront,
  product, checkout, payment, tracking, reporting a problem, refunds, ratings, the offline and not-found pages, and
  order statuses. Buyers arrive from WhatsApp and are the widest audience.
- Dashboards (supplier, reseller, runner, admin), legal pages (the privacy notice must be read as written) and SMS
  messages stay in English for now. SMS especially: one language per message keeps them to one SMS page, and the
  codes and amounts in them read the same either way.
- The Pidgin was written for clarity, not slang, and should be read by a native speaker before launch. Money,
  codes and names are never translated. A test checks every Pidgin key exists in English and keeps the same
  `{placeholders}`.

### D70. Lighthouse, accessibility and D33 revisited
- `npm run lighthouse` runs Lighthouse (mobile, simulated 4G throttling) three times per page against a production
  build and keeps the median; the reports and a summary are in [`docs/lighthouse/`](docs/lighthouse/README.md).
  On 11 Dec 2026: performance 97 to 100 on every page (home, store, product, checkout, tracking, sign-in, reseller
  catalogue, supplier dashboard), accessibility and best practices 100 everywhere, SEO 100 (91 on store and product,
  63 on the two `noindex` pages). CLS is 0 everywhere.
- Two scores sit under 90 on purpose: checkout and tracking pages are `noindex` (SEO), and store and product pages
  stream their `<meta name="description">` into the body for ordinary browsers (Next.js metadata streaming), which
  Lighthouse's current user agent reads as missing; WhatsApp, Facebook and search crawlers are served it in the
  `<head>` (Next.js sends them the blocking version), and their link previews are what matter here.
- Fixed from the first run: text contrast (logo accent, WhatsApp green, hint text on tinted panels; `stone-500` is
  now `#736b65`), and the footer jumping down while a page streams in (CLS).
- An axe-core check (WCAG 2.1 A and AA) runs in the e2e suite on every page, signed out and as each role, and in
  Pidgin on the tracking page.
- D33: buyer pages still read the database on every request. They score in the high 90s for performance on
  throttled mobile, because the shell is static and the data streams behind a skeleton, so `"use cache"` with tags
  isn't worth its invalidation risk yet. Revisit when traffic, not Lighthouse, says so.
- Re-seeding no longer undoes admin edits: campus names, hostels, pickup points and boost plans are only created when
  missing (M6's admin can rename or switch them off).

### D71. Security review: what was found and fixed
An independent read-only review (money movement, access control, auth, data exposure, inputs) found the escrow,
ledger, payout and refund mechanics sound. Fixed from its findings, each with a test:
- **Pay on delivery could be turned into cash.** Completing a pay-on-delivery order credits the reseller's profit at
  once and takes it from the supplier's balance, which may go negative (D21). With free accounts on three SIMs, an
  attacker could run a supplier into debt and withdraw as the reseller; the debt limit was read outside the order
  transaction, so parallel checkouts all passed it. Now:
  - the limit is checked again inside the order transaction under the supplier's funds lock (the same lock as their
    withdrawals) and a per-buyer lock, so parallel checkouts are checked one after another (tested: 6 at once, 2 fit);
  - only a supplier with **verified identity** may owe at all (up to the admin's limit, ₦20,000 by default). An
    unverified supplier can offer pay on delivery only against earnings they already have. One BVN/NIN verifies one
    account (D65), so the most one identity can leave owing is that limit;
  - a phone number can have at most **3 pay-on-delivery orders open**;
  - the buyer can't tap "I got my order" on a pay-on-delivery order before the supplier marks it delivered (the code
    at handover still completes it at once).
- **Open redirect after sign-in:** `next=/%09/evil.example` passed the check, and browsers drop the tab. Redirect
  targets are now parsed the way a browser does, must stay on the site, and may not contain control characters.
- **Text people typed inside our SMS.** Store and business names, product titles and option labels go into texts
  that buyers trust; a store renamed "Ada. NEW ACCT Opay 8012345678" would have put a second account next to the real
  one. Texts now drop runs of 7+ digits and links from that text; the courier note isn't texted (it stays on the
  tracking page); the payment text says "Pay only into this CampusPlug account". Store and business names with a phone
  or account number or a link are refused.
- **Codes per phone are capped per purpose** (5 an hour each), so requesting sign-in codes for someone's number
  can't also block their checkout, bank-account or refund codes.
- An account with pay-on-delivery orders waiting for the supplier (`PLACED`) can't be deleted; the tracking page
  receives only the last 4 digits of a refund account, never the number or name.

Left as they are, with reasons:
- Payout bank accounts weren't matched against the name a supplier verified with. The owner chose to require the
  match, with an admin able to approve business accounts: see D72.
- A price can change between opening checkout and placing the order; the server always prices the order, and the
  buyer sees the new total on the tracking page before paying. Sending the expected total would let the checkout
  ask again; it's a small change if it's ever reported.
- `X-Real-IP` is read when there's no `X-Forwarded-For`: with `TRUSTED_PROXY_HOPS` set, the proxy in front sets
  these headers, and without a proxy (`0`) the per-IP limit is off and the per-phone limits apply.
- OPay: whether the status query's `amount.total` is the amount received or requested must be confirmed in the
  sandbox (D47); if it's the requested amount, underpayments would be read as exact. On the go-live list.

### D72. Supplier earnings go to an account in the verified name, or one an admin approved
Owner decision, 11 Dec 2026, following the security review (D71).
- A supplier withdrawal is paid only to an account whose name (from the bank's name enquiry) matches the name on the
  supplier's verified identity record, by D65's rule (two words in common, any order), or to an account an admin
  approved. Reseller profit isn't affected (resellers don't verify, D65).
- The name compared is the identity record's (`KycCheck.matchedName`), never the name on the CampusPlug account, which
  the user can edit. When an admin verifies an identity by hand, the name they approved is kept on the check. A
  supplier verified with no name on record (the demo data, or a provider that returned none) needs an admin for any
  account.
- An account in another name, a business account say, is held: `/payouts` says whose name it is and whose it should
  be, and the supplier can ask for it to be approved with a note (business name, CAC number). Admins see the request
  under Verification, with the verified name, the account and the note, and approve it or turn it down with a reason
  the supplier sees; the supplier is texted either way and can ask again. Every decision is audit-logged.
- An approval is for the name the admin saw: if the bank later gives that account a different name, it's held again.
- Checked when the payouts page loads and again when a withdrawal is requested, so a held account can't be paid.
