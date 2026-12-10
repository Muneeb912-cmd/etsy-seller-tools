import { ApiError, readJson } from "../connectors/util";
import type { BatchProduct } from "../listing-upload/batch";
import { toProductSetInput, type ShopifyConvertOptions } from "./convert";

/*
 * Shopify Admin GraphQL (API version 2026-10), checked against shopify.dev on 2026-12-09.
 *
 * Auth, either:
 *  - SHOPIFY_ADMIN_TOKEN: an Admin API token (shpat_...) from a custom app created in the Shopify
 *    admin before 2026-01-01 (legacy custom apps keep working), or
 *  - SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET: an app made in the Dev Dashboard, using the
 *    client credentials grant. Shopify only allows this grant for stores in the SAME organization
 *    as the app; otherwise it answers `shop_not_permitted`. Tokens last 24 h and are re-requested.
 *
 * Images: stagedUploadsCreate (PUT) -> fileCreate -> wait until READY -> productSet files: [{ id }],
 * which is the route Shopify's "manage media" guide documents for productSet.
 * NOT VERIFIED with a live store yet: the exact staged-upload PUT headers (we send the returned
 * parameters as headers, as the guide's image example does) and the scopes the locations query needs.
 */

export const API_VERSION = "2026-10";

export function shopifyStore(): string | null {
  const raw = process.env.SHOPIFY_STORE_DOMAIN?.trim().toLowerCase();
  if (!raw) return null;
  const host = raw.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const sub = host.endsWith(".myshopify.com") ? host.slice(0, -".myshopify.com".length) : host;
  return /^[a-z0-9][a-z0-9-]*$/.test(sub) ? `${sub}.myshopify.com` : null;
}

export function shopifyConfigured(): { ok: boolean; mode?: "token" | "client_credentials"; problem?: string } {
  if (!process.env.SHOPIFY_STORE_DOMAIN?.trim()) return { ok: false, problem: "SHOPIFY_STORE_DOMAIN is not set." };
  if (!shopifyStore()) return { ok: false, problem: "SHOPIFY_STORE_DOMAIN should look like your-store.myshopify.com." };
  if (process.env.SHOPIFY_ADMIN_TOKEN?.trim()) return { ok: true, mode: "token" };
  if (process.env.SHOPIFY_CLIENT_ID?.trim() && process.env.SHOPIFY_CLIENT_SECRET?.trim()) return { ok: true, mode: "client_credentials" };
  return { ok: false, problem: "Set SHOPIFY_ADMIN_TOKEN, or SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET." };
}

let cached: { token: string; expiresAt: number } | null = null;
export const resetShopifyTokenCache = () => {
  cached = null;
};

async function accessToken(): Promise<string> {
  const fixed = process.env.SHOPIFY_ADMIN_TOKEN?.trim();
  if (fixed) return fixed;
  if (cached && cached.expiresAt - Date.now() > 5 * 60 * 1000) return cached.token;

  const res = await fetch(`https://${shopifyStore()}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: process.env.SHOPIFY_CLIENT_ID!.trim(),
      client_secret: process.env.SHOPIFY_CLIENT_SECRET!.trim(),
    }).toString(),
  });
  const body = (await readJson(res)) as { access_token?: string; expires_in?: number; error?: string; error_description?: string } | null;
  if (!res.ok || !body?.access_token) {
    const why = body?.error_description || body?.error || "";
    const hint = /shop_not_permitted/.test(why)
      ? " Shopify only allows this sign-in for stores in the same organization as the app. Use a legacy custom-app token (SHOPIFY_ADMIN_TOKEN) or the CSV export instead."
      : "";
    throw new ApiError(`Shopify sign-in failed (HTTP ${res.status}${why ? `: ${why}` : ""}).${hint}`, res.status);
  }
  cached = { token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 86399) * 1000 };
  return cached.token;
}

interface GqlResponse<T> {
  data?: T;
  errors?: { message: string }[];
}

export async function shopifyGraphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const url = `https://${shopifyStore()}/admin/api/${API_VERSION}/graphql.json`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", Accept: "application/json", "X-Shopify-Access-Token": await accessToken() },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 429 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    const body = (await readJson(res)) as GqlResponse<T> | null;
    if (!res.ok || body?.errors?.length) {
      const msg = body?.errors?.map((e) => e.message).join("; ") || `HTTP ${res.status}`;
      if (body?.errors?.some((e) => /THROTTLED/i.test(e.message)) && attempt < 3) {
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        continue;
      }
      throw new ApiError(`Shopify API error: ${msg}`, res.status);
    }
    return body!.data as T;
  }
}

function userErrors(errs: { field?: string[] | null; message: string }[] | undefined, what: string) {
  if (errs?.length) throw new ApiError(`${what}: ${errs.map((e) => (e.field?.length ? `${e.field.join(".")}: ` : "") + e.message).join("; ")}`);
}

