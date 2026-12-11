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
| 4. Checkout & payments | next |
| 5. Fulfilment & payouts · 6. Trust & admin · 7. Polish | planned |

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
  hints and delivery options for the store's campus, at the reseller's selling price only. Ordering opens in
  Milestone 4; for now the product page says so.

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
```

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
npm run test:unit      # pure logic: money, fee split, margin calculator, catalogue ranking, share picture, pay on delivery, product input, images, moderation
npm run test:int       # against a real Postgres: OTP, sessions, products, photos, delivery rates, catalogue filters and boosts, reseller stores, buyer pages, DB guards
npm test               # both

npm run build && npm run test:e2e    # Playwright at 360px against a production build on mock providers
```

- Integration tests **drop and recreate** the database in `TEST_DATABASE_URL` on every run, applying every
  migration's SQL in order (so the real triggers and CHECK constraints are tested). Its name must contain `test`.
- E2E tests need the dev database migrated and seeded. Run `npx playwright install chromium` once, or set
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to an installed Chrome. They sign up many accounts from one machine,
  so the test server runs with the per-IP OTP limit off (`TRUSTED_PROXY_HOPS=0`).
- Signing in repeatedly from one machine in normal use is limited to 20 codes an hour (per-IP OTP limit).
- `npm run typecheck` and `npm run lint` must be clean. CI (`.github/workflows/ci.yml`) runs everything,
  E2E included, on every push and pull request.

## Project layout

```
prisma/
  schema.prisma          data model for all milestones (34 tables)
  migrations/            init + db_guards (money CHECKs, append-only ledger, zero-sum trigger)
  seed.ts, seed-data.ts  idempotent seed
src/
  app/                   routes: pages, loading skeletons, API route handlers, manifest
  components/            UI components (client components only where needed)
  lib/                   shared, framework-free helpers: money, pricing, margin input, share messages, phone, i18n, env
  server/                server-only domain code
    auth/                OTP, sessions, RBAC guards, account lifecycle
    catalogue/           products, variants, photos, delivery rates; reseller catalogue search and boost ranking
    storefront/          reseller store management, buyer-facing store and product pages, share picture
    images/              upload size limit, type sniffing, resizing to WebP
    money/, ledger/      fee split, pay-on-delivery rules, balances (grows in M3–M5)
    providers/sms/       SMS interface + mock, Termii (SMS and WhatsApp), Africa's Talking
    providers/storage/   local disk (served from /media) and S3-compatible storage
  generated/prisma/      Prisma client (generated, git-ignored)
public/sw.js             hand-written service worker
tests/                   unit/, integration/, e2e/, support/
scripts/                 admin:grant, assets:generate, test DB bootstrap
```

## Configuration

Everything is in [`.env.example`](.env.example), with comments. The important ones:

| Variable | Purpose |
|---|---|
| `DATABASE_URL`, `TEST_DATABASE_URL` | Postgres connections (the test DB is wiped on every run) |
| `AUTH_SECRET` | 32+ random characters. Keys the HMACs for OTP codes, IP hashes and (later) delivery codes |
| `SMS_PROVIDER` | `mock` · `termii` · `africastalking` |
| `WHATSAPP_OTP_ENABLED` | Shows "Send via WhatsApp" at sign-in (Termii's WhatsApp OTP channel) |
| `TRUSTED_PROXY_HOPS` | Proxies in front of the app, for the per-IP OTP limit (1 on Vercel/Render/Fly/Nginx) |
| `STORAGE_PROVIDER`, `UPLOAD_DIR`, `S3_*` | Where product photos are kept: local disk or an S3-compatible bucket (R2, Spaces, S3) |
| `ALLOW_MOCK_PROVIDERS`, `ALLOW_MOCK_OUTBOX` | Let a production build run on mocks (demo/CI only, never on the real site) |
| `SEED_DEMO_DATA` | Seed demo users and products in production (they're always seeded in development) |

Payment (OPay, Paystack) and KYC variables arrive with milestones 4 and 6.
Each provider has a mock, so the app always runs with no real keys.

## Security and privacy notes (so far)

- OTP codes and IPs are stored only as HMACs; session cookies are random 256-bit tokens stored as SHA-256.
  Cookies are `httpOnly`, `SameSite=Lax`, and `Secure` in production.
- OTP limits: 10-minute expiry, 5 wrong attempts per code, 60 s resend cooldown, 5 codes per phone per hour,
  20 per IP per hour. Responses don't reveal whether a number has an account.
- Every mutating API checks the request's `Origin` (CSRF) and validates its body with Zod. Every page and
  API in a role area checks the role on the server.
- The database rejects unbalanced or edited ledger entries and inconsistent order arithmetic (see `db_guards`).
- NDPA: consent is recorded with the notice version; account deletion removes personal data and keeps
  anonymised financial records (DECISIONS D10). The service worker caches only public pages (home,
  storefronts, product pages, legal), never dashboards or account pages, and clears its page cache on sign-out.
- Buyer pages and share pictures show only the selling price: never the supplier's price, the reseller's
  margin or the platform fee, and never the supplier. Store actions take the store from the session, so one
  reseller can't touch another's products (404).
- `support@campusplug.ng` and `privacy@campusplug.ng` in `src/lib/legal.ts` are placeholders. Replace them,
  and have a lawyer review the privacy notice before launch.

## Deploying (preview)

Full deployment notes come in Milestone 7. In short: any Node 22 host (Vercel, Render, Fly, a VPS) plus
managed Postgres. On a serverless host use `STORAGE_PROVIDER=s3`, since local files don't persist there.
Run `npm run db:deploy` on release, then `npm run db:seed` once (reference data only, unless
`SEED_DEMO_DATA=true`). Set a real `SMS_PROVIDER` with its keys; production refuses to start on mock SMS
unless `ALLOW_MOCK_PROVIDERS=true`.
