import { getStoreInfo, shopifyConfigured, shopifyStore } from "@/lib/shopify/api";
import { readShopifyLog } from "@/lib/shopify/log";

export const dynamic = "force-dynamic";

/** Whether Shopify keys are set, plus store name and inventory locations when they work. Never returns tokens. */
export async function GET() {
  const cfg = shopifyConfigured();
  const uploads = await readShopifyLog();
  if (!cfg.ok) return Response.json({ configured: false, problem: cfg.problem, uploads });
  try {
    const info = await getStoreInfo();
    return Response.json({ configured: true, mode: cfg.mode, store: shopifyStore(), ...info, uploads });
  } catch (err) {
    return Response.json({ configured: true, mode: cfg.mode, store: shopifyStore(), error: err instanceof Error ? err.message : String(err), uploads });
  }
}
