import type { Connector, Listing, SearchParams, SourceResult } from "../types";
import { ApiError, extractApiMessage, readJson, toNumber } from "./util";

/*
 * eBay Browse API connector (official API, application token, no user login).
 *
 * VERIFICATION STATUS: the endpoint URLs, scope, filter syntax and response
 * fields below are written from knowledge of the Browse API. eBay's docs site
 * refused automated fetches while this was written, so they have NOT been
 * checked against the live docs, and no real eBay call has been made yet.
 * The first search with real keys is the check. Errors are surfaced verbatim
 * in the UI so any mismatch is easy to see and fix.
 */

const TOKEN_URL = "https://api.ebay.com/identity/v1/oauth2/token";
const SEARCH_URL = "https://api.ebay.com/buy/browse/v1/item_summary/search";
const SCOPE = "https://api.ebay.com/oauth/api_scope";
const MAX_PER_CALL = 200;

const MARKETPLACE_CURRENCY: Record<string, string> = {
  EBAY_US: "USD",
  EBAY_GB: "GBP",
  EBAY_CA: "CAD",
  EBAY_AU: "AUD",
  EBAY_DE: "EUR",
  EBAY_FR: "EUR",
  EBAY_IT: "EUR",
  EBAY_ES: "EUR",
};

let cachedToken: { token: string; expiresAt: number } | null = null;

export function resetEbayTokenCache(): void {
  cachedToken = null;
}

function marketplace(): string {
  return process.env.EBAY_MARKETPLACE?.trim() || "EBAY_US";
}

async function getToken(clientId: string, clientSecret: string): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token;

  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ grant_type: "client_credentials", scope: SCOPE }).toString(),
  });
  const body = (await readJson(res)) as { access_token?: string; expires_in?: number } | null;
  if (!res.ok || !body?.access_token) {
    const detail = extractApiMessage(body);
    throw new ApiError(
      `eBay rejected the keys (HTTP ${res.status}${detail ? `: ${detail}` : ""}). ` +
        `Check EBAY_CLIENT_ID / EBAY_CLIENT_SECRET are from the Production keyset.`,
      res.status,
    );
  }
  cachedToken = {
    token: body.access_token,
    expiresAt: Date.now() + (toNumber(body.expires_in) ?? 7200) * 1000,
  };
  return cachedToken.token;
}

export function buildEbayUrl(p: SearchParams): string {
  const url = new URL(SEARCH_URL);
  url.searchParams.set("q", p.query);
  url.searchParams.set("limit", String(Math.min(p.limit, MAX_PER_CALL)));

  // Fixed-price only: an auction's current bid is not a price a buyer would pay.
  const filters = ["buyingOptions:{FIXED_PRICE}"];
  if (p.minPrice !== undefined || p.maxPrice !== undefined) {
    filters.push(`price:[${p.minPrice ?? ""}..${p.maxPrice ?? ""}]`);
    filters.push(`priceCurrency:${MARKETPLACE_CURRENCY[marketplace()] ?? "USD"}`);
  }
  url.searchParams.set("filter", filters.join(","));

  if (p.sort === "newest") url.searchParams.set("sort", "newlyListed");
  else if (p.sort === "priceLow") url.searchParams.set("sort", "price");
  else if (p.sort === "priceHigh") url.searchParams.set("sort", "-price");
  return url.toString();
}

interface EbayItem {
  itemId?: string;
  title?: string;
  price?: { value?: string | number; currency?: string };
  itemWebUrl?: string;
  image?: { imageUrl?: string };
  thumbnailImages?: { imageUrl?: string }[];
  condition?: string;
  seller?: { username?: string; feedbackPercentage?: string | number };
  categories?: { categoryName?: string }[];
  itemCreationDate?: string;
}

export function normalizeEbayItem(i: EbayItem): Listing | null {
  if (!i?.itemId || !i?.title) return null;
  return {
    source: "ebay",
    id: String(i.itemId),
    title: String(i.title),
    url: i.itemWebUrl ?? "",
    imageUrl: i.image?.imageUrl ?? i.thumbnailImages?.[0]?.imageUrl,
    price: toNumber(i.price?.value) ?? null,
    currency: i.price?.currency ?? "USD",
    tags: [],
    condition: i.condition,
    sellerName: i.seller?.username,
    sellerFeedbackPct: toNumber(i.seller?.feedbackPercentage),
    category: i.categories?.[0]?.categoryName,
    createdAt: i.itemCreationDate,
  };
}

async function search(p: SearchParams): Promise<SourceResult> {
  const clientId = process.env.EBAY_CLIENT_ID!.trim();
  const clientSecret = process.env.EBAY_CLIENT_SECRET!.trim();
  try {
    const token = await getToken(clientId, clientSecret);
    const res = await fetch(buildEbayUrl(p), {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-EBAY-C-MARKETPLACE-ID": marketplace(),
        Accept: "application/json",
      },
    });
    const body = (await readJson(res)) as { itemSummaries?: EbayItem[]; total?: number } | null;
    if (!res.ok) {
      if (res.status === 401) cachedToken = null;
      const detail = extractApiMessage(body);
      return {
        source: "ebay",
        status: "error",
        listings: [],
        message: `eBay search failed (HTTP ${res.status}${detail ? `: ${detail}` : ""}).`,
      };
    }
    const listings = (body?.itemSummaries ?? [])
      .map(normalizeEbayItem)
      .filter((l): l is Listing => l !== null);
    return {
      source: "ebay",
      status: "ok",
      listings,
      totalMatches: toNumber(body?.total),
      message: listings.length === 0 ? "eBay returned no fixed-price listings for this search." : undefined,
    };
  } catch (err) {
    return {
      source: "ebay",
      status: "error",
      listings: [],
      message: err instanceof Error ? err.message : "Unknown eBay error.",
    };
  }
}

export const ebayConnector: Connector = {
  id: "ebay",
  label: "eBay",
  setupHint:
    "Set EBAY_CLIENT_ID and EBAY_CLIENT_SECRET in .env.local (eBay Developers Program, Production keyset).",
  isConfigured: () => Boolean(process.env.EBAY_CLIENT_ID?.trim() && process.env.EBAY_CLIENT_SECRET?.trim()),
  search,
};
