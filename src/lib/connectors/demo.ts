import type { Connector, Listing, SearchParams, SourceResult } from "../types";

/*
 * DEMO connector: synthetic listings so the dashboard can be explored before
 * any marketplace keys exist. This is NOT market data. Every result carries a
 * message saying so, the UI shows a banner, and rows are badged "demo".
 */

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COLORS = ["black", "white", "navy", "sage green", "burgundy", "cream", "gray", "olive", "pink", "beige", "red", "blue"];
const MATERIALS = ["cotton", "linen", "fleece", "wool", "polyester", "denim", "knit"];
const FITS = ["oversized", "plus size", "petite", "unisex", "cropped", "xl", "2xl"];
const PATTERNS = ["floral", "striped", "plaid", "solid", "graphic", "tie dye"];
const FILLER = ["vintage", "boho", "streetwear", "minimalist", "cozy", "y2k", "handmade", "casual", "gift for her", "gift for him"];

function pick<T>(r: () => number, arr: T[]): T {
  return arr[Math.floor(r() * arr.length)];
}

function priceBand(query: string): [number, number] {
  const q = query.toLowerCase();
  if (/(coat|parka|puffer|jacket|down)/.test(q)) return [55, 190];
  if (/(swim|bikini|bathing|trunk)/.test(q)) return [18, 62];
  if (/(sweater|hoodie|sweatshirt|cardigan)/.test(q)) return [28, 85];
  return [16, 70];
}

export function generateDemoListings(p: SearchParams): Listing[] {
  const r = rng(hash(p.query.toLowerCase()));
  const [lo, hi] = priceBand(p.query);
  const q = p.query.trim();
  const out: Listing[] = [];

  for (let i = 0; i < p.limit; i++) {
    const color = pick(r, COLORS);
    const material = pick(r, MATERIALS);
    const fit = pick(r, FITS);
    const pattern = pick(r, PATTERNS);
    const filler = pick(r, FILLER);
    // Skewed spread: most listings cluster low-to-mid, a few are expensive.
    const price = Math.round((lo + (hi - lo) * Math.pow(r(), 1.7)) * 100) / 100;
    if (p.minPrice !== undefined && price < p.minPrice) continue;
    if (p.maxPrice !== undefined && price > p.maxPrice) continue;

    out.push({
      source: "demo",
      id: `demo-${i}`,
      title: `${filler} ${color} ${material} ${q} ${fit} ${pattern}`.replace(/\s+/g, " "),
      url: "",
      price,
      currency: "USD",
      tags: [q, color, material, fit, pattern, filler, `${material} ${q}`, `${color} ${q}`, "womens clothing"].slice(
        0,
        6 + Math.floor(r() * 4),
      ),
      favorites: Math.floor(Math.pow(r(), 3) * 900),
      views: Math.floor(Math.pow(r(), 2) * 6000),
    });
  }
  if (p.sort === "priceLow") out.sort((a, b) => (a.price ?? 0) - (b.price ?? 0));
  if (p.sort === "priceHigh") out.sort((a, b) => (b.price ?? 0) - (a.price ?? 0));
  return out;
}

export const demoConnector: Connector = {
  id: "demo",
  label: "Demo data",
  setupHint: "Always available. Synthetic data for previewing the layout only.",
  isConfigured: () => true,
  async search(p: SearchParams): Promise<SourceResult> {
    const listings = generateDemoListings(p);
    return {
      source: "demo",
      status: "ok",
      listings,
      totalMatches: listings.length,
      message: "DEMO DATA: synthetic listings for previewing the dashboard. These are not real market numbers.",
    };
  },
};