// ---------------------------------------------------------------------------- store info

export interface ShopifyLocation {
  id: string;
  name: string;
}

export async function getStoreInfo(): Promise<{ name: string; currency: string; locations: ShopifyLocation[] }> {
  const d = await shopifyGraphql<{
    shop: { name: string; currencyCode: string };
    locations: { edges: { node: { id: string; name: string } }[] };
  }>(`query { shop { name currencyCode } locations(first: 20) { edges { node { id name } } } }`);
  return { name: d.shop.name, currency: d.shop.currencyCode, locations: d.locations.edges.map((e) => e.node) };
}

// ---------------------------------------------------------------------------- images

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function uploadImages(photos: { name: string; blob: Blob }[], alt: string): Promise<string[]> {
  if (photos.length === 0) return [];
  const staged = await shopifyGraphql<{
    stagedUploadsCreate: {
      stagedTargets: { url: string; resourceUrl: string; parameters: { name: string; value: string }[] }[];
      userErrors: { field?: string[]; message: string }[];
    };
  }>(
    `mutation($input: [StagedUploadInput!]!) { stagedUploadsCreate(input: $input) {
       stagedTargets { url resourceUrl parameters { name value } } userErrors { field message } } }`,
    {
      input: photos.map((p) => ({
        filename: p.name,
        mimeType: p.blob.type || (/\.png$/i.test(p.name) ? "image/png" : "image/jpeg"),
        resource: "IMAGE",
        httpMethod: "PUT",
      })),
    },
  );
  userErrors(staged.stagedUploadsCreate.userErrors, "Shopify upload slot");
  const targets = staged.stagedUploadsCreate.stagedTargets;

  for (const [i, t] of targets.entries()) {
    const headers: Record<string, string> = {};
    for (const p of t.parameters) headers[p.name] = p.value;
    const put = await fetch(t.url, { method: "PUT", headers, body: photos[i].blob });
    if (!put.ok) throw new ApiError(`Uploading ${photos[i].name} to Shopify failed (HTTP ${put.status}).`, put.status);
  }

  const created = await shopifyGraphql<{
    fileCreate: { files: { id: string }[]; userErrors: { field?: string[]; message: string }[] };
  }>(
    `mutation($files: [FileCreateInput!]!) { fileCreate(files: $files) { files { id } userErrors { field message } } }`,
    { files: targets.map((t, i) => ({ originalSource: t.resourceUrl, contentType: "IMAGE", alt, filename: photos[i].name })) },
  );
  userErrors(created.fileCreate.userErrors, "Shopify file");
  const ids = created.fileCreate.files.map((f) => f.id);

  // Wait for Shopify to finish processing (UPLOADED -> PROCESSING -> READY | FAILED).
  for (let tries = 0; tries < 30; tries++) {
    const s = await shopifyGraphql<{ nodes: ({ id: string; fileStatus?: string } | null)[] }>(
      `query($ids: [ID!]!) { nodes(ids: $ids) { ... on File { id fileStatus } } }`,
      { ids },
    );
    const statuses = s.nodes.map((n) => n?.fileStatus);
    if (statuses.includes("FAILED")) throw new ApiError("Shopify could not process one of the images.");
    if (statuses.every((x) => x === "READY")) return ids;
    await sleep(2000);
  }
  throw new ApiError("Shopify took too long to process the images.");
}

// ---------------------------------------------------------------------------- products

export interface ShopifyResult {
  productId: string;
  status: "created" | "failed" | "skipped";
  shopifyId?: string;
  adminUrl?: string;
  images: number;
  message?: string;
}

export function adminUrlFor(gid: string): string {
  const num = gid.split("/").pop();
  const store = shopifyStore()?.replace(".myshopify.com", "");
  return `https://admin.shopify.com/store/${store}/products/${num}`;
}

export async function createShopifyProduct(
  p: BatchProduct,
  photos: { name: string; blob: Blob }[],
  o: ShopifyConvertOptions & { locationId?: string },
): Promise<ShopifyResult> {
  try {
    const fileIds = await uploadImages(photos, p.title);
    const d = await shopifyGraphql<{
      productSet: { product: { id: string; handle: string } | null; userErrors: { field?: string[]; message: string }[] };
    }>(
      `mutation($input: ProductSetInput!) { productSet(input: $input, synchronous: true) {
         product { id handle } userErrors { field message } } }`,
      { input: toProductSetInput(p, { ...o, fileIds }) },
    );
    userErrors(d.productSet.userErrors, "Shopify product");
    const id = d.productSet.product?.id;
    if (!id) throw new ApiError("Shopify did not return the new product.");
    return { productId: p.productId, status: "created", shopifyId: id, adminUrl: adminUrlFor(id), images: fileIds.length };
  } catch (err) {
    return { productId: p.productId, status: "failed", images: 0, message: err instanceof Error ? err.message : String(err) };
  }
}
