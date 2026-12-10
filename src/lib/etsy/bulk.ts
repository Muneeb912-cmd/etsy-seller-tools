import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildInventoryBody, listingTotals, type BatchProduct } from "../listing-upload/batch";
import {
  WHEN_MADE,
  WHO_MADE,
  createDraftListing,
  listingEditorUrl,
  updateListingInventory,
  uploadListingImage,
  type WhenMade,
  type WhoMade,
} from "./api";

/*
 * Creates ONE draft listing from a batch product: draft -> photos (in order) -> variations.
 * Drafts are never published here; the seller reviews and publishes them in Etsy.
 * If a later step fails, the draft id is still returned so the seller can fix it in Etsy.
 */

export interface UploadSettings {
  shopId: number;
  whoMade: WhoMade;
  whenMade: WhenMade;
  shippingProfileId: number;
  readinessStateId: number;
  returnPolicyId?: number;
}

export interface PhotoFile {
  name: string;
  blob: Blob;
}

export interface DraftResult {
  productId: string;
  status: "created" | "partial" | "failed" | "skipped";
  listingId?: number;
  editUrl?: string;
  photosUploaded: number;
  variationsSet: boolean;
  message?: string;
}

const posInt = (v: unknown): number | undefined => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

export function parseSettings(v: unknown): { ok: true; settings: UploadSettings } | { ok: false; error: string } {
  const b = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const shopId = posInt(b.shopId);
  const shippingProfileId = posInt(b.shippingProfileId);
  const readinessStateId = posInt(b.readinessStateId);
  const returnPolicyId = b.returnPolicyId ? posInt(b.returnPolicyId) : undefined;
  if (!shopId) return { ok: false, error: "Missing shop id. Reconnect Etsy." };
  if (!WHO_MADE.includes(b.whoMade as WhoMade)) return { ok: false, error: "Choose who made the items." };
  if (!WHEN_MADE.includes(b.whenMade as WhenMade)) return { ok: false, error: "Choose when the items were made." };
  if (!shippingProfileId) return { ok: false, error: "Choose a shipping profile." };
  if (!readinessStateId) return { ok: false, error: "Choose a processing profile." };
  if (b.returnPolicyId && !returnPolicyId) return { ok: false, error: "Return policy id is invalid." };
  return {
    ok: true,
    settings: {
      shopId,
      whoMade: b.whoMade as WhoMade,
      whenMade: b.whenMade as WhenMade,
      shippingProfileId,
      readinessStateId,
      returnPolicyId,
    },
  };
}

export async function createDraftFromProduct(
  product: BatchProduct,
  taxonomyId: number,
  settings: UploadSettings,
  photos: PhotoFile[],
): Promise<DraftResult> {
  const result: DraftResult = { productId: product.productId, status: "failed", photosUploaded: 0, variationsSet: false };
  const { price, quantity } = listingTotals(product);

  try {
    const draft = await createDraftListing(settings.shopId, {
      title: product.title,
      description: product.description,
      price,
      quantity,
      taxonomyId,
      whoMade: settings.whoMade,
      whenMade: settings.whenMade,
      shippingProfileId: settings.shippingProfileId,
      readinessStateId: settings.readinessStateId,
      returnPolicyId: settings.returnPolicyId,
      tags: product.tags,
      materials: product.materials,
    });
    result.listingId = draft.listingId;
    result.editUrl = listingEditorUrl(draft.listingId);
  } catch (err) {
    result.message = err instanceof Error ? err.message : String(err);
    return result;
  }

  const problems: string[] = [];
  for (const [i, p] of photos.entries()) {
    try {
      await uploadListingImage(settings.shopId, result.listingId, p.blob, p.name, i + 1, product.title);
      result.photosUploaded++;
    } catch (err) {
      problems.push(`Photo ${p.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (product.variants.length > 1) {
    try {
      await updateListingInventory(result.listingId, buildInventoryBody(product, settings.readinessStateId));
      result.variationsSet = true;
    } catch (err) {
      problems.push(`Variations: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    result.variationsSet = true; // single product: the draft's own price/quantity is the offering
  }

  result.status = problems.length === 0 ? "created" : "partial";
  if (problems.length) result.message = `Draft created, but: ${problems.join(" | ")}`;
  return result;
}

// ---------------------------------------------------------------------------
// Upload log: remembers which products already became drafts, so a re-run doesn't duplicate them.
// ---------------------------------------------------------------------------

export interface LogEntry {
  shopId: number;
  productId: string;
  listingId: number;
  status: DraftResult["status"];
  createdAt: string;
}

const LOG_FILE = path.join(process.cwd(), "data", "etsy-uploads.json");

export async function readUploadLog(): Promise<LogEntry[]> {
  try {
    const v = JSON.parse(await readFile(LOG_FILE, "utf8"));
    return Array.isArray(v) ? (v as LogEntry[]) : [];
  } catch {
    return [];
  }
}

export async function appendUploadLog(entry: LogEntry): Promise<void> {
  const log = await readUploadLog();
  log.push(entry);
  await mkdir(path.dirname(LOG_FILE), { recursive: true });
  await writeFile(LOG_FILE, JSON.stringify(log, null, 2), "utf8");
}

export function findLogged(log: LogEntry[], shopId: number, productId: string): LogEntry | undefined {
  return [...log].reverse().find((e) => e.shopId === shopId && e.productId === productId);
}
