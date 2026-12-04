# Trend Scout

Local competitor and trend research for a clothing business. Search a product
("winter coat", "swimsuit", "oversized hoodie") and see what competitors charge,
how they title and tag listings, and which colors, sizes, materials and patterns
show up, then export to CSV before posting your own listings.

## Run it

```bash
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

## License
[MIT](LICENSE). Not affiliated with eBay, Etsy or Amazon; use their APIs under their own terms.
