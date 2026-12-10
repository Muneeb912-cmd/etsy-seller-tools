import { etsyRequest } from "./api";

/*
 * Maps a spreadsheet category such as "Women's Clothing > Sweaters > Pullover Sweaters" to an
 * Etsy seller-taxonomy id. Etsy's tree (GET /seller-taxonomy/nodes) is public and changes rarely,
 * so it is cached for a day. A category only auto-matches when its names equal the end of an
 * Etsy path exactly (ignoring case, quotes and spacing); anything looser is offered as a
 * suggestion for the seller to confirm, because the category affects where buyers find the item.
 */

export interface TaxonomyEntry {
  id: number;
  /** "Clothing > Women's Clothing > Sweaters > Pullovers" */
  path: string;
  names: string[];
  isLeaf: boolean;
}

interface RawNode {
  id: number;
  name: string;
  children?: RawNode[];
}

export function flattenTaxonomy(nodes: RawNode[], parents: string[] = []): TaxonomyEntry[] {
  const out: TaxonomyEntry[] = [];
  for (const n of nodes) {
    const names = [...parents, n.name];
    const kids = n.children ?? [];
    out.push({ id: n.id, path: names.join(" > "), names, isLeaf: kids.length === 0 });
    out.push(...flattenTaxonomy(kids, names));
  }
  return out;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/&/g, "and")
    .replace(/\s+/g, " ")
    .trim();

const words = (s: string) =>
  new Set(
    norm(s)
      .replace(/'s\b/g, "")
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 1)
      .map((w) => w.replace(/s$/, "")),
  );

export interface TaxonomyMatch {
  category: string;
  match?: TaxonomyEntry;
  suggestions: TaxonomyEntry[];
}

export function matchCategory(category: string, tree: TaxonomyEntry[]): TaxonomyMatch {
  const want = category.split(">").map(norm).filter(Boolean);
  if (want.length === 0) return { category, suggestions: [] };

  const exact = tree.filter((e) => {
    if (e.names.length < want.length) return false;
    const tail = e.names.slice(-want.length).map(norm);
    return tail.every((n, i) => n === want[i]);
  });
  if (exact.length === 1) return { category, match: exact[0], suggestions: [] };

  // Score by word overlap, weighting the last (most specific) segment.
  const leafWords = words(want[want.length - 1]);
  const allWords = words(want.join(" "));
  const scored = tree
    .map((e) => {
      const eLeaf = words(e.names[e.names.length - 1]);
      const eAll = words(e.path);
      let score = 0;
      for (const w of leafWords) if (eLeaf.has(w)) score += 3;
      for (const w of allWords) if (eAll.has(w)) score += 1;
      if (e.isLeaf) score += 0.5;
      return { e, score };
    })
    .filter((s) => s.score > 1)
    .sort((a, b) => b.score - a.score || a.e.path.length - b.e.path.length)
    .slice(0, 6)
    .map((s) => s.e);

  return { category, suggestions: exact.length > 1 ? exact.slice(0, 6) : scored };
}

const DAY = 24 * 60 * 60 * 1000;
let cache: { at: number; tree: TaxonomyEntry[] } | null = null;

export async function getTaxonomy(): Promise<TaxonomyEntry[]> {
  if (cache && Date.now() - cache.at < DAY) return cache.tree;
  const r = await etsyRequest<{ results?: RawNode[] }>("/seller-taxonomy/nodes", { auth: false });
  const tree = flattenTaxonomy(r.results ?? []);
  cache = { at: Date.now(), tree };
  return tree;
}
