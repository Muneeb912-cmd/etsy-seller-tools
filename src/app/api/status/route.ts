import { getStatuses } from "@/lib/connectors";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ sources: getStatuses() });
}
