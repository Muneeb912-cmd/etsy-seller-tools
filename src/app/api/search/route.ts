import { analyze } from "@/lib/analysis";
import { runSearch } from "@/lib/connectors";
import { parseSearchParams } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  const parsed = parseSearchParams(body);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });

  const refresh = Boolean((body as { refresh?: unknown }).refresh);
  const { results, cached } = await runSearch(parsed.params, { refresh });
  const listings = results.flatMap((r) => r.listings);

  return Response.json({
    params: parsed.params,
    results,
    analysis: analyze(listings, parsed.params.query),
    fetchedAt: new Date().toISOString(),
    cached,
  });
}
