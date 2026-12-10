import { clearTokens } from "@/lib/etsy/auth";
import { checkSameOrigin, refused } from "@/lib/etsy/guard";

export const dynamic = "force-dynamic";

/** Forgets the stored tokens on this computer. (To revoke access fully, remove the app in Etsy settings.) */
export async function POST(req: Request) {
  const bad = checkSameOrigin(req);
  if (bad) return refused(bad);
  await clearTokens();
  return Response.json({ ok: true });
}
