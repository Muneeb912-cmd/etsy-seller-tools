# Changelog

All notable changes to Etsy Seller Tools are documented here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [SemVer](https://semver.org/).

## [Unreleased]

## [0.1.0] — 2026-12-10

First public release.

### Added
- **Competitor research:** search eBay (Browse API) and Etsy (Open API v3) for a product and get the median price, the middle-half price band, the premium top 10%, a price distribution chart, title keywords, two-word phrases, Etsy seller tags, colors, sizes and fit, materials, patterns and most-favorited listings.
- Labeled demo data, so the app works with no keys.
- Google Trends link on every search for checking seasonality.
- CSV export with spreadsheet-formula protection, and saved research snapshots (settings and summary stats only).
- A 10-minute cache for identical searches to save API quota, with a Refresh button that bypasses it.
- **Bulk upload (`/upload`):** checks a batch folder (listings CSV + photos) against Etsy's rules, then creates Etsy **draft** listings with ordered photos and size/color variants (each with its own price, SKU and stock).
- Etsy OAuth 2.0 + PKCE sign-in with automatic token refresh.
- Shopify: product-import CSV (no keys needed) or direct creation through the Admin API (draft by default).
- Upload logs so re-runs skip products already sent.
- GitHub Pages landing site, CI (typecheck, tests, build), Dependabot, and community health files.

### Known limitations
- No live eBay, Etsy or Shopify call has been made yet. Request shapes follow the official docs and are covered by mocked tests; the first run with real keys is the live check.
- Amazon is not supported (there is no free official route).

[Unreleased]: https://github.com/Muneeb912-cmd/etsy-seller-tools/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Muneeb912-cmd/etsy-seller-tools/releases/tag/v0.1.0
