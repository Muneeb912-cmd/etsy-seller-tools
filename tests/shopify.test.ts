import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseCsv } from "../src/lib/listing-upload/csv-parse";
import { parseBatch } from "../src/lib/listing-upload/batch";
import {
  SHOPIFY_CSV_COLUMNS,
  descriptionToHtml,
  folderFromFileUrl,
  handleFor,
  imageUrl,
  toProductSetInput,
  toShopifyCsv,
} from "../src/lib/shopify/convert";
import { createShopifyProduct, resetShopifyTokenCache, shopifyConfigured, shopifyStore } from "../src/lib/shopify/api";

const HEADER = "product_id,title,description,tags,materials,price,quantity,size,color,sku,photos,category";
const product = parseBatch(
  [
    HEADER,
    'W01,"Women\'s Cable Knit Sweater","Cozy & warm.\n\nDetails: <ribbed> cuffs","cable knit, winter sweater",wool,54.00,3,S,Ecru,W01-S-ECR,W01-1-product.jpg; W01-2-model.jpg; W01-3-closeup.jpg,Women\'s Clothing > Sweaters > Pullover Sweaters',
    "W01,,,,,57.00,2,XL,Ecru,W01-XL-ECR,,",
  ].join("\n"),
).products[0];

const opts = { vendor: "My Brand", status: "draft" as const };

describe("Shopify conversion", () => {
  it("makes an HTML description with escaped text and paragraphs", () => {
    expect(descriptionToHtml("Cozy & warm.\n\nDetails: <ribbed>\nline")).toBe("<p>Cozy &amp; warm.</p>\n<p>Details: &lt;ribbed&gt;<br>line</p>");
  });
  it("builds a URL handle from id + title", () => {
    expect(handleFor(product)).toBe("w01-womens-cable-knit-sweater");
  });
  it("derives the Shopify Files folder from one file link", () => {
    expect(folderFromFileUrl("https://cdn.shopify.com/s/files/1/0/1/files/W01-1-product.jpg?v=123")).toBe("https://cdn.shopify.com/s/files/1/0/1/files/");
    expect(imageUrl("https://cdn.shopify.com/s/files/1/0/1/files", "W01 1.jpg")).toBe("https://cdn.shopify.com/s/files/1/0/1/files/W01%201.jpg");
  });

  it("writes Shopify's CSV columns: product fields once, one row per variant, images on the first rows", () => {
    const rows = parseCsv(toShopifyCsv([product], { ...opts, imageBaseUrl: "https://cdn.example/files/" }));
    expect(rows[0]).toEqual([...SHOPIFY_CSV_COLUMNS]);
    const col = (r: string[], name: string) => r[rows[0].indexOf(name)];
    expect(rows).toHaveLength(1 + 3); // 2 variants, 3 photos -> 3 rows
    expect(col(rows[1], "Title")).toBe("Women's Cable Knit Sweater");
    expect(col(rows[1], "Status")).toBe("draft");
    expect(col(rows[1], "Published on online store")).toBe("FALSE");
    expect(col(rows[1], "Type")).toBe("Pullover Sweaters");
    expect(col(rows[1], "Tags")).toBe("cable knit, winter sweater");
    expect(col(rows[2], "Title")).toBe("");
    expect(col(rows[2], "URL handle")).toBe("w01-womens-cable-knit-sweater");
    expect([col(rows[2], "Option1 value"), col(rows[2], "Option2 value"), col(rows[2], "Price"), col(rows[2], "SKU")]).toEqual(["XL", "Ecru", "57.00", "W01-XL-ECR"]);
    expect(col(rows[3], "SKU")).toBe("");
    expect(col(rows[3], "Product image URL")).toBe("https://cdn.example/files/W01-3-closeup.jpg");
    expect(col(rows[3], "Image position")).toBe("3");
  });

  it("omits image columns when no public folder is given", () => {
    const rows = parseCsv(toShopifyCsv([product], opts));
    expect(rows.slice(1).every((r) => r[rows[0].indexOf("Product image URL")] === "")).toBe(true);
  });

  it("builds a productSet input with options, variants, stock and files", () => {
    const input = toProductSetInput(product, { ...opts, locationId: "gid://shopify/Location/1", fileIds: ["gid://shopify/MediaImage/9"] });
    expect(input.status).toBe("DRAFT");
    expect(input.productOptions).toEqual([
      { name: "Size", position: 1, values: [{ name: "S" }, { name: "XL" }] },
      { name: "Color", position: 2, values: [{ name: "Ecru" }] },
    ]);
    expect(input.variants[1]).toEqual({
      optionValues: [
        { optionName: "Size", name: "XL" },
        { optionName: "Color", name: "Ecru" },
      ],
      price: "57.00",
      sku: "W01-XL-ECR",
      inventoryItem: { tracked: true },
      inventoryQuantities: [{ locationId: "gid://shopify/Location/1", name: "available", quantity: 2 }],
    });
    expect(input.files).toEqual([{ id: "gid://shopify/MediaImage/9" }]);
  });
});

