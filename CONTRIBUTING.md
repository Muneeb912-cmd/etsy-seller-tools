# Contributing

Thanks for helping improve Etsy Seller Tools.

## What makes a good change
- **Official APIs only.** New data sources use a documented, official API. No scraping.
- **Cited.** Connector changes link the API docs they follow, with the date you checked them.
- **Honest data.** Synthetic or estimated numbers are labeled in the UI, as demo data is today.
- **Tested.** Connectors are tested with mocked HTTP (`tests/`), so tests never need real keys.

## Where things go
| Kind | Location |
|---|---|
| Marketplace search connector | `src/lib/connectors/` (one file per marketplace) |
| Price, keyword, color and size analysis | `src/lib/analysis.ts` |
| Etsy upload (OAuth, drafts, taxonomy) | `src/lib/etsy/` |
| Shopify upload (CSV, Admin API) | `src/lib/shopify/` |
| API routes | `src/app/api/` |
| UI | `src/components/` |
| Landing page (GitHub Pages) | `docs/` |

## Process
1. Open an issue describing the problem.
2. Branch: `feat/<slug>`, `fix/<slug>` or `docs/<slug>`.
3. Use Conventional Commits, e.g. `fix(etsy): retry token refresh once`.
4. Run `npm test`, `npm run typecheck` and `npm run build`.
5. Update `CHANGELOG.md`.
6. Open a PR using the template.

## Never include
API keys, OAuth tokens, `.env.local`, anything from `data/`, shop names, buyer data or other sellers' photos.
