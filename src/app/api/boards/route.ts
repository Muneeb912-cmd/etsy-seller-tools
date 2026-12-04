import type { Analysis } from "@/lib/analysis";
import { listBoards, newBoardId, saveBoard, summarize, type Board } from "@/lib/boards";
import { parseSearchParams } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ boards: await listBoards() });
}

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  const parsed = parseSearchParams(body?.params);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });

  const analysis = body.analysis as Analysis | undefined;
  if (!analysis || typeof analysis !== "object" || typeof analysis.listingCount !== "number") {
    return Response.json({ error: "Missing analysis to save." }, { status: 400 });
  }

  const name =
    typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 100) : parsed.params.query;

  const notes = Array.isArray(body.sourceNotes) ? body.sourceNotes : [];
  const board: Board = {
    id: newBoardId(),
    name,
    createdAt: new Date().toISOString(),
    query: parsed.params.query,
    sources: parsed.params.sources,
    listingCount: analysis.listingCount,
    medianPrice: analysis.price?.median ?? null,
    currency: analysis.currency ?? null,
    params: parsed.params,
    // Saved boards never include individual listings (see src/lib/boards.ts).
    analysis: { ...analysis, mostFavorited: [] },
    sourceNotes: notes
      .slice(0, 5)
      .map((n: { source?: unknown; status?: unknown; message?: unknown }) => ({
        source: n.source as Board["sourceNotes"][number]["source"],
        status: String(n.status ?? ""),
        message: typeof n.message === "string" ? n.message.slice(0, 300) : undefined,
      })),
  };
  await saveBoard(board);
  return Response.json({ board: summarize(board) }, { status: 201 });
}
