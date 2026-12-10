# Etsy Seller Tools — Free Etsy Product Research, Tag Research & Bulk Upload

[![License: MIT](https://img.shields.io/badge/License-MIT-black.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/Muneeb912-cmd/etsy-seller-tools?color=257de0)](https://github.com/Muneeb912-cmd/etsy-seller-tools/releases)
[![CI](https://github.com/Muneeb912-cmd/etsy-seller-tools/actions/workflows/ci.yml/badge.svg)](https://github.com/Muneeb912-cmd/etsy-seller-tools/actions/workflows/ci.yml)
[![Website](https://img.shields.io/badge/website-GitHub%20Pages-3b93f0.svg)](https://muneeb912-cmd.github.io/etsy-seller-tools/)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22-16a34a.svg)](package.json)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-7c3aed.svg)](CONTRIBUTING.md)

**Free, open-source Etsy seller tools: Etsy product research, competitor price research, Etsy tag and SEO keyword research, and bulk upload to Etsy drafts and Shopify. Built for clothing sellers.**
Search a product ("winter coat", "swimsuit", "oversized hoodie") and see what competitors charge,
how they title and tag their listings, and which colors, sizes, materials and patterns show up.
Export it to CSV, then bulk upload your own listings as **Etsy drafts** and **Shopify products**.
It uses only the official eBay Browse API and Etsy Open API v3, with no scraping, and runs on your own computer.

> Unofficial and open source. Not affiliated with or endorsed by Etsy, eBay or Shopify.

**[Website](https://muneeb912-cmd.github.io/etsy-seller-tools/)** · **[Latest release](https://github.com/Muneeb912-cmd/etsy-seller-tools/releases/latest)** · **[Changelog](CHANGELOG.md)**

![Etsy Seller Tools research dashboard: median price, competitive price band, price distribution and title keywords for "oversized hoodie" (demo data)](docs/assets/dashboard.png)

## Features
- **Price research:** median price, the middle-half "safe" price band, the premium top 10% and a price distribution chart.
- **Etsy tag and SEO keyword research:** the seller tags, title keywords and two-word phrases competitors use most.
- **Product trends:** colors, sizes and fit (plus size, petite, oversized), materials, patterns and the most-favorited listings.
- **Seasonality:** a Google Trends link on every search.
- **CSV export and saved research.**
- **Bulk upload:** Etsy draft listings with photos and size/color variants, plus a Shopify product-import CSV or direct Shopify Admin API upload.
- **Demo mode:** labeled synthetic data, so you can try it before getting API keys.

## Run it

Requires Node.js 22 or newer.

```bash
git clone https://github.com/Muneeb912-cmd/etsy-seller-tools.git
cd etsy-seller-tools
npm install
cp .env.example .env.local     # add keys when you have them (optional)
npm run dev                    # http://localhost:3100
```

With no keys the app runs on **labeled demo data** (synthetic, not real market numbers)
so you can explore the layout. Keys go in `.env.local`; restart `npm run dev` after editing.

## Data sources

| Source | Status | What you get |
|---|---|---|
| eBay Browse API | needs free eBay Developers Program keys | fixed-price listings: title, price, category, seller |
| Etsy Open API v3 | needs an Etsy-approved developer app | the above plus seller tags, favorites, views |
| Amazon | not built (no free route) | planned via a paid data provider |
| Google Trends | link-out on every result | seasonality, checked by hand (no free official API) |

### Verification status (read this before trusting live numbers)
- The connectors use official APIs only. They do **not** scrape.
- Etsy's key header (`x-api-key: keystring:sharedsecret`) was confirmed in Etsy's docs.
- Everything else about both live endpoints (URLs, filter syntax, response fields) was written
  from knowledge of the APIs because the docs pages could not be read automatically. **No real
  eBay or Etsy call has been made yet.** The first search with real keys is the check; any
  mismatch shows up verbatim in the source status panel.
- Both marketplaces have their own API terms (Etsy may require "commercial access" for a
  tool like this). Read them before relying on the tool.

## Bulk upload: Etsy drafts + Shopify (http://localhost:3100/upload)

![Etsy Seller Tools bulk upload page: connect an Etsy shop, choose a batch folder and create Etsy draft listings](docs/assets/bulk-upload.png)

Pick a batch folder (listings CSV + `photos/`). Every product is checked against Etsy's rules, then:

- **Etsy**: creates **draft** listings (title, description, tags, materials, category, photos in order,
  and every size/color variant with its own price, SKU and stock). Nothing is published.
- **Shopify, option A**: downloads a Shopify product-import CSV (no keys needed). Images import only from
  public links, so upload the photos to Shopify → Content → Files first and paste one file's link.
- **Shopify, option B**: creates the products directly through the Admin API (draft by default).

Products already sent are remembered (`data/etsy-uploads.json`, `data/shopify-uploads.json`) and skipped on
re-runs unless you tick "re-create". Endpoints only accept requests from this app's own page.

### Etsy keys
1. Go to `etsy.com/developers` → Create a new app (Etsy reviews it by hand).
2. Add the callback URL `http://localhost:3100/api/etsy/callback` to the app.
3. Put the keystring and shared secret in `.env.local` as `ETSY_KEYSTRING` / `ETSY_SHARED_SECRET`, restart.
4. On the upload page press **Connect Etsy shop** and approve. Tokens are saved in `data/etsy-auth.json`
   (git-ignored) and refreshed automatically.

### Shopify keys (option B only)
Since 2026-01-01 new custom apps can't be created in the Shopify admin; they are made in the Dev Dashboard.
- **Existing legacy custom app** (made in Shopify admin before 2026): use its Admin API token as
  `SHOPIFY_ADMIN_TOKEN`, plus `SHOPIFY_STORE_DOMAIN=your-store.myshopify.com`.
- **Dev Dashboard app**: dev.shopify.com/dashboard → Apps → Create app → Start from Dev Dashboard → on
  **Versions** set scopes `write_products, read_products, write_files, read_files, read_locations,
  write_inventory, read_inventory`, leave redirect URLs empty → **Release** → **Install app** on your store →
  **Settings** → copy Client ID / Client secret into `SHOPIFY_CLIENT_ID` / `SHOPIFY_CLIENT_SECRET`.
  Shopify only allows this sign-in for stores in the **same organization** as the app (otherwise
  `shop_not_permitted`); if that's your case, use option A (CSV).

### Verification status
Etsy and Shopify request shapes were written from Etsy's published OpenAPI spec and shopify.dev (checked
2026-12-09) and are covered by mocked tests, but no live call has been made yet. The first real run is the
check; every marketplace error is shown verbatim in the results table. Least-certain parts: Etsy custom
variation properties 513/514, Shopify staged-upload PUT headers and the scopes the locations query needs.

## Notes
- Saved research stores search settings and summary stats only, never individual listings, because
  marketplace data-retention rules haven't been checked. `data/boards/` is git-ignored.
- Identical searches are reused for 10 minutes to save API quota (the Refresh button bypasses it).
- Competitor data is research. Don't copy their descriptions, photos or designs.

## Never commit keys
`.env.local` and every other `.env*` file except `.env.example` are git-ignored. Put real marketplace
keys only in `.env.local`, and never paste them into issues, pull requests or chat.

## Develop
```bash
npm test          # vitest: analysis, CSV safety, validation, connectors (mocked HTTP)
npm run typecheck
npm run build
```
Code map: `src/lib/connectors/` (one file per marketplace + demo), `src/lib/analysis.ts`
(price stats, keywords, colors...), `src/app/api/` (routes), `src/components/` (UI).

## Contributing
See [CONTRIBUTING.md](CONTRIBUTING.md). Report security issues privately as described in [SECURITY.md](SECURITY.md).

## License
[MIT](LICENSE). Not affiliated with eBay, Etsy, Shopify or Amazon; use their APIs under their own terms.
