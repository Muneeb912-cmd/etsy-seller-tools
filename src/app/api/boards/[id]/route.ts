import { deleteBoard, readBoard } from "@/lib/boards";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  const board = await readBoard(id);
  return board ? Response.json({ board }) : Response.json({ error: "Not found." }, { status: 404 });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { id } = await params;
  return (await deleteBoard(id))
    ? Response.json({ ok: true })
    : Response.json({ error: "Not found." }, { status: 404 });
}
