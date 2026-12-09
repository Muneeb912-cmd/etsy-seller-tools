import { parseCsvObjects } from "./csv-parse";

/*
 * Turns a bulk-listing batch CSV into one product per `product_id`, checked against the
 * rules in Etsy's Open API v3 spec (createDraftListing + updateListingInventory).
 *
 * Expected columns (the format our batch exports use):
 *   product_id, title, description, tags, materials, price, quantity, size, color, sku, photos, category
 * One row per size/color variant. Listing-level fields (title, description, tags, materials,
 * photos, category) are read from the first row of each product that has them.
 * tags and materials are comma-separated; photos are semicolon-separated file names.
 */

export const REQUIRED_COLUMNS = ["product_id", "title", "description", "price", "quantity", "size", "color"] as const;

export interface BatchVariant {
  size: string;
  color: string;
  price: number;
  quantity: number;
  sku: string;
}

export interface BatchProduct {
  productId: string;
  title: string;
  description: string;
  tags: string[];
  materials: string[];
  category: string;
  /** Photo file names in display order (first one is the main image). */
  photos: string[];
  variants: BatchVariant[];
  /** Problems that stop this product from being uploaded. */
  errors: string[];
  /** Things that were adjusted or that the seller should know about. */
  warnings: string[];
}

export interface ParsedBatch {
  products: BatchProduct[];
  /** File-level problems (missing columns, empty file). */
  errors: string[];
}

// Etsy limits (createDraftListing / updateListingInventory docs).
export const LIMITS = {
  titleMax: 140,
  tagsMax: 13,
  tagLengthMax: 20,
  materialsMax: 13,
  photosMax: 20,
  variantsMax: 400,
  quantityMax: 999,
};

