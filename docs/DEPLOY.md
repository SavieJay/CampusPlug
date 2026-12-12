# Deploying CampusPlug

What to run, how to configure it, and what to check before taking real money. The security checklist this relies on
is in the [README](../README.md#security-checklist).

## What runs

| Piece | What it is | Notes |
|---|---|---|
| Web app | `npm run start` (Next.js 16, Node 22) | Stateless. Run one or more behind HTTPS. |
| Worker | `npm run worker` | Every minute: checks open payments, payouts and refunds with the provider, expires unpaid orders (stock goes back), refunds orders not accepted in 24 h, completes delivered orders after 48 h, ends boosts and shop pauses. One is enough (all jobs lock what they change, so a second one is safe but useless). |
| …or a scheduler | `POST /api/cron/run` every minute with `Authorization: Bearer <CRON_SECRET>` | For hosts that can't run a long-lived process. Same jobs. |
| PostgreSQL 16 | Managed (Neon, Supabase, Render, DigitalOcean, RDS…) | Daily backups with point-in-time recovery: it holds the ledger. |
| Photo storage | Local disk, or an S3-compatible bucket (Cloudflare R2, Spaces, S3) | Use a bucket unless the app runs on one server with a persistent disk. Put a CDN or custom domain in front. |
| SMS | Termii or Africa's Talking | Sign-in codes, checkout codes, delivery codes, order updates. |
| Payments | OPay (primary) or Paystack | One-time bank accounts per order, transfers out for payouts and refunds. |
| Identity checks | `KYC_PROVIDER=manual` until a provider is contracted | Every supplier check then waits for an admin (D65). |

Any Node 22 host works: a VPS with a process manager (systemd, pm2), Render or Fly (web service + worker), or a serverless host
(Vercel, Netlify) with a scheduler calling `/api/cron/run` and `STORAGE_PROVIDER=s3`.

## First deployment

1. **Database.** Create a PostgreSQL 16 database and a user that owns it. Use the provider's pooled connection string if the
   web app runs on serverless functions.
2. **Environment.** Set the variables below on the host, for the build as well as at runtime: the security headers (CSP,
   HSTS) are fixed when the app is built, from `APP_URL` and `S3_PUBLIC_BASE_URL`. The app refuses to start if a required
   variable is missing or a production setting is unsafe (mock providers, `http://` APP_URL, short secrets).
3. **Build and migrate.**
   ```bash
   npm ci
   npm run db:deploy        # applies prisma/migrations; never resets data
   npm run db:seed          # campuses, hostels, pickup points, categories, platform settings, boost plans
   npm run build
   ```
   The seed only adds what's missing, so it is safe to run on every release. It adds demo users and products only in
   development or with `SEED_DEMO_DATA=true` (never on the real site).
4. **Start** `npm run start` (set `PORT` or pass `-p`) and the worker (`npm run worker`), or point the scheduler at
   `/api/cron/run`.
5. **First admin.** Sign in once with your phone number, then on the server:
   ```bash
   npm run admin:grant -- 08031234567
   ```
   Admins can't be created or removed from the app (D66).
6. **Webhooks.** In the payment provider's dashboard, set the webhook URL to `https://<your domain>/api/webhooks/payments/opay`
   (or `/paystack`). Paystack sends transfer events (payouts, refunds) to the same URL.
7. **Check** `GET /api/health` returns `{"ok":true,"db":"up"}`, and point an uptime monitor at it.

## Environment variables (production)

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` (set by `npm run build`/`start`) |
| `DATABASE_URL` | The production database |
| `APP_URL` | `https://` + your domain, no trailing slash. Used in every SMS link. Must be https. |
| `AUTH_SECRET` | 32+ random characters (`node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`). Keep it secret and stable: it keys sign-in codes, IP hashes, delivery codes and identity-number hashes. Changing it voids delivery codes already sent, and identity numbers verified before can be verified again on another account. |
| `TRUSTED_PROXY_HOPS` | Proxies in front of the app that add to `X-Forwarded-For`: 1 for Vercel, Render, Fly or one Nginx/Caddy. Wrong values weaken the per-IP limits. |
| `SMS_PROVIDER` + keys | `termii` (`TERMII_API_KEY`, `TERMII_SENDER_ID`, `TERMII_BASE_URL` from your dashboard) or `africastalking` (`AT_USERNAME`, `AT_API_KEY`, `AT_SENDER_ID`) |
| `WHATSAPP_OTP_ENABLED` | `true` only if Termii's WhatsApp OTP channel is enabled on the account |
| `PAYMENT_PROVIDER` + keys | `opay` (`OPAY_MERCHANT_ID`, `OPAY_SECRET_KEY`, `OPAY_PUBLIC_KEY`, and the **live** `OPAY_BASE_URL=https://liveapi.opaycheckout.com` and `OPAY_PAYOUT_BASE_URL=https://cashierapi.opayweb.com`; both default to the sandboxes) or `paystack` (`PAYSTACK_SECRET_KEY`) |
| `STORAGE_PROVIDER` | `s3` with `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_BASE_URL`; or `local` with a persistent `UPLOAD_DIR` |
| `KYC_PROVIDER` | `manual` (until a real provider is added, D65) |
| `CRON_SECRET` | 32+ characters, only if a scheduler calls `/api/cron/run` |
| `ALLOW_MOCK_PROVIDERS`, `ALLOW_MOCK_OUTBOX`, `SEED_DEMO_DATA` | Unset or `false`. They exist for CI and demo deployments only. |

## Before taking real money

- [ ] Run a **sandbox payment and a sandbox payout** end to end with the chosen provider; then one small live payment, payout
      and refund with a real bank account. The OPay and Paystack clients follow the providers' public docs and recorded
      responses, not yet their sandboxes. Confirm with OPay the points in DECISIONS D47 and D56 (signature scheme, name
      enquiry endpoint, payout callbacks), and that the status query's `amount.total` is the amount **received**, not
      the amount requested (an underpayment must not read as exact; D71).
- [ ] Paystack: turn **off the OTP for transfers** in the Paystack dashboard, or payouts and refunds wait for a code nobody enters.
- [ ] Register the **SMS sender ID** with the provider (and NCC), and test delivery to MTN, Airtel, Glo and 9mobile
      numbers, including numbers on DND. Sign-in codes must arrive within seconds.
- [ ] Agree the **processing-cost** question (PLAN §7, question 2) and get OPay's merchant rates in writing.
- [ ] Replace the placeholder emails in `src/lib/legal.ts` and have a lawyer review the privacy notice (NDPA) and the
      prohibited-items list.
- [ ] Pick a **KYC provider** (Dojah, Smile ID, Prembly, YouVerify) and add a client for it in `src/server/providers/kyc`;
      until then keep `KYC_PROVIDER=manual`.
- [ ] Check the response headers on the live domain: `Content-Security-Policy`, `Strict-Transport-Security`, no
      `X-Powered-By`. Product photos must load (the bucket's origin must be in `S3_PUBLIC_BASE_URL` at build time).
- [ ] Database backups on, and a **restore tested**.
- [ ] Grant admin to at least two people.

## Releasing a new version

1. `npm ci && npm run db:deploy && npm run db:seed && npm run build`, then restart the web app and the worker.
2. Migrations only add or widen (new tables, columns, enum values, indexes) so the old version keeps working while
   they're applied; apply them before switching traffic. Never edit a migration that has been applied; add a new one.
3. The service worker updates itself on the next visit (its cache names change with `VERSION` in `public/sw.js`; bump
   it when caching rules change).
4. Rollback: redeploy the previous build. Migrations aren't rolled back (they're additive); restore from backup only if
   data is wrong.

## Running it

- **Admin → Overview** shows what needs attention: open disputes, refunds owed, failed payouts, identity checks, reports.
  Failed payouts and refunds go back to the person's balance or to "owed" and can be retried.
- **Logs:** the app and worker log to stdout. They contain order codes and references, not sign-in codes, delivery
  codes, bank account numbers or identity numbers. Keep 30 days.
- **Money check:** in the database, the ledger always sums to zero (enforced by triggers); the `REFUNDS` platform account
  equals refunds owed, and `ESCROW` equals paid orders not yet completed or refunded. Admin → Overview shows both.
- **Secrets:** rotate provider keys in the provider's dashboard and the host's settings, then restart. Rotate
  `AUTH_SECRET` only if it leaked (see the table above for what it breaks).
- **Data requests (NDPA):** users delete their own account in the app (personal data removed, financial records kept
  anonymised, D10). For access requests, export from the database by phone number.
