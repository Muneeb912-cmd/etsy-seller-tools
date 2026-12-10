import type { BatchProduct } from "../listing-upload/batch";

/*
 * Etsy batch product -> Shopify product.
 *
 * Two outputs:
 *  - toShopifyCsv(): Shopify's product-import CSV. Column names are taken verbatim from Shopify's
 *    sample template (help.shopify.com .../csv/product_template.csv, checked 2026-12-09); only the
 *    columns we can fill are included, in template order. Shopify downloads images from public URLs
 *    during import, so photos need an `imageBaseUrl` (e.g. the folder URL of your Shopify Files).
 *  - toProductSetInput(): the input for the Admin GraphQL `productSet` mutation (API version 2026-10).
 */

export interface ShopifyConvertOptions {
  vendor: string;
  /** "draft" keeps products hidden until you review them in Shopify. */
  status: "draft" | "active";
  /** Public folder URL the photo file names are appended to. Optional for the CSV. */
  imageBaseUrl?: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Etsy descriptions are plain text: paragraphs on blank lines, line breaks inside. */
export function descriptionToHtml(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}

export function handleFor(p: BatchProduct): string {
  const slug = `${p.productId} ${p.title}`
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length <= 80) return slug;
  const cut = slug.slice(0, 81);
  return cut.slice(0, cut.lastIndexOf("-")); // end on a whole word
}

/** Last segment of the Etsy category ("Women's Clothing > Sweaters > Cardigans" -> "Cardigans"). */
export const productTypeFor = (p: BatchProduct) => p.category.split(">").pop()?.trim() ?? "";

export function imageUrl(base: string | undefined, fileName: string): string {
  if (!base?.trim()) return "";
  const b = base.trim().replace(/\?.*$/, "");
  return (b.endsWith("/") ? b : b + "/") + encodeURIComponent(fileName);
}

/**
 * Turn any Shopify Files URL ("https://cdn.shopify.com/s/files/1/0/1/files/W01-1-product.jpg?v=123")
 * into its folder URL, so the seller can paste one file's link instead of working the folder out.
 */
export function folderFromFileUrl(url: string): string {
  const clean = url.trim().replace(/[?#].*$/, "");
  const i = clean.lastIndexOf("/");
  return i > "https://".length ? clean.slice(0, i + 1) : clean;
}

// ---------------------------------------------------------------------------- CSV

export const SHOPIFY_CSV_COLUMNS = [
  "Title",
  "URL handle",
  "Description",
  "Vendor",
  "Type",
  "Tags",
  "Published on online store",
  "Status",
  "SKU",
  "Option1 name",
  "Option1 value",
  "Option2 name",
  "Option2 value",
  "Price",
  "Charge tax",
  "Inventory tracker",
  "Inventory quantity",
  "Requires shipping",
  "Fulfillment service",
  "Product image URL",
  "Image position",
  "Image alt text",
] as const;
type Col = (typeof SHOPIFY_CSV_COLUMNS)[number];

function csvCell(v: string): string {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * One row per variant; the product's own fields go on its first row only. Images go on the
 * first N rows (Shopify reads image columns on any row of the product).
 */
export function toShopifyCsv(products: BatchProduct[], o: ShopifyConvertOptions): string {
  const lines = [SHOPIFY_CSV_COLUMNS.join(",")];
  for (const p of products) {
    const handle = handleFor(p);
    const rowCount = Math.max(p.variants.length, p.photos.length);
    for (let i = 0; i < rowCount; i++) {
      const row: Partial<Record<Col, string>> = { "URL handle": handle };
      if (i === 0) {
        Object.assign(row, {
          Title: p.title,
          Description: descriptionToHtml(p.description),
          Vendor: o.vendor,
          Type: productTypeFor(p),
          Tags: p.tags.join(", "),
          "Published on online store": o.status === "active" ? "TRUE" : "FALSE",
          Status: o.status,
        });
      }
      const v = p.variants[i];
      if (v) {
        Object.assign(row, {
          SKU: v.sku,
          "Option1 name": "Size",
          "Option1 value": v.size,
          "Option2 name": "Color",
          "Option2 value": v.color,
          Price: v.price.toFixed(2),
          "Charge tax": "TRUE",
          "Inventory tracker": "shopify",
          "Inventory quantity": String(v.quantity),
          "Requires shipping": "TRUE",
          "Fulfillment service": "manual",
        });
      }
      const photo = p.photos[i];
      if (photo && o.imageBaseUrl) {
        Object.assign(row, {
          "Product image URL": imageUrl(o.imageBaseUrl, photo),
          "Image position": String(i + 1),
          "Image alt text": p.title,
        });
      }
      lines.push(SHOPIFY_CSV_COLUMNS.map((c) => csvCell(row[c] ?? "")).join(","));
    }
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------------------- productSet

export interface ProductSetInput {
  title: string;
  handle: string;
  descriptionHtml: string;
  vendor: string;
  productType: string;
  tags: string[];
  status: "DRAFT" | "ACTIVE";
  productOptions: { name: string; position: number; values: { name: string }[] }[];
  variants: {
    optionValues: { optionName: string; name: string }[];
    price: string;
    sku?: string;
    inventoryItem: { tracked: boolean };
    inventoryQuantities?: { locationId: string; name: "available"; quantity: number }[];
  }[];
  files?: { id: string }[];
}

export function toProductSetInput(
  p: BatchProduct,
  o: ShopifyConvertOptions & { locationId?: string; fileIds?: string[] },
): ProductSetInput {
  const uniq = (xs: string[]) => [...new Set(xs)];
  return {
    title: p.title,
    handle: handleFor(p),
    descriptionHtml: descriptionToHtml(p.description),
    vendor: o.vendor,
    productType: productTypeFor(p),
    tags: p.tags,
    status: o.status === "active" ? "ACTIVE" : "DRAFT",
    productOptions: [
      { name: "Size", position: 1, values: uniq(p.variants.map((v) => v.size)).map((name) => ({ name })) },
      { name: "Color", position: 2, values: uniq(p.variants.map((v) => v.color)).map((name) => ({ name })) },
    ],
    variants: p.variants.map((v) => ({
      optionValues: [
        { optionName: "Size", name: v.size },
        { optionName: "Color", name: v.color },
      ],
      price: v.price.toFixed(2),
      ...(v.sku ? { sku: v.sku } : {}),
      inventoryItem: { tracked: true },
      ...(o.locationId ? { inventoryQuantities: [{ locationId: o.locationId, name: "available" as const, quantity: v.quantity }] } : {}),
    })),
    ...(o.fileIds?.length ? { files: o.fileIds.map((id) => ({ id })) } : {}),
  };
}
