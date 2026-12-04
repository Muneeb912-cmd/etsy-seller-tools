import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildEbayUrl, ebayConnector, normalizeEbayItem, resetEbayTokenCache } from "../src/lib/connectors/ebay";
import { buildEtsyUrl, etsyConnector, normalizeEtsyListing } from "../src/lib/connectors/etsy";
import { generateDemoListings } from "../src/lib/connectors/demo";
import type { SearchParams } from "../src/lib/types";

const params: SearchParams = { query: "winter coat", sources: ["ebay"], limit: 50, sort: "best" };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

beforeEach(() => {
  resetEbayTokenCache();
  process.env.EBAY_CLIENT_ID = "id";
  process.env.EBAY_CLIENT_SECRET = "secret";
  process.env.ETSY_KEYSTRING = "key";
  process.env.ETSY_SHARED_SECRET = "shh";
});
afterEach(() => vi.unstubAllGlobals());

describe("eBay", () => {
  it("builds the search URL with fixed-price + price filters and sort", () => {
    const u = new URL(buildEbayUrl({ ...params, minPrice: 20, maxPrice: 80, sort: "priceLow", limit: 500 }));
    expect(u.searchParams.get("q")).toBe("winter coat");
    expect(u.searchParams.get("limit")).toBe("200");
    expect(u.searchParams.get("filter")).toBe("buyingOptions:{FIXED_PRICE},price:[20..80],priceCurrency:USD");
    expect(u.searchParams.get("sort")).toBe("price");
  });
  it("supports an open-ended price range", () => {
    const u = new URL(buildEbayUrl({ ...params, maxPrice: 80 }));
    expect(u.searchParams.get("filter")).toContain("price:[..80]");
  });
  it("normalizes an item", () => {
    const l = normalizeEbayItem({
      itemId: "v1|1|0",
      title: "Parka",
      price: { value: "59.99", currency: "USD" },
      itemWebUrl: "https://ebay.example/1",
      image: { imageUrl: "https://img/1.jpg" },
      seller: { username: "shop", feedbackPercentage: "99.1" },
      categories: [{ categoryName: "Coats" }],
    })!;
    expect(l).toMatchObject({ source: "ebay", price: 59.99, currency: "USD", sellerFeedbackPct: 99.1, category: "Coats", tags: [] });
    expect(normalizeEbayItem({ title: "no id" })).toBeNull();
  });
  it("fetches a token once, then searches with it", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.includes("oauth2/token")) return json({ access_token: "tok", expires_in: 7200 });
      return json({ total: 321, itemSummaries: [{ itemId: "1", title: "Parka", price: { value: "10", currency: "USD" } }] });
    });
    const r = await ebayConnector.search(params);
    await ebayConnector.search(params);
    expect(r).toMatchObject({ status: "ok", totalMatches: 321 });
    expect(r.listings).toHaveLength(1);
    expect(calls.filter((c) => c.url.includes("oauth2/token"))).toHaveLength(1); // token cached
    const tokenCall = calls[0];
    expect((tokenCall.init?.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("id:secret").toString("base64")}`);
    expect(String(tokenCall.init?.body)).toContain("grant_type=client_credentials");
    const searchCall = calls[1];
    expect((searchCall.init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect((searchCall.init?.headers as Record<string, string>)["X-EBAY-C-MARKETPLACE-ID"]).toBe("EBAY_US");
  });
  it("reports bad keys with a useful message instead of throwing", async () => {
    vi.stubGlobal("fetch", async () => json({ error: "invalid_client", error_description: "client authentication failed" }, 401));
    const r = await ebayConnector.search(params);
    expect(r.status).toBe("error");
    expect(r.message).toMatch(/401/);
    expect(r.message).toMatch(/client authentication failed/);
  });
  it("reports search errors verbatim", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      url.includes("oauth2/token") ? json({ access_token: "t", expires_in: 7200 }) : json({ errors: [{ message: "bad filter" }] }, 400),
    );
    const r = await ebayConnector.search(params);
    expect(r).toMatchObject({ status: "error" });
    expect(r.message).toMatch(/400.*bad filter/);
  });
  it("is unconfigured without keys", () => {
    delete process.env.EBAY_CLIENT_ID;
    expect(ebayConnector.isConfigured()).toBe(false);
  });
});

describe("Etsy", () => {
  it("builds the search URL", () => {
    const u = new URL(buildEtsyUrl({ ...params, minPrice: 5, sort: "priceHigh" }, 100, 100, true));
    expect(u.pathname).toBe("/v3/application/listings/active");
    expect(u.searchParams.get("keywords")).toBe("winter coat");
    expect(u.searchParams.get("offset")).toBe("100");
    expect(u.searchParams.get("min_price")).toBe("5");
    expect(u.searchParams.get("sort_on")).toBe("price");
    expect(u.searchParams.get("sort_order")).toBe("desc");
    expect(u.searchParams.get("includes")).toBe("Images");
  });
  it("normalizes a listing (money object, tags, favorites)", () => {
    const l = normalizeEtsyListing({
      listing_id: 77,
      title: "Linen shirt",
      price: { amount: 2599, divisor: 100, currency_code: "USD" },
      tags: ["linen", "shirt"],
      num_favorers: 12,
      views: 340,
      creation_timestamp: 1_700_000_000,
      images: [{ url_170x135: "https://img/x.jpg" }],
    })!;
    expect(l).toMatchObject({ source: "etsy", id: "77", price: 25.99, favorites: 12, views: 340, imageUrl: "https://img/x.jpg" });
    expect(l.tags).toEqual(["linen", "shirt"]);
    expect(l.url).toBe("https://www.etsy.com/listing/77");
  });
  it("sends keystring:secret and pages through results", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      seen.push(url);
      expect((init?.headers as Record<string, string>)["x-api-key"]).toBe("key:shh");
      const offset = Number(new URL(url).searchParams.get("offset"));
      const n = Number(new URL(url).searchParams.get("limit"));
      return json({ count: 500, results: Array.from({ length: n }, (_, i) => ({ listing_id: offset + i, title: `L${offset + i}`, price: { amount: 1000, divisor: 100, currency_code: "USD" } })) });
    });
    const r = await etsyConnector.search({ ...params, sources: ["etsy"], limit: 150 });
    expect(seen).toHaveLength(2);
    expect(r.listings).toHaveLength(150);
    expect(r.totalMatches).toBe(500);
  });
  it("retries without images when the first request is rejected with 400", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      if (url.includes("includes=Images")) return json({ error: "bad param" }, 400);
      return json({ count: 1, results: [{ listing_id: 1, title: "A", price: { amount: 100, divisor: 100, currency_code: "USD" } }] });
    });
    const r = await etsyConnector.search({ ...params, sources: ["etsy"], limit: 10 });
    expect(r.status).toBe("ok");
    expect(r.listings).toHaveLength(1);
    expect(urls).toHaveLength(2);
  });
  it("explains a 403 and a 429", async () => {
    vi.stubGlobal("fetch", async () => json({ error: "forbidden" }, 403));
    expect((await etsyConnector.search({ ...params, sources: ["etsy"] })).message).toMatch(/pending Etsy's approval/);
    vi.stubGlobal("fetch", async () => json({ error: "slow down" }, 429, { "retry-after": "12" }));
    expect((await etsyConnector.search({ ...params, sources: ["etsy"] })).message).toMatch(/retry in 12s/);
  });
  it("survives a network failure", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    });
    const r = await etsyConnector.search({ ...params, sources: ["etsy"] });
    expect(r).toMatchObject({ status: "error", message: "getaddrinfo ENOTFOUND" });
  });
});

describe("demo", () => {
  it("is deterministic, honors the limit and price bounds", () => {
    const a = generateDemoListings({ ...params, limit: 40 });
    const b = generateDemoListings({ ...params, limit: 40 });
    expect(a).toEqual(b);
    expect(a.every((l) => l.source === "demo")).toBe(true);
    const bounded = generateDemoListings({ ...params, limit: 60, minPrice: 80, maxPrice: 120 });
    expect(bounded.every((l) => (l.price ?? 0) >= 80 && (l.price ?? 0) <= 120)).toBe(true);
  });
});
