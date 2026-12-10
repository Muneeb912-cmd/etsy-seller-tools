import { checkSameOrigin, refused } from "@/lib/etsy/guard";
import { productFromJson } from "@/lib/listing-upload/batch";
import { createShopifyProduct, shopifyConfigured, shopifyStore } from "@/lib/shopify/api";
import { appendShopifyLog, readShopifyLog } from "@/lib/shopify/log";

export const dynamic = "force-dynamic";

const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

/**
 * Creates ONE Shopify product (draft by default). multipart/form-data fields:
 *   product   JSON of a BatchProduct (re-validated here)
 *   options   JSON { vendor, status: "draft"|"active", locationId? }
 *   force     "1" to create again even if this product was sent before
 *   photos    image files in display order
 */
export async function POST(req: Request) {
  const bad = checkSameOrigin(req);
  if (bad) return refused(bad);
  const cfg = shopifyConfigured();
  if (!cfg.ok) return Response.json({ error: cfg.problem }, { status: 400 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Expected multipart form data." }, { status: 400 });
  }
  const json = (k: string): unknown => {
    try {
      return JSON.parse(String(form.get(k) ?? ""));
    } catch {
      return undefined;
    }
  };

  const files = form.getAll("photos").filter((f): f is File => f instanceof File);
  const product = productFromJson(json("product"), new Set(files.map((f) => f.name)));
  if (!product) return Response.json({ error: "Product data is missing or malformed." }, { status: 400 });
  if (product.errors.length) return Response.json({ error: `Product ${product.productId} has problems: ${product.errors.join(" ")}` }, { status: 400 });

  const o = (json("options") ?? {}) as { vendor?: unknown; status?: unknown; locationId?: unknown };
  const vendor = typeof o.vendor === "string" ? o.vendor.trim().slice(0, 255) : "";
  if (!vendor) return Response.json({ error: "Enter a vendor (your brand name)." }, { status: 400 });
  const status = o.status === "active" ? "active" : "draft";
  const locationId = typeof o.locationId === "string" && o.locationId.startsWith("gid://shopify/Location/") ? o.locationId : undefined;

  const byName = new Map(files.map((f) => [f.name, f]));
  const photos = [];
  for (const name of product.photos) {
    const f = byName.get(name)!;
    if (f.size > MAX_PHOTO_BYTES) return Response.json({ error: `${name} is larger than 20 MB.` }, { status: 400 });
    photos.push({ name, blob: f });
  }

  const store = shopifyStore()!;
  if (form.get("force") !== "1") {
    const prior = [...(await readShopifyLog())].reverse().find((e) => e.store === store && e.productId === product.productId);
    if (prior) {
      return Response.json({
        result: { productId: product.productId, status: "skipped", shopifyId: prior.shopifyId, images: 0, message: `Already sent on ${prior.createdAt.slice(0, 10)}; skipped to avoid a duplicate.` },
      });
    }
  }

  const result = await createShopifyProduct(product, photos, { vendor, status, locationId });
  if (result.status === "created" && result.shopifyId) {
    await appendShopifyLog({ store, productId: product.productId, shopifyId: result.shopifyId, createdAt: new Date().toISOString() });
  }
  return Response.json({ result });
}
