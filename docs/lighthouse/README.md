# Lighthouse report (mobile)

Run on 2026-12-11 with Lighthouse 13.8.0: mobile form factor, simulated slow 4G and 4× CPU slowdown, against a production
build on mock providers with the demo data. Each page ran 3 times; the median run (by performance) is kept. Regenerate
with `npm run lighthouse` (see `scripts/lighthouse.ts`).

| Page | Performance | Accessibility | Best practices | SEO | FCP | LCP | TBT | CLS | Notes |
|---|---|---|---|---|---|---|---|---|---|
| [Home](home.html) `/` | 100 | 100 | 100 | 100 | 0.8 s | 0.8 s | 70 ms | 0 |
| [Storefront](store.html) `/s/ada-snacks` | 100 | 100 | 100 | 91 | 0.8 s | 1.4 s | 70 ms | 0 |
| [Product page](product.html) `/s/ada-snacks/p/CHPS2X` | 100 | 100 | 100 | 91 | 0.8 s | 1.6 s | 50 ms | 0 |
| [Checkout](checkout.html) `/s/ada-snacks/p/CHPS2X/checkout` | 97 | 100 | 100 | 63 | 0.8 s | 2.4 s | 120 ms | 0 | noindex on purpose, so SEO's "page is blocked from indexing" fails
| [Order tracking](tracking.html) `/o/&lt;token&gt;` | 98 | 100 | 100 | 63 | 0.8 s | 2.3 s | 60 ms | 0 | noindex on purpose (secret link)
| [Sign in](login.html) `/login` | 100 | 100 | 100 | 100 | 0.8 s | 0.8 s | 80 ms | 0 |
| [Reseller catalogue (signed in)](catalogue.html) `/reseller/catalogue` | 99 | 100 | 100 | 100 | 0.9 s | 2.0 s | 60 ms | 0 |
| [Supplier dashboard (signed in)](supplier.html) `/supplier` | 97 | 100 | 100 | 100 | 0.8 s | 2.5 s | 70 ms | 0 |

The target is 90+ in every category (PLAN §6). Exceptions, on purpose:
- **SEO on checkout and tracking pages:** they are `noindex` (a checkout has nothing to index; a tracking link is secret, D44),
  which Lighthouse counts as a failed SEO check.
- **Meta description on store and product pages:** Next.js streams page metadata after the first paint for ordinary browsers
  (faster on 3G). Link-preview bots and crawlers that don't run JavaScript (WhatsApp, Facebook, X, Telegram, LinkedIn, Slack,
  Bing and others) get it in `<head>`, and Googlebot runs JavaScript. Current Lighthouse no longer sends the
  `Chrome-Lighthouse` token Next.js looks for, so it audits the streamed page and misses the description.
