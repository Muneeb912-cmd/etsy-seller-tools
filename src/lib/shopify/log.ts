import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/** Remembers which batch products already became Shopify products, so a re-run doesn't duplicate them. */
export interface ShopifyLogEntry {
  store: string;
  productId: string;
  shopifyId: string;
  createdAt: string;
}

const FILE = path.join(process.cwd(), "data", "shopify-uploads.json");

export async function readShopifyLog(): Promise<ShopifyLogEntry[]> {
  try {
    const v = JSON.parse(await readFile(FILE, "utf8"));
    return Array.isArray(v) ? (v as ShopifyLogEntry[]) : [];
  } catch {
    return [];
  }
}

export async function appendShopifyLog(e: ShopifyLogEntry): Promise<void> {
  const log = await readShopifyLog();
  log.push(e);
  await mkdir(path.dirname(FILE), { recursive: true });
  await writeFile(FILE, JSON.stringify(log, null, 2), "utf8");
}
