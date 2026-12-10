import type { InventoryBody } from "../listing-upload/batch";
import { ApiError, extractApiMessage, readJson } from "../connectors/util";
import { API_BASE, apiKeyHeader, getAccessToken } from "./auth";

/*
 * Etsy Open API v3 calls used by the bulk uploader. Paths, required fields and response
 * fields were taken from Etsy's published OpenAPI spec (oas 3.0.0.json). No live call has been
 * made from this code yet; any mismatch surfaces as the verbatim Etsy error.
 */

export class NotConnectedError extends Error {
  constructor() {
    super("Etsy is not connected. Use “Connect Etsy shop” first.");
    this.name = "NotConnectedError";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface RequestOpts {
  method?: string;
  auth?: boolean;
  json?: unknown;
  form?: URLSearchParams;
  multipart?: FormData;
  query?: Record<string, string | number>;
}

export async function etsyRequest<T>(pathname: string, opts: RequestOpts = {}): Promise<T> {
  const url = new URL(API_BASE + pathname);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, String(v));

  const headers: Record<string, string> = { "x-api-key": apiKeyHeader(), Accept: "application/json" };
  if (opts.auth !== false) {
    const tokens = await getAccessToken();
    if (!tokens) throw new NotConnectedError();
    headers.Authorization = `Bearer ${tokens.accessToken}`;
  }
  let body: BodyInit | undefined;
  if (opts.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.json);
  } else if (opts.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = opts.form.toString();
  } else if (opts.multipart) {
    body = opts.multipart; // fetch sets the multipart boundary header
  }

  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { method: opts.method ?? "GET", headers, body });
    if (res.status === 429 && attempt < 2) {
      const wait = Number(res.headers.get("retry-after")) || 2;
      await sleep(Math.min(wait, 10) * 1000);
      continue;
    }
    const data = await readJson(res);
    if (!res.ok) {
      const detail = extractApiMessage(data);
      throw new ApiError(`Etsy ${opts.method ?? "GET"} ${pathname} failed (HTTP ${res.status}${detail ? `: ${detail}` : ""}).`, res.status);
    }
    return data as T;
  }
}

// ---------------------------------------------------------------------------
// Shop & settings
// ---------------------------------------------------------------------------

export interface ShopInfo {
  shopId: number;
  shopName: string;
  currency: string;
  url: string;
}
export interface ShippingProfile {
  id: number;
  title: string;
  originCountry?: string;
}
export interface ProcessingProfile {
  id: number;
  label: string;
}
export interface ReturnPolicy {
  id: number;
  label: string;
}

export async function getMyShop(): Promise<ShopInfo> {
  const me = await etsyRequest<{ user_id?: number; shop_id?: number }>("/users/me");
  if (!me?.shop_id) throw new ApiError("This Etsy account has no shop.");
  const shop = await etsyRequest<{ shop_id: number; shop_name?: string; currency_code?: string; url?: string }>(
    `/shops/${me.shop_id}`,
  );
  return {
    shopId: shop.shop_id ?? me.shop_id,
    shopName: shop.shop_name ?? `Shop ${me.shop_id}`,
    currency: shop.currency_code ?? "USD",
    url: shop.url ?? `https://www.etsy.com/shop/${shop.shop_name ?? ""}`,
  };
}

interface ListOf<T> {
  count?: number;
  results?: T[];
}

export async function getShippingProfiles(shopId: number): Promise<ShippingProfile[]> {
  const r = await etsyRequest<ListOf<{ shipping_profile_id: number; title?: string; origin_country_iso?: string; is_deleted?: boolean }>>(
    `/shops/${shopId}/shipping-profiles`,
  );
  return (r.results ?? [])
    .filter((p) => !p.is_deleted)
    .map((p) => ({ id: p.shipping_profile_id, title: p.title || `Profile ${p.shipping_profile_id}`, originCountry: p.origin_country_iso }));
}