describe("Shopify API client", () => {
  beforeEach(() => {
    resetShopifyTokenCache();
    process.env.SHOPIFY_STORE_DOMAIN = "https://My-Store.myshopify.com/admin";
    delete process.env.SHOPIFY_ADMIN_TOKEN;
    process.env.SHOPIFY_CLIENT_ID = "cid";
    process.env.SHOPIFY_CLIENT_SECRET = "csecret";
  });
  afterEach(() => vi.unstubAllGlobals());

  it("normalizes the store domain and reports config", () => {
    expect(shopifyStore()).toBe("my-store.myshopify.com");
    expect(shopifyConfigured()).toEqual({ ok: true, mode: "client_credentials" });
    process.env.SHOPIFY_STORE_DOMAIN = "bad domain!";
    expect(shopifyConfigured().ok).toBe(false);
  });

  it("gets a token, uploads images, waits until READY, then calls productSet", async () => {
    const calls: { url: string; method?: string; body?: string; headers?: Record<string, string> }[] = [];
    let polls = 0;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const body = typeof init.body === "string" ? init.body : undefined;
      calls.push({ url, method: init.method, body, headers: init.headers as Record<string, string> });
      const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 });
      if (url.endsWith("/admin/oauth/access_token")) return ok({ access_token: "shpat_x", expires_in: 86399 });
      if (url.startsWith("https://upload.example")) return new Response("", { status: 200 });
      const q = JSON.parse(body!).query as string;
      if (q.includes("stagedUploadsCreate"))
        return ok({ data: { stagedUploadsCreate: { stagedTargets: [{ url: "https://upload.example/1", resourceUrl: "https://res/1", parameters: [{ name: "content_type", value: "image/jpeg" }] }], userErrors: [] } } });
      if (q.includes("fileCreate")) return ok({ data: { fileCreate: { files: [{ id: "gid://shopify/MediaImage/9" }], userErrors: [] } } });
      if (q.includes("nodes")) return ok({ data: { nodes: [{ id: "gid://shopify/MediaImage/9", fileStatus: polls++ ? "READY" : "PROCESSING" }] } });
      if (q.includes("productSet")) return ok({ data: { productSet: { product: { id: "gid://shopify/Product/42", handle: "h" }, userErrors: [] } } });
      return ok({ errors: [{ message: "unexpected" }] });
    });
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const p = createShopifyProduct(product, [{ name: "W01-1-product.jpg", blob: new Blob(["x"], { type: "image/jpeg" }) }], opts);
    await vi.runAllTimersAsync();
    const r = await p;
    vi.useRealTimers();

    expect(r).toMatchObject({ status: "created", shopifyId: "gid://shopify/Product/42", images: 1 });
    expect(r.adminUrl).toBe("https://admin.shopify.com/store/my-store/products/42");
    const token = new URLSearchParams(calls[0].body);
    expect(calls[0].url).toBe("https://my-store.myshopify.com/admin/oauth/access_token");
    expect(token.get("grant_type")).toBe("client_credentials");
    const put = calls.find((c) => c.url === "https://upload.example/1")!;
    expect(put.method).toBe("PUT");
    expect(put.headers?.content_type).toBe("image/jpeg");
    const gql = calls.filter((c) => c.url.endsWith("/admin/api/2026-10/graphql.json"));
    expect(gql.every((c) => c.headers?.["X-Shopify-Access-Token"] === "shpat_x")).toBe(true);
    const set = JSON.parse(gql[gql.length - 1].body!);
    expect(set.variables.input.files).toEqual([{ id: "gid://shopify/MediaImage/9" }]);
    expect(set.variables.input.status).toBe("DRAFT");
  });

  it("explains shop_not_permitted from the client credentials grant", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "shop_not_permitted" }), { status: 400 }));
    const r = await createShopifyProduct(product, [], opts);
    expect(r.status).toBe("failed");
    expect(r.message).toMatch(/same organization/);
  });

  it("reports productSet userErrors", async () => {
    process.env.SHOPIFY_ADMIN_TOKEN = "shpat_fixed";
    vi.stubGlobal("fetch", async () =>
      new Response(JSON.stringify({ data: { productSet: { product: null, userErrors: [{ field: ["input", "handle"], message: "Handle taken" }] } } }), { status: 200 }),
    );
    const r = await createShopifyProduct(product, [], opts);
    expect(r).toMatchObject({ status: "failed", message: "Shopify product: input.handle: Handle taken" });
  });
});

describe("handle length", () => {
  it("caps long handles at 80 characters on a word boundary", () => {
    const long = { ...product, title: "Kids Quilted Winter Vest with Zip Front, Warm Layering Gilet for Boys and Girls" };
    const h = handleFor(long);
    expect(h.length).toBeLessThanOrEqual(80);
    expect(h.endsWith("boys-and")).toBe(true);
  });
});
