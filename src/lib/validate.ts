import { SORT_MODES, SOURCE_IDS, type SearchParams, type SortMode, type SourceId } from "./types";

export type ParseResult = { ok: true; params: SearchParams } | { ok: false; error: string };

function optionalPrice(v: unknown, name: string): number | undefined | { error: string } {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return { error: `${name} must be a number of 0 or more.` };
  return n;
}

export function parseSearchParams(body: unknown): ParseResult {
  if (!body || typeof body !== "object") return { ok: false, error: "Request body must be a JSON object." };
  const b = body as Record<string, unknown>;

  const query = typeof b.query === "string" ? b.query.trim().replace(/\s+/g, " ") : "";
  if (query.length < 2 || query.length > 100) return { ok: false, error: "Search text must be 2-100 characters." };

  const rawSources = Array.isArray(b.sources) ? b.sources : [];
  const sources = [...new Set(rawSources)].filter((s): s is SourceId => SOURCE_IDS.includes(s as SourceId));
  if (sources.length === 0) return { ok: false, error: "Pick at least one source." };

  const limitNum = Number(b.limit ?? 50);
  const limit = Number.isFinite(limitNum) ? Math.min(200, Math.max(10, Math.round(limitNum))) : 50;

  const min = optionalPrice(b.minPrice, "Minimum price");
  if (typeof min === "object") return { ok: false, error: min.error };
  const max = optionalPrice(b.maxPrice, "Maximum price");
  if (typeof max === "object") return { ok: false, error: max.error };
  if (min !== undefined && max !== undefined && min > max) {
    return { ok: false, error: "Minimum price is higher than maximum price." };
  }

  const sort: SortMode = SORT_MODES.includes(b.sort as SortMode) ? (b.sort as SortMode) : "best";
  return { ok: true, params: { query, sources, limit, minPrice: min, maxPrice: max, sort } };
}
