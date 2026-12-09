import { etsyKeysConfigured, loadTokens, redirectUri, SCOPES } from "@/lib/etsy/auth";
import { getMyShop, getProcessingProfiles, getReturnPolicies, getShippingProfiles } from "@/lib/etsy/api";

export const dynamic = "force-dynamic";

/** Connection status plus the shop settings the upload form needs. Never returns tokens. */
export async function GET() {
  const base = { configured: etsyKeysConfigured(), redirectUri: redirectUri(), scopes: SCOPES };
  if (!base.configured) return Response.json({ ...base, connected: false });
  if (!(await loadTokens())) return Response.json({ ...base, connected: false });

  try {
    const shop = await getMyShop();
    // Each list is optional for display; a failure in one shouldn't hide the others.
    const settle = async <T,>(p: Promise<T[]>) => {
      try {
        return { items: await p };
      } catch (err) {
        return { items: [] as T[], error: err instanceof Error ? err.message : String(err) };
      }
    };
    const [shipping, processing, returns] = await Promise.all([
      settle(getShippingProfiles(shop.shopId)),
      settle(getProcessingProfiles(shop.shopId)),
      settle(getReturnPolicies(shop.shopId)),
    ]);
    return Response.json({ ...base, connected: true, shop, shipping, processing, returns });
  } catch (err) {
    return Response.json({ ...base, connected: true, error: err instanceof Error ? err.message : String(err) });
  }
}
