import type { Connector, Listing, SearchParams, SourceResult } from "../types";
import { ApiError, extractApiMessage, readJson, toNumber } from "./util";

/*
 * Etsy Open API v3 connector (official API, public listing search).
 *
 * VERIFICATION STATUS:
 *  - CONFIRMED in Etsy's docs: base URL https://openapi.etsy.com/v3/ and the
 *    `x-api-key` header carrying "<keystring>:<shared secret>".
 *  - NOT CONFIRMED (docs reference page would not render for the fetcher): the
 *    path /v3/application/listings/active, its query params, and the response
 *    field names. They are written from knowledge of the API. No real Etsy call
 *    has been made yet; the first search with real keys is the check.
 *  - Etsy approves apps manually, and may require "commercial access" for this
 *    use. Read Etsy's API terms before relying on it.
 */

const ENDPOINT = "https://openapi.etsy.com/v3/application/listings/active";
const PAGE_SIZE = 100;
const MAX_TOTAL = 200;

export function buildEtsyUrl(p: SearchParams, offset: number, limit: number, withImages: boolean): string {
  const url = new URL(ENDPOINT);
  url.searchParams.set("keywords", p.query);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("offset", String(offset));
  if (p.minPrice !== undefined) url.searchParams.set("min_price", String(p.minPrice));
  if (p.maxPrice !== undefined) url.searchParams.set("max_price", String(p.maxPrice));

  switch (p.sort) {
    case "newest":
      url.searchParams.set("sort_on", "created");
      url.searchParams.set("sort_order", "desc");
      break;
    case "priceLow":
      url.searchParams.set("sort_on", "price");
      url.searchParams.set("sort_order", "asc");
      break;
    case "priceHigh":
      url.searchParams.set("sort_on", "price");
      url.searchParams.set("sort_order", "desc");
      break;
    default:
      url.searchParams.set("sort_on", "score");
      url.searchParams.set("sort_order", "desc");
  }
  if (withImages) url.searchParams.set("includes", "Images");
  return url.toString();
}

interface EtsyListing {
  listing_id?: number | string;
  title?: string;
  description?: string;
  url?: string;
  tags?: string[];
  price?: { amount?: number; divisor?: number; currency_code?: string };
  num_favorers?: number;
  views?: number;
  creation_timestamp?: number;
  created_timestamp?: number;
  images?: { url_170x135?: string; url_570xN?: string }[];
}

export function normalizeEtsyListing(l: EtsyListing): Listing | null {
  if (l?.listing_id === undefined || !l?.title) return null;
  const amount = toNumber(l.price?.amount);
  const divisor = toNumber(l.price?.divisor) || 100;
  const ts = l.creation_timestamp ?? l.created_timestamp;
  return {
    source: "etsy",
    id: String(l.listing_id),
    title: String(l.title),
    url: l.url ?? `https://www.etsy.com/listing/${l.listing_id}`,
    imageUrl: l.images?.[0]?.url_170x135 ?? l.images?.[0]?.url_570xN,
    price: amount !== undefined ? amount / divisor : null,
    currency: l.price?.currency_code ?? "USD",
    tags: Array.isArray(l.tags) ? l.tags.filter((t): t is string => typeof t === "string") : [],
    description: l.description ? l.description.slice(0, 600) : undefined,
    favorites: toNumber(l.num_favorers),
    views: toNumber(l.views),
    createdAt: typeof ts === "number" ? new Date(ts * 1000).toISOString() : undefined,
  };
}

function apiKeyHeader(): string {
  return `${process.env.ETSY_KEYSTRING!.trim()}:${process.env.ETSY_SHARED_SECRET!.trim()}`;
}

interface Page {
  ok: boolean;
  status: number;
  body: { count?: number; results?: EtsyListing[] } | null;
  retryAfter?: string | null;
}

async function fetchPage(url: string): Promise<Page> {
  const res = await fetch(url, { headers: { "x-api-key": apiKeyHeader(), Accept: "application/json" } });
  return {
    ok: res.ok,
    status: res.status,
    body: (await readJson(res)) as Page["body"],
    retryAfter: res.headers.get("retry-after"),
  };
}

function explain(page: Page): string {
  const detail = extractApiMessage(page.body);
  const base = `Etsy search failed (HTTP ${page.status}${detail ? `: ${detail}` : ""}).`;
  if (page.status === 403 || page.status === 401) {
    return `${base} The key may be wrong, the app may still be pending Etsy's approval, or it may lack the access level this endpoint needs.`;
  }
  if (page.status === 429) {
    return `${base} Rate limit hit${page.retryAfter ? `; retry in ${page.retryAfter}s` : ""}.`;
  }
  return base;
}

async function search(p: SearchParams): Promise<SourceResult> {
  try {
    const want = Math.min(p.limit, MAX_TOTAL);
    const raw: EtsyListing[] = [];
    let total: number | undefined;
    let withImages = true;

    for (let offset = 0; raw.length < want; offset += PAGE_SIZE) {
      const limit = Math.min(PAGE_SIZE, want - raw.length);
      let page = await fetchPage(buildEtsyUrl(p, offset, limit, withImages));
      if (!page.ok && page.status === 400 && withImages) {
        // `includes=Images` is the part of this request I'm least sure of; retry without it.
        withImages = false;
        page = await fetchPage(buildEtsyUrl(p, offset, limit, false));
      }
      if (!page.ok) {
        if (raw.length > 0) break; // keep what we already have
        return { source: "etsy", status: "error", listings: [], message: explain(page) };
      }
      const results = page.body?.results ?? [];
      total = toNumber(page.body?.count) ?? total;
      raw.push(...results);
      if (results.length < limit) break;
    }

    const listings = raw.map(normalizeEtsyListing).filter((l): l is Listing => l !== null);
    return {
      source: "etsy",
      status: "ok",
      listings,
      totalMatches: total,
      message: listings.length === 0 ? "Etsy returned no listings for this search." : undefined,
    };
  } catch (err) {
    const message = err instanceof ApiError || err instanceof Error ? err.message : "Unknown Etsy error.";
    return { source: "etsy", status: "error", listings: [], message };
  }
}

export const etsyConnector: Connector = {
  id: "etsy",
  label: "Etsy",
  setupHint: "Set ETSY_KEYSTRING and ETSY_SHARED_SECRET in .env.local (Etsy developer app, once approved).",
  isConfigured: () => Boolean(process.env.ETSY_KEYSTRING?.trim() && process.env.ETSY_SHARED_SECRET?.trim()),
  search,
};
