import { etsyKeysConfigured } from "@/lib/etsy/auth";
import { appendUploadLog, createDraftFromProduct, findLogged, parseSettings, readUploadLog, type PhotoFile } from "@/lib/etsy/bulk";
import { checkSameOrigin, refused } from "@/lib/etsy/guard";
import { productFromJson } from "@/lib/listing-upload/batch";

export const dynamic = "force-dynamic";

const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

/** Previously created drafts (so the page can mark products that were already uploaded). */
export async function GET() {
  return Response.json({ uploads: await readUploadLog() });
}

/**
 * Creates ONE draft listing. multipart/form-data fields:
 *   product    JSON of a BatchProduct (re-validated here)
 *   taxonomyId Etsy category id confirmed by the seller
 *   settings   JSON { shopId, whoMade, whenMade, shippingProfileId, readinessStateId, returnPolicyId? }
 *   force      "1" to create it again even if this product was uploaded before
 *   photos     image files, in display order, named as in product.photos
 */
export async function POST(req: Request) {
  const bad = checkSameOrigin(req);
  if (bad) return refused(bad);
  if (!etsyKeysConfigured()) return Response.json({ error: "Etsy keys are not set in .env.local." }, { status: 400 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Expected multipart form data." }, { status: 400 });
  }

  const parseJson = (key: string): unknown => {
    try {
      return JSON.parse(String(form.get(key) ?? ""));
    } catch {
      return undefined;
    }
  };

  const files = form.getAll("photos").filter((f): f is File => f instanceof File);
  const photoNames = new Set(files.map((f) => f.name));
  const product = productFromJson(parseJson("product"), photoNames);
  if (!product) return Response.json({ error: "Product data is missing or malformed." }, { status: 400 });
  if (product.errors.length > 0) {
    return Response.json({ error: `Product ${product.productId} has problems: ${product.errors.join(" ")}` }, { status: 400 });
  }

  const taxonomyId = Number(form.get("taxonomyId"));
  if (!Number.isInteger(taxonomyId) || taxonomyId <= 0) {
    return Response.json({ error: `Choose an Etsy category for ${product.productId}.` }, { status: 400 });
  }
  const parsed = parseSettings(parseJson("settings"));
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
  const { settings } = parsed;

  const byName = new Map(files.map((f) => [f.name, f]));
  const photos: PhotoFile[] = [];
  for (const name of product.photos) {
    const f = byName.get(name)!;
    if (!/^image\/(jpeg|png|gif|webp)$/.test(f.type) && !/\.(jpe?g|png|gif|webp)$/i.test(name)) {
      return Response.json({ error: `${name} is not a JPG, PNG, GIF or WebP image.` }, { status: 400 });
    }
    if (f.size > MAX_PHOTO_BYTES) return Response.json({ error: `${name} is larger than 20 MB.` }, { status: 400 });
    photos.push({ name, blob: f });
  }

  if (form.get("force") !== "1") {
    const prior = findLogged(await readUploadLog(), settings.shopId, product.productId);
    if (prior && prior.status !== "failed") {
      return Response.json({
        result: {
          productId: product.productId,
          status: "skipped",
          listingId: prior.listingId,
          editUrl: `https://www.etsy.com/your/shops/me/listing-editor/edit/${prior.listingId}`,
          photosUploaded: 0,
          variationsSet: false,
          message: `Already uploaded on ${prior.createdAt.slice(0, 10)}; skipped to avoid a duplicate.`,
        },
      });
    }
  }

  const result = await createDraftFromProduct(product, taxonomyId, settings, photos);
  if (result.listingId) {
    await appendUploadLog({
      shopId: settings.shopId,
      productId: product.productId,
      listingId: result.listingId,
      status: result.status,
      createdAt: new Date().toISOString(),
    });
  }
  return Response.json({ result });
}
