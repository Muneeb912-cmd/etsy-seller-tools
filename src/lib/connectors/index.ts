import type { Connector, SearchParams, SourceId, SourceResult, SourceStatus } from "../types";
import { demoConnector } from "./demo";
import { ebayConnector } from "./ebay";
import { etsyConnector } from "./etsy";

const connectors: Connector[] = [ebayConnector, etsyConnector, demoConnector];

export function getStatuses(): SourceStatus[] {
  return connectors.map((c) => ({
    id: c.id,
    label: c.label,
    configured: c.isConfigured(),
    setupHint: c.setupHint,
  }));
}

// Short-lived cache so re-running the same search doesn't burn marketplace API quota.
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; results: SourceResult[] }>();

function cacheKey(p: SearchParams): string {
  return JSON.stringify([p.query.toLowerCase(), [...p.sources].sort(), p.limit, p.minPrice, p.maxPrice, p.sort]);
}

export async function runSearch(
  p: SearchParams,
  opts: { refresh?: boolean } = {},
): Promise<{ results: SourceResult[]; cached: boolean }> {
  const key = cacheKey(p);
  const hit = cache.get(key);
  if (!opts.refresh && hit && Date.now() - hit.at < CACHE_MS) return { results: hit.results, cached: true };

  const results = await Promise.all(
    p.sources.map(async (id: SourceId): Promise<SourceResult> => {
      const connector = connectors.find((c) => c.id === id);
      if (!connector) return { source: id, status: "error", listings: [], message: "Unknown source." };
      if (!connector.isConfigured()) {
        return { source: id, status: "unconfigured", listings: [], message: connector.setupHint };
      }
      return connector.search(p);
    }),
  );

  // Only cache runs where every source answered; never cache failures.
  if (results.every((r) => r.status === "ok")) cache.set(key, { at: Date.now(), results });
  return { results, cached: false };
}
