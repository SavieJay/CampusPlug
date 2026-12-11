# CampusPlug

A campus reselling marketplace for Nigerian university students. Suppliers list stock, resellers add their
margin and share products on WhatsApp, and buyers order through a reseller's link without needing an account.
The platform holds the payment in escrow until delivery is confirmed.

It's a mobile-first installable web app (PWA), built for 360px screens and 3G connections.

- **Plan, data model, money flow and milestones:** [`docs/PLAN.md`](docs/PLAN.md)
- **Decisions and defaults (and why):** [`DECISIONS.md`](DECISIONS.md)

## Status

| Milestone | State |
|---|---|
| 1. Foundation: schema, seed, phone-OTP auth, roles, PWA shell | ✅ done |
| 2. Supplier side: products, photos, variants, stock, delivery fees | ✅ done |
| 3. Reseller side: catalogue, margin calculator, my store, storefront, WhatsApp share and share picture | ✅ done |
| 4. Checkout & payments: checkout with phone OTP, bank transfer to a one-time account, pay on delivery, tracking, reconciliation, boosts | ✅ done |
| 5. Fulfilment & payouts: supplier order workflow, runners, delivery codes, buyer confirmation, auto-complete, pay-on-delivery settlement, payouts with name enquiry, boost from balance | ✅ done |
| 6. Trust & admin: disputes and refunds, ratings, badges, reports and moderation, supplier KYC, shop pause, admin dashboard | ✅ done |
| 7. Polish: Pidgin for buyers, offline catalogue, Lighthouse, accessibility, security review, deployment notes | ✅ done |

What works today:

- **Everyone:** sign-up and sign-in with a phone OTP (mock SMS); onboarding with NDPA consent; English/Pidgin
  switch; account deletion; privacy notice and prohibited-items pages; install as an app; offline page.
- **Suppliers:** add products from a phone with up to 6 photos (shrunk to WebP on the phone, re-checked and
  re-encoded on the server, location data stripped); options with their own stock and price; a
  pay-on-delivery switch per product; drafts, publish, pause, delete; listings that look prohibited go
  to review instead of going live. Suppliers set their own delivery fees per campus (pickup point, hostel
  delivery, other campuses).
- **Resellers:** a catalogue of live, in-stock products from suppliers who deliver to their campus, with search,
  category, campus, pay-on-delivery and price filters; boosted products lead each page, marked "Promoted". A
  margin calculator per product: any profit in naira or percent, quick picks, and what they keep after
  CampusPlug's 10% fee, per option. "My store": add, reprice, reorder and remove products; store name,
  tagline, campus and pause in Settings. Each product gets a share link `/s/<store>/p/<code>` with a
  WhatsApp message (title, price, campus, link) and a share picture (1080px JPEG under 100 KB) to post on
  WhatsApp Status.
- **Buyers:** the reseller's storefront `/s/<store>` and product pages with photos, options, "Only 3 left"
  hints and delivery options for the store's campus, at the reseller's selling price only. "Order now" opens
  checkout: option and quantity, campus and the supplier's delivery methods (pickup point, hostel or department,
  another campus), name and phone (confirmed with an SMS code), then **bank transfer** to a one-time account valid
  for 30 minutes, or **pay on delivery** where the supplier allows it (orders up to ₦10,000, or more after 3
  completed orders). The buyer gets a private tracking link `/o/<token>` by SMS, showing the account to pay into,
  a countdown, "I've sent the money", and then the order's progress. Under-, over- and late payments are handled
  and any money owed back is refunded (see Trust below). Once the seller accepts, the buyer gets a **6-digit
  delivery code** by SMS (also on the tracking page) to read out at handover, and can tap "I got my order" to confirm.
- **Fulfilment (M5):** suppliers get an Orders tab (To do · On the way · Done) and act on each order: accept or
  decline, pack, send out (with a courier note for other campuses), give it to a campus runner, and hand it over by
  entering the buyer's code, which completes it and pays everyone at once. Without the code they mark it delivered,
  and the buyer confirms or it completes by itself after 48 hours. Orders not accepted in 24 hours are refunded
  (paid) or cancelled (pay on delivery); declined orders give the stock back. Runners see their deliveries at
  `/runner` and can only enter the code. Resellers see their sales and profit at `/reseller/orders`. Pay-on-delivery
  orders take the reseller's profit from the supplier's balance on completion. Everyone is texted at each step.