// Character rules quoted from the spec's field descriptions.
const TITLE_BAD = /[^\p{L}\p{Nd}\p{P}\p{Sm}\p{Zs}™©®]/u;
const TAG_BAD = /[^\p{L}\p{Nd}\p{Zs}\-'™©®]/u;
const MATERIAL_BAD = /[^\p{L}\p{Nd}\p{Zs}]/u;

const splitList = (v: string, sep: string | RegExp) =>
  v
    .split(sep)
    .map((s) => s.trim())
    .filter(Boolean);

/** Etsy rejects "(" and ")" in variation values; "S (4-5Y)" becomes "S 4-5Y". */
export function cleanVariationValue(v: string): string {
  return v.replace(/[()]/g, " ").replace(/\s+/g, " ").trim();
}

export function parseBatch(csvText: string, availablePhotos?: Set<string>): ParsedBatch {
  const { headers, rows } = parseCsvObjects(csvText);
  if (headers.length === 0) return { products: [], errors: ["The CSV file is empty."] };
  const missing = REQUIRED_COLUMNS.filter((c) => !headers.includes(c));
  if (missing.length > 0) return { products: [], errors: [`The CSV is missing column(s): ${missing.join(", ")}.`] };

  const order: string[] = [];
  const groups = new Map<string, Record<string, string>[]>();
  for (const r of rows) {
    const id = r.product_id;
    if (!id) continue;
    if (!groups.has(id)) {
      groups.set(id, []);
      order.push(id);
    }
    groups.get(id)!.push(r);
  }
  if (order.length === 0) return { products: [], errors: ["No rows with a product_id were found."] };

  return { products: order.map((id) => buildProduct(id, groups.get(id)!, availablePhotos)), errors: [] };
}

/**
 * Rebuild and re-check a product the browser sent back (the server never trusts client-side checks).
 * Returns null when the shape is unusable.
 */
export function productFromJson(v: unknown, availablePhotos?: Set<string>): BatchProduct | null {
  if (!v || typeof v !== "object") return null;
  const p = v as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
  const productId = str(p.productId).trim();
  if (!productId || !Array.isArray(p.variants) || p.variants.length === 0) return null;

  const rows = (p.variants as unknown[]).map((raw, i) => {
    const vr = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const base: Record<string, string> = {
      product_id: productId,
      size: str(vr.size),
      color: str(vr.color),
      price: String(vr.price ?? ""),
      quantity: String(vr.quantity ?? ""),
      sku: str(vr.sku),
    };
    if (i === 0) {
      base.title = str(p.title).trim();
      base.description = str(p.description).trim();
      base.tags = list(p.tags).join(", ");
      base.materials = list(p.materials).join(", ");
      base.category = str(p.category).trim();
      base.photos = list(p.photos).join("; ");
    }
    return base;
  });
  return buildProduct(productId, rows, availablePhotos);
}

function firstNonEmpty(rows: Record<string, string>[], key: string): string {
  return rows.find((r) => r[key])?.[key] ?? "";
}

function buildProduct(
  productId: string,
  rows: Record<string, string>[],
  availablePhotos: Set<string> | undefined,
): BatchProduct {
  const errors: string[] = [];
  const warnings: string[] = [];

  const title = firstNonEmpty(rows, "title");
  const description = firstNonEmpty(rows, "description");
  const tags = splitList(firstNonEmpty(rows, "tags"), ",");
  const materials = splitList(firstNonEmpty(rows, "materials"), ",");
  const category = firstNonEmpty(rows, "category");
  const photos = splitList(firstNonEmpty(rows, "photos"), ";");

  // ---- listing-level checks
  if (!title) errors.push("Title is empty.");
  else {
    if (title.length > LIMITS.titleMax) errors.push(`Title is ${title.length} characters; Etsy allows ${LIMITS.titleMax}.`);
    if (TITLE_BAD.test(title)) errors.push("Title contains characters Etsy does not allow.");
    for (const ch of ["%", ":", "&", "+"]) {
      if (title.split(ch).length - 1 > 1) errors.push(`Title uses "${ch}" more than once; Etsy allows it once.`);
    }
  }
  if (!description) errors.push("Description is empty.");
  if (!category) errors.push("Category is empty, so an Etsy category can't be matched.");

  if (tags.length > LIMITS.tagsMax) errors.push(`${tags.length} tags; Etsy allows ${LIMITS.tagsMax}.`);
  for (const t of tags) {
    if (t.length > LIMITS.tagLengthMax) errors.push(`Tag "${t}" is over ${LIMITS.tagLengthMax} characters.`);
    if (TAG_BAD.test(t)) errors.push(`Tag "${t}" contains characters Etsy does not allow.`);
  }
  if (materials.length > LIMITS.materialsMax) errors.push(`${materials.length} materials; Etsy allows ${LIMITS.materialsMax}.`);
  for (const m of materials) {
    if (MATERIAL_BAD.test(m)) errors.push(`Material "${m}" may only contain letters, numbers and spaces.`);
  }

  if (photos.length === 0) errors.push("No photos listed in the photos column.");
  if (photos.length > LIMITS.photosMax) errors.push(`${photos.length} photos; Etsy allows ${LIMITS.photosMax}.`);
  if (availablePhotos) {
    const missingPhotos = photos.filter((p) => !availablePhotos.has(p));
    if (missingPhotos.length > 0) errors.push(`Photo file(s) not found in the folder: ${missingPhotos.join(", ")}.`);
  }

  // ---- variants
  const variants: BatchVariant[] = [];
  const seen = new Set<string>();
  let cleaned = false;
  rows.forEach((r, i) => {
    const line = `Variant ${i + 1}${r.sku ? ` (${r.sku})` : ""}`;
    const size = cleanVariationValue(r.size ?? "");
    const color = cleanVariationValue(r.color ?? "");
    if (size !== (r.size ?? "").trim() || color !== (r.color ?? "").trim()) cleaned = true;
    const price = Number(r.price);
    const quantity = Number(r.quantity);
    if (!size || !color) errors.push(`${line}: size and color are both required.`);
    if (!Number.isFinite(price) || price <= 0) errors.push(`${line}: price "${r.price}" is not a positive number.`);
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > LIMITS.quantityMax) {
      errors.push(`${line}: quantity "${r.quantity}" must be a whole number from 0 to ${LIMITS.quantityMax}.`);
    }
    const key = `${size}\u0000${color}`.toLowerCase();
    if (seen.has(key)) errors.push(`${line}: duplicate size/color combination ${size} / ${color}.`);
    seen.add(key);
    variants.push({ size, color, price, quantity, sku: r.sku ?? "" });
  });
  if (variants.length > LIMITS.variantsMax) errors.push(`${variants.length} variants; Etsy allows ${LIMITS.variantsMax}.`);
  if (variants.length > 0 && variants.every((v) => v.quantity === 0)) errors.push("Every variant has quantity 0.");
  if (cleaned) warnings.push('Removed "(" and ")" from size/color values because Etsy does not allow them in variations.');

  return { productId, title, description, tags, materials, category, photos, variants, errors, warnings };
}