export async function getProcessingProfiles(shopId: number): Promise<ProcessingProfile[]> {
  const r = await etsyRequest<
    ListOf<{ readiness_state_id: number; readiness_state?: string; min_processing_days?: number; max_processing_days?: number; processing_days_display_label?: string }>
  >(`/shops/${shopId}/readiness-state-definitions`, { query: { limit: 100 } });
  return (r.results ?? []).map((p) => {
    const state = p.readiness_state === "ready_to_ship" ? "Ready to ship" : p.readiness_state === "made_to_order" ? "Made to order" : p.readiness_state ?? "";
    const days = p.processing_days_display_label || (p.min_processing_days !== undefined ? `${p.min_processing_days}-${p.max_processing_days} days` : "");
    return { id: p.readiness_state_id, label: [state, days].filter(Boolean).join(", ") || `Profile ${p.readiness_state_id}` };
  });
}

export async function getReturnPolicies(shopId: number): Promise<ReturnPolicy[]> {
  const r = await etsyRequest<ListOf<{ return_policy_id: number; accepts_returns?: boolean; accepts_exchanges?: boolean; return_deadline?: number | null }>>(
    `/shops/${shopId}/policies/return`,
  );
  return (r.results ?? []).map((p) => {
    const parts = [p.accepts_returns ? "Returns" : "No returns", p.accepts_exchanges ? "exchanges" : "no exchanges"];
    if (p.return_deadline) parts.push(`${p.return_deadline} days`);
    return { id: p.return_policy_id, label: parts.join(", ") };
  });
}

// ---------------------------------------------------------------------------
// Listings
// ---------------------------------------------------------------------------

export type WhoMade = "i_did" | "someone_else" | "collective";
export const WHO_MADE: WhoMade[] = ["i_did", "someone_else", "collective"];
export const WHEN_MADE = [
  "made_to_order",
  "2020_2026",
  "2010_2019",
  "2007_2009",
  "before_2007",
] as const;
export type WhenMade = (typeof WHEN_MADE)[number];

export interface DraftFields {
  title: string;
  description: string;
  price: number;
  quantity: number;
  taxonomyId: number;
  whoMade: WhoMade;
  whenMade: WhenMade;
  shippingProfileId: number;
  readinessStateId: number;
  returnPolicyId?: number;
  tags: string[];
  materials: string[];
}

export function draftForm(f: DraftFields): URLSearchParams {
  const form = new URLSearchParams({
    title: f.title,
    description: f.description,
    price: f.price.toFixed(2),
    quantity: String(f.quantity),
    taxonomy_id: String(f.taxonomyId),
    who_made: f.whoMade,
    when_made: f.whenMade,
    is_supply: "false",
    type: "physical",
    shipping_profile_id: String(f.shippingProfileId),
    readiness_state_id: String(f.readinessStateId),
  });
  if (f.returnPolicyId) form.set("return_policy_id", String(f.returnPolicyId));
  // The spec describes tags/materials as "a comma-separated list".
  if (f.tags.length) form.set("tags", f.tags.join(","));
  if (f.materials.length) form.set("materials", f.materials.join(","));
  return form;
}

export async function createDraftListing(shopId: number, f: DraftFields): Promise<{ listingId: number; url?: string }> {
  const r = await etsyRequest<{ listing_id: number; url?: string }>(`/shops/${shopId}/listings`, {
    method: "POST",
    form: draftForm(f),
  });
  if (!r?.listing_id) throw new ApiError("Etsy did not return a listing id for the new draft.");
  return { listingId: r.listing_id, url: r.url };
}

export async function uploadListingImage(
  shopId: number,
  listingId: number,
  file: Blob,
  fileName: string,
  rank: number,
  altText?: string,
): Promise<number | undefined> {
  const fd = new FormData();
  fd.set("image", file, fileName);
  fd.set("rank", String(rank));
  if (altText) fd.set("alt_text", altText.slice(0, 500));
  const r = await etsyRequest<{ listing_image_id?: number }>(`/shops/${shopId}/listings/${listingId}/images`, {
    method: "POST",
    multipart: fd,
  });
  return r?.listing_image_id;
}

export async function updateListingInventory(listingId: number, body: InventoryBody): Promise<void> {
  await etsyRequest(`/listings/${listingId}/inventory`, { method: "PUT", json: body });
}

/** Seller-side edit page for a draft (drafts have no public URL). */
export const listingEditorUrl = (listingId: number) => `https://www.etsy.com/your/shops/me/listing-editor/edit/${listingId}`;