- **Payouts (M5):** `/payouts` shows supplier and reseller balances, the bank account (name enquiry, then an SMS
  code to change it) and past withdrawals. Supplier earnings go only to an account in the name the supplier verified
  with, or one an admin approved, such as a business account (D72). Withdraw any amount from ₦1,000 up to what's available; it's paid by the
  payment provider's transfer API and followed to the bank (webhook or polling). Supplier earnings need verified
  identity first (Trust below; demo suppliers are verified).
- **Boosts:** bought by bank transfer, or from the supplier's earnings; a boost starts once paid, or when the
  current one ends.
- **Trust (M6):** within 48 hours of delivery (when the code wasn't used) the buyer can **report a problem** from the
  tracking page: the money is held and the order stops auto-completing. The supplier replies on the order; the buyer
  can withdraw the report; an admin decides: pay the seller, **refund part** (taken from the supplier's share first)
  or **refund all**. Any refund owed, from a dispute, a declined or expired order, or an over/under/late payment, shows
  on the tracking page: the buyer gives a bank account (name enquiry, then an SMS code to the phone that ordered) and
  it's sent by the payment provider, followed like a payout. Buyers **rate** completed orders (1 to 5 stars, for the
  store and the supplier, and the runner if there was one); stores and suppliers show their average and **badges**
  ("Verified supplier", "Verified student", "Top rated"). Anyone can **report** a product or store; listings removed
  by moderation tell the supplier why. Suppliers **verify their identity** with BVN or NIN at `/supplier/verify`
  (name checked against the record; unclear cases go to an admin) and can **pause their shop** until a date.
- **Admin (M6):** `/admin` shows GMV, order counts, platform balances (escrow, revenue, refunds owed), queues and the
  audit log, with tabs for disputes, refunds (send, record as paid, check), moderation (reports, take-downs, listings
  in review), verification (KYC, suppliers' payout accounts to approve, runner applications), payouts, users (search, suspend, mark verified student),
  campuses (campuses, hostels, pickup points) and settings (fees, limits, timers, pay on delivery, boost plans).
  Every admin action is written to the audit log. Students apply to be runners from their dashboard.

- **Polish (M7):** buyers can use the whole journey in **Pidgin** (home, store, product, checkout, payment, tracking,
  problems, refunds, ratings); dashboards, legal pages and SMS stay in English (D69). Resellers can open catalogue pages
  they've visited **offline**, with a note saying when they were saved (D67). Every main page scores 90+ on Lighthouse
  mobile, every page passes an axe WCAG 2.1 AA check, and a security review's findings are fixed (D70, D71).

Fees: CampusPlug takes 10% of the reseller's profit on each sale; suppliers pay only for optional boosts. The
supplier arranges delivery and receives the delivery fee. See [`docs/PLAN.md`](docs/PLAN.md) §3.

## Stack

Next.js 16 (App Router, Turbopack, Cache Components) · TypeScript · Tailwind CSS 4 · PostgreSQL 16 ·
Prisma 7 (with the `pg` driver adapter) · Zod · Vitest · Playwright. Node 22.12 or newer.

## Run it locally

You need Node 22.12+ and either Docker or a local PostgreSQL 16.

```bash
# 1. Environment
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
#    paste the output into AUTH_SECRET in .env

# 2. Database (creates `campusplug` and `campusplug_test`)
docker compose up -d
#    Without Docker: create a `campusplug` role (password `campusplug`) that owns two databases,
#    `campusplug` and `campusplug_test`, or point DATABASE_URL / TEST_DATABASE_URL at your own.

# 3. Install, migrate, seed
npm install            # also runs `prisma generate`
npm run db:migrate     # applies prisma/migrations
npm run db:seed        # 15 campuses, hostels, pickup points, categories + demo users and products

# 4. Start
npm run dev            # http://localhost:3000
npm run worker         # optional, second terminal: payment expiry, reconciliation, boost expiry
```

### Paying on the mock provider

With `PAYMENT_PROVIDER="mock"` (the default) no real bank is involved. The payment panel on the tracking page
(and the boost page) shows a test account number starting `99` and a **"Pretend to pay (test mode)"** button that
makes the transfer and sends the signed webhook through the real code path. Expiry, reconciliation, accept timeouts,
auto-complete, payout checks and boost expiry run in the worker: `npm run worker` in a second terminal (or
`POST /api/cron/run`, see below).

Withdrawals on the mock provider go to a test bank. Any 10-digit account number is accepted and paid at once, except:
numbers starting `000` aren't found by name enquiry, numbers ending `9999` fail (the money comes back), and numbers
ending `8888` stay "on its way". The SMS code to save an account is in the outbox like any other code. Buyers'
refunds use the same test bank.

With `KYC_PROVIDER="mock"` (the default), BVNs and NINs are checked against a pretend register: numbers ending `0000`
have no record, `1111` belongs to "CHUKWUEMEKA OBI" (a name mismatch, so it goes to an admin), `2222` can't be checked
automatically (goes to an admin), and any other 11 digits come back with the account's own name.

### Trying the whole flow

1. Open [`/s/ada-snacks/p/CHPS2X`](http://localhost:3000/s/ada-snacks/p/CHPS2X), order, and "Pretend to pay".
2. Sign in as Titi (0800 000 0002) → **Orders** → the order → **Accept order**. The buyer's delivery code is on the
   tracking page and in the outbox. Optionally pick Segun as the runner, then **Out for delivery**.
3. Enter the code (as Titi, or as Segun, 0800 000 0006, on `/runner`). The order completes.
4. Titi and Ada (0800 000 0005) open **Payouts**, add a bank account and withdraw. Titi's account (the mock bank names
   every account "CAMPUSPLUG TEST ACCOUNT") isn't in her verified name, so she asks for it to be approved, and the
   admin (0800 000 0001) approves it under **Admin → Verification** first.

For a dispute: in step 3 use **Delivered, but no code?** instead, then on the tracking page **Report a problem**. Sign
in as the admin (0800 000 0001) → **Disputes** → refund part of it; back on the tracking page, **Get my … back**.

### Signing in on mock SMS

With `SMS_PROVIDER="mock"` no real SMS is sent. The OTP is printed in the `npm run dev` terminal, and the
latest codes are listed at <http://localhost:3000/api/dev/outbox>. That page only exists while the mock
provider is in use outside production.

Demo accounts (any of these numbers works on the sign-in screen):

| Phone | Who | Roles |
|---|---|---|
| 0800 000 0001 | Campus Admin | admin |
| 0800 000 0002 | Titi Adebayo, *Mama Titi Provisions* | supplier |
| 0800 000 0003 | Kemi Okafor, *Thrift by Kemi* | supplier |
| 0800 000 0004 | Tunde Bello, *Gadget Plug* | supplier |
| 0800 000 0005 | Ada Nwosu, store [`/s/ada-snacks`](http://localhost:3000/s/ada-snacks) | reseller |
| 0800 000 0006 | Segun Ajayi | campus runner |

Any other Nigerian number creates a new account and goes through onboarding. To make someone an admin:
`npm run admin:grant -- 08031234567`.

## Tests

```bash
npm run test:unit      # pure logic, plus a check that every API route is guarded and every Pidgin string matches its English placeholders: money, fee split and kobo rounding, order quotes, the order state machine (disputes included) and delivery codes, refund split, badges, name matching, mock KYC, payment and payout providers (signatures, parsing, OPay sorted-JSON signing), margin calculator, catalogue ranking, share picture, pay on delivery, product input, images, moderation
npm run test:int       # against a real Postgres: OTP, sessions, products, photos, delivery rates, catalogue filters and boosts, reseller stores, buyer pages, checkout, payments (exact, under, over, late, replayed and forged webhooks, reconciliation, expiry), every fulfilment step with its ledger postings (paid and pay on delivery), timeouts, auto-complete, wrong-code lockout, runners and who may do what, payouts (limits, KYC, in flight, pending, failed, reversed, reconciled, concurrent), bank accounts with SMS code, boost from balance, the refund ledger (disputes released, part- and fully refunded, paid and pay on delivery; refunds sent, failed, pending, reversed, reconciled, recorded by hand), ratings, KYC, reports and take-downs, shop pause, admin actions, admin authorization on every admin API, ledger balance, DB guards
npm test               # both

npm run build && npm run test:e2e    # Playwright at 360px against a production build on mock providers: axe-core accessibility checks on every page (signed out, each role, Pidgin), the offline catalogue, and the definitions of done: order → pay → accept → runner hands over with the code → supplier and reseller withdraw; and delivered → buyer reports a problem → supplier replies → admin refunds part → buyer gets the refund with an SMS code → rates the order
```

- Integration tests **drop and recreate** the database in `TEST_DATABASE_URL` on every run, applying every
  migration's SQL in order (so the real triggers and CHECK constraints are tested). Its name must contain `test`.
- E2E tests need the dev database migrated and seeded. Run `npx playwright install chromium` once, or set
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to an installed Chrome. They sign up many accounts from one machine,
  so the test server runs with the per-IP OTP limit off (`TRUSTED_PROXY_HOPS=0`). The fulfilment and trust tests
  sign in as the demo accounts, which have the normal per-phone limits (60 s between codes, which the tests wait
  out, and 5 an hour): run the suite at most twice an hour on the same database. Each run uses demo stock;
  `npm run db:seed` tops it back up.
- Signing in repeatedly from one machine in normal use is limited to 20 codes an hour (per-IP OTP limit).
- `npm run typecheck` and `npm run lint` must be clean. CI (`.github/workflows/ci.yml`) runs everything,
  E2E included, on every push and pull request.

## Project layout

```
prisma/
  schema.prisma          data model for all milestones (37 tables)
  migrations/            init + db_guards (money CHECKs, append-only ledger, zero-sum trigger) + later milestones
  seed.ts, seed-data.ts  idempotent seed
src/
  app/                   routes: pages, loading skeletons, API route handlers, manifest
  components/            UI components (client components only where needed)
  lib/                   shared, framework-free helpers: money, pricing, margin input, order state machine, share messages, phone, i18n, env
  server/                server-only domain code
    auth/                OTP, sessions, RBAC guards, account lifecycle
    catalogue/           products, variants, photos, delivery rates; reseller catalogue search and boost ranking
    storefront/          reseller store management, buyer-facing store and product pages, share picture
    images/              upload size limit, type sniffing, resizing to WebP
    money/, ledger/      fee split, pay-on-delivery rules, keyed double-entry postings, balances
    orders/              checkout, fulfilment transitions and settlement, delivery codes, runners, order lists, tracking, SMS notifications
    payments/            applying verified payments (wrong amounts, late), webhooks (payments and transfers), reconciliation
    payouts/             bank accounts, withdrawals, transfer results and reconciliation
    boosts/              boost purchases (by transfer or from earnings) and expiry
    jobs/                scheduled jobs (run by `npm run worker` or POST /api/cron/run)
    providers/sms/       SMS interface + mock, Termii (SMS and WhatsApp), Africa's Talking
    providers/payments/  payment interface + mock bank, OPay, Paystack
    providers/storage/   local disk (served from /media) and S3-compatible storage
  generated/prisma/      Prisma client (generated, git-ignored)
public/sw.js             hand-written service worker (public pages, offline page, reseller catalogue pages)
tests/                   unit/, integration/, e2e/, support/
scripts/                 admin:grant, assets:generate, test DB bootstrap, worker, lighthouse
docs/                    PLAN, DEPLOY (deployment and go-live), lighthouse/ (reports)
```

## Configuration

Everything is in [`.env.example`](.env.example), with comments. The important ones:

| Variable | Purpose |
|---|---|
| `DATABASE_URL`, `TEST_DATABASE_URL` | Postgres connections (the test DB is wiped on every run) |
| `AUTH_SECRET` | 32+ random characters. Keys the HMACs for OTP codes, IP hashes and delivery codes (changing it voids delivery codes already sent) |
| `SMS_PROVIDER` | `mock` · `termii` · `africastalking` |
| `WHATSAPP_OTP_ENABLED` | Shows "Send via WhatsApp" at sign-in (Termii's WhatsApp OTP channel) |
| `TRUSTED_PROXY_HOPS` | Proxies in front of the app, for the per-IP OTP limit (1 on Vercel/Render/Fly/Nginx) |
| `STORAGE_PROVIDER`, `UPLOAD_DIR`, `S3_*` | Where product photos are kept: local disk or an S3-compatible bucket (R2, Spaces, S3) |
| `PAYMENT_PROVIDER` | `mock` · `opay` · `paystack`; plus `OPAY_MERCHANT_ID`, `OPAY_SECRET_KEY`, `OPAY_BASE_URL` or `PAYSTACK_SECRET_KEY`. Set the provider's webhook to `<APP_URL>/api/webhooks/payments/opay` or `/paystack` (Paystack's transfer events use the same URL) |
| `OPAY_PUBLIC_KEY`, `OPAY_PAYOUT_BASE_URL` | OPay payouts: bank list and name enquiry use the public key; transfers go to OPay's v3 merchant API (sandbox by default) |
| `CRON_SECRET` | 32+ characters. Turns on `POST /api/cron/run` (Bearer token) for hosts that can't run `npm run worker` |
| `ALLOW_MOCK_PROVIDERS`, `ALLOW_MOCK_OUTBOX` | Let a production build run on mocks (demo/CI only, never on the real site) |
| `KYC_PROVIDER` | `mock` · `manual`. Supplier identity checks (BVN/NIN). `manual` sends every check to an admin; a real provider (e.g. Dojah, Smile ID, Prembly) plugs in at `src/server/providers/kyc` |
| `SEED_DEMO_DATA` | Seed demo users and products in production (they're always seeded in development) |

Each provider has a mock, so the app always runs with no real keys.

**Before taking real money:** the OPay and Paystack clients are written from their public docs and tested
against recorded responses, not yet against their sandboxes. Run a sandbox payment and a sandbox payout end to end
with each, and confirm with OPay the points listed in DECISIONS D47 and D56. OPay payouts in particular follow
OPay's 2021 SDKs, and its name enquiry endpoint isn't in them. With Paystack, turn off the OTP for API transfers.

## Security checklist

Reviewed in Milestone 7 (DECISIONS D68). Each line is enforced in code, and most by a test.

**Web and transport**

- [x] HTTPS only in production: `APP_URL` must be `https://` (startup check), HSTS for 2 years with subdomains,
  `upgrade-insecure-requests`.
- [x] Content-Security-Policy on every response: scripts, styles, fonts and connections from the app only; images from
  the app and the photo bucket; no plugins; no framing (`frame-ancestors 'none'`, `X-Frame-Options: DENY`); forms and
  `<base>` limited to the app. Also `nosniff`, `Referrer-Policy`, `Permissions-Policy` and `Cross-Origin-Opener-Policy`.
- [x] No user content rendered as HTML (no `dangerouslySetInnerHTML`, no `eval`, no raw SQL built from strings).
- [x] Every API route is guarded or deliberately public: a test reads all of them and fails on a new route without
  an auth guard (`tests/unit/api-guards.test.ts`); the public ones are listed there with their reason.
- [x] Request bodies are read with size limits, never unbounded (same test); uploads are type-sniffed, pixel-limited,
  re-encoded to WebP and stripped of location data.
- [x] Sign-in redirects only to the app's own paths (`next` is parsed like a browser would; control characters refused).
- [x] SMS never carry account numbers, phone numbers or links that people typed (store names, titles, notes), and
  store and business names can't contain them (D71).

**Accounts and sessions**

- [x] OTP codes and IPs are stored only as HMACs; session cookies are random 256-bit tokens stored as SHA-256.
  Cookies are `httpOnly`, `SameSite=Lax`, and `Secure` in production.
- [x] OTP limits: 10-minute expiry, 5 wrong attempts per code, 60 s resend cooldown, 5 codes per phone per hour for each purpose,
  20 per IP per hour. Responses don't reveal whether a number has an account.
- [x] Every mutating API checks the request's `Origin` (CSRF) and validates its body with Zod. Every page and
  API in a role area checks the role on the server.
- [x] Suspended and deleted accounts lose their sessions at once; every page and API re-reads the user on each request.

**Money and orders**

- [x] The database rejects unbalanced or edited ledger entries and inconsistent order arithmetic (see `db_guards`).
- [x] Payments: a webhook's signature is checked and the event stored once, but money only moves after asking the
  provider for the payment's status; amounts are never taken from the webhook. Payment rows are locked while
  applied and every ledger posting is keyed, so webhooks, "I've sent the money" and the worker can race safely.
- [x] Order changes lock the order row and re-check the state machine on the server; a supplier, runner or buyer can only
  act on their own orders (anything else is a 404). Delivery codes are stored only as HMACs, and 5 wrong codes lock
  them. Runners see only the deliveries given to them; resellers never see buyers' phone numbers.
- [x] Payouts: changing the bank account needs name enquiry and an SMS code to the account owner's phone. A withdrawal
  takes the money from the balance under a per-user lock before it's sent, with one open withdrawal per balance and
  a fixed reference per payout, so retries and double taps can't pay twice.
- [x] Refunds go only to an account confirmed with an SMS code to the phone that placed the order, since a tracking link
  may have been forwarded. Disputes, refunds and settlements lock the order or refund row; each refund attempt has its
  own reference and every posting is keyed, so webhooks, the worker and admins can't pay a refund twice.
- [x] Pay on delivery can't be turned into cash: its limits are checked under the supplier's funds lock inside the
  order transaction, only verified suppliers may owe resellers (up to the admin's limit), a phone can have 3 such
  orders open, and the buyer can't confirm one before it's marked delivered (D71).
- [x] Supplier earnings go only to an account in the name the supplier verified with, or one an admin approved
  (a business account); a new name from the bank needs approving again (D72).
- [x] KYC: only an HMAC of the BVN/NIN and its last 4 digits are stored, never the number; one number can verify one
  account (a unique index); 3 checks a day.

**Admin, buyers and privacy**

- [x] Admin: every admin API goes through one wrapper (same-origin check, then an active admin), tested against every
  admin route as signed-out, each other role, a suspended admin and cross-site. Every admin action is audit-logged.
- [x] Reports from visitors are limited per IP (HMAC) to 10 an hour; taken-down stores 404 everywhere, checkout included.
- [x] Tracking links are random 32-character tokens: `noindex`, `no-referrer`, `no-store`, not cached offline, and
  they never show the supplier. Checkout needs an SMS code (or being signed in with that number); a number can
  have at most 3 unpaid orders at once.
- [x] Buyer pages and share pictures show only the selling price: never the supplier's price, the reseller's
  margin or the platform fee, and never the supplier. Store actions take the store from the session, so one
  reseller can't touch another's products (404).
- [x] NDPA: consent is recorded with the notice version; account deletion removes personal data and keeps
  anonymised financial records (DECISIONS D10). The service worker caches only public pages (home,
  storefronts, product pages, legal), never dashboards or account pages, and clears its page cache on sign-out.

**Operations and dependencies**

- [x] Secrets only in the environment (`.env` is git-ignored); production refuses to start with a short `AUTH_SECRET`,
  mock SMS, payments or KYC (unless `ALLOW_MOCK_PROVIDERS=true` for a demo), or the dev outbox and payment simulator.
- [x] `POST /api/cron/run` needs `CRON_SECRET` (compared in constant time); the dev-only routes 404 in production.
- [x] Logs never contain OTPs, delivery codes, BVN/NIN or bank account numbers.
- [x] `npm audit` clean (one transitive override, D68); dependencies pinned in `package-lock.json`; CI runs every test.
- [x] The offline cache keeps only public pages and the reseller's catalogue pages, and is deleted on sign-out (D67).

**Before launch (not code)**

- [ ] `support@campusplug.ng` and `privacy@campusplug.ng` in `src/lib/legal.ts` are placeholders: replace them, and
  have a lawyer review the privacy notice.
- [ ] Run a sandbox payment, payout and refund end to end with the chosen payment provider (see Configuration).
- [ ] Pick a KYC provider, or run `KYC_PROVIDER=manual` with an admin checking each supplier.
- [ ] The go-live list in [`docs/DEPLOY.md`](docs/DEPLOY.md#before-taking-real-money).

## Deploying

Step by step in [`docs/DEPLOY.md`](docs/DEPLOY.md): what runs (web, worker, Postgres, photo storage, SMS and payment
providers), the first deployment, every production variable, the go-live checklist, releases and running it day to
day. In short: any Node 22 host plus managed Postgres; `npm run db:deploy` on release, `npm run db:seed` once; real
SMS, payment and KYC settings (production refuses mocks); `npm run worker` as a second process or the host's
scheduler calling `POST /api/cron/run` every minute.

## Performance and accessibility

`npm run lighthouse -- http://localhost:3000` runs Lighthouse (mobile) on the main pages of a running production build,
signed in where needed, and writes the reports to [`docs/lighthouse/`](docs/lighthouse/README.md). Every page
scores 90 or more in each category, apart from two documented SEO exceptions (DECISIONS D70). The e2e suite checks
every page with axe-core (WCAG 2.1 AA).