// ---------------------------------------------------------------------------
// Inventory (variations) body for PUT /v3/application/listings/{id}/inventory
// ---------------------------------------------------------------------------

/*
 * Etsy's two custom variation property IDs. Custom properties take any value text, which avoids
 * mapping every size/color to category-specific Etsy value IDs.
 * NOT VERIFIED against a live call: that 513/514 accept an empty value_ids array with free-text
 * `values`. This matches Etsy's published inventory guide as I know it; the first real upload is the check,
 * and any rejection is shown verbatim in the results.
 */
export const SIZE_PROPERTY_ID = 513;
export const COLOR_PROPERTY_ID = 514;

type Field = "price" | "quantity" | "sku";

/** Which properties a field depends on: none (all equal), size only, color only, or both. */
export function propertiesFor(variants: BatchVariant[], field: Field): number[] {
  const values = (v: BatchVariant) => String(v[field]);
  if (new Set(variants.map(values)).size <= 1) return [];
  const dependsOnly = (key: (v: BatchVariant) => string) => {
    const m = new Map<string, string>();
    for (const v of variants) {
      const k = key(v);
      if (m.has(k) && m.get(k) !== values(v)) return false;
      m.set(k, values(v));
    }
    return true;
  };
  if (dependsOnly((v) => v.size.toLowerCase())) return [SIZE_PROPERTY_ID];
  if (dependsOnly((v) => v.color.toLowerCase())) return [COLOR_PROPERTY_ID];
  return [SIZE_PROPERTY_ID, COLOR_PROPERTY_ID];
}

export interface InventoryBody {
  products: {
    sku: string;
    property_values: { property_id: number; value_ids: number[]; property_name: string; values: string[] }[];
    offerings: { price: number; quantity: number; is_enabled: boolean; readiness_state_id: number }[];
  }[];
  price_on_property: number[];
  quantity_on_property: number[];
  sku_on_property: number[];
  readiness_state_on_property: number[];
}

export function buildInventoryBody(product: BatchProduct, readinessStateId: number): InventoryBody {
  const hasSku = product.variants.some((v) => v.sku);
  return {
    products: product.variants.map((v) => ({
      sku: v.sku,
      property_values: [
        { property_id: SIZE_PROPERTY_ID, value_ids: [], property_name: "Size", values: [v.size] },
        { property_id: COLOR_PROPERTY_ID, value_ids: [], property_name: "Color", values: [v.color] },
      ],
      offerings: [
        { price: v.price, quantity: v.quantity, is_enabled: v.quantity > 0, readiness_state_id: readinessStateId },
      ],
    })),
    price_on_property: propertiesFor(product.variants, "price"),
    quantity_on_property: propertiesFor(product.variants, "quantity"),
    sku_on_property: hasSku ? propertiesFor(product.variants, "sku") : [],
    readiness_state_on_property: [],
  };
}

/** Listing-level price/quantity for createDraftListing: the lowest price and the total stock. */
export function listingTotals(product: BatchProduct): { price: number; quantity: number } {
  const prices = product.variants.map((v) => v.price);
  const quantity = product.variants.reduce((n, v) => n + v.quantity, 0);
  return { price: Math.min(...prices), quantity: Math.max(1, Math.min(LIMITS.quantityMax, quantity)) };
}
