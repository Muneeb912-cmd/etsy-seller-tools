import { etsyKeysConfigured } from "@/lib/etsy/auth";
import { checkSameOrigin, refused } from "@/lib/etsy/guard";
import { getTaxonomy, matchCategory } from "@/lib/etsy/taxonomy";

export const dynamic = "force-dynamic";

/** Body: { categories: string[] }. Returns an Etsy category match (or suggestions) for each. */
export async function POST(req: Request) {
  const bad = checkSameOrigin(req);
  if (bad) return refused(bad);
  if (!etsyKeysConfigured()) return Response.json({ error: "Etsy keys are not set in .env.local." }, { status: 400 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const raw = (body as { categories?: unknown })?.categories;
  const categories = Array.isArray(raw) ? [...new Set(raw.filter((c): c is string => typeof c === "string"))].slice(0, 200) : [];

  try {
    const tree = await getTaxonomy();
    return Response.json({ matches: categories.map((c) => matchCategory(c, tree)) });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
