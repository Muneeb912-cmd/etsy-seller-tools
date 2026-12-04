import type { Listing, SourceId } from "./types";

export interface Counted {
  term: string;
  count: number;
  /** Share of analyzed listings (0..100). */
  pct: number;
}

export interface PriceStats {
  min: number;
  p10: number;
  p25: number;
  median: number;
  p75: number;
  p90: number;
  max: number;
  mean: number;
}

export interface HistogramBin {
  from: number;
  to: number;
  count: number;
  /** True when the last bin also holds everything above its upper edge. */
  open?: boolean;
}

export interface Analysis {
  listingCount: number;
  /** Currency the price stats are in (the most common one in the data). */
  currency: string | null;
  excludedOtherCurrency: number;
  excludedNoPrice: number;
  price: PriceStats | null;
  histogram: HistogramBin[];
  perSource: { source: SourceId; count: number; median: number | null }[];
  tags: Counted[];
  /** Share of listings that carry at least one tag (eBay has none). */
  tagCoverage: number;
  keywords: Counted[];
  phrases: Counted[];
  colors: Counted[];
  patterns: Counted[];
  materials: Counted[];
  sizesAndFit: Counted[];
  mostFavorited: Listing[];
}

// ---------- numbers ----------

export function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function priceStats(values: number[]): PriceStats | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  return {
    min: round2(s[0]),
    p10: round2(quantile(s, 0.1)),
    p25: round2(quantile(s, 0.25)),
    median: round2(quantile(s, 0.5)),
    p75: round2(quantile(s, 0.75)),
    p90: round2(quantile(s, 0.9)),
    max: round2(s[s.length - 1]),
    mean: round2(s.reduce((a, b) => a + b, 0) / s.length),
  };
}

function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / exp;
  const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nf * exp;
}

/** ~10 bins from the minimum to the 95th percentile; the last bin is open-ended. */
export function histogram(values: number[]): HistogramBin[] {
  if (values.length === 0) return [];
  const s = [...values].sort((a, b) => a - b);
  const lo = s[0];
  let hi = quantile(s, 0.95);
  if (!(hi > lo)) hi = s[s.length - 1];
  if (!(hi > lo)) return [{ from: round2(lo), to: round2(lo), count: values.length }];

  const step = niceStep((hi - lo) / 10);
  const start = Math.floor(lo / step) * step;
  const n = Math.max(1, Math.ceil((hi - start) / step));
  const bins: HistogramBin[] = Array.from({ length: n }, (_, i) => ({
    from: round2(start + i * step),
    to: round2(start + (i + 1) * step),
    count: 0,
  }));
  for (const v of values) {
    bins[Math.min(n - 1, Math.max(0, Math.floor((v - start) / step)))].count++;
  }
  if (values.some((v) => v >= bins[n - 1].to)) bins[n - 1].open = true;
  return bins;
}

// ---------- text ----------

const STOPWORDS = new Set(
  (
    "a an the and or of for with without to in on at by from your you our this that these those it its is are be as " +
    "new free shipping ship sale fast us usa nwt nwot lot pcs pc pack set only best top hot cheap " +
    "gift gifts item items brand style styles"
  ).split(" "),
);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^[-']+|[-']+$/g, ""))
    .filter(Boolean);
}

const UNIGRAM_SKIP = new Set(["size", "sizes"]);

function isContent(t: string): boolean {
  return t.length >= 3 && !/^\d+$/.test(t) && !STOPWORDS.has(t);
}

function topCounts(counts: Map<string, number>, total: number, limit: number, minCount = 1): Counted[] {
  return [...counts.entries()]
    .filter(([, c]) => c >= minCount)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([term, count]) => ({ term, count, pct: total ? Math.round((count / total) * 1000) / 10 : 0 }));
}

/** Dictionary matching: label -> regex source alternatives. Counts listings, not mentions. */
function dictionaryCounts(
  listings: Listing[],
  dict: Record<string, string[]>,
  textOf: (l: Listing) => string,
): Counted[] {
  const compiled = Object.entries(dict).map(
    ([label, alts]) => [label, new RegExp(`(^|[^a-z0-9])(${alts.join("|")})(?![a-z0-9])`, "i")] as const,
  );
  const counts = new Map<string, number>();
  for (const l of listings) {
    const text = textOf(l);
    for (const [label, re] of compiled) {
      if (re.test(text)) counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  return topCounts(counts, listings.length, 12);
}

const COLOR_DICT: Record<string, string[]> = {
  black: ["black"],
  white: ["white"],
  gray: ["gray", "grey", "charcoal"],
  navy: ["navy"],
  blue: ["blue", "denim blue", "light blue"],
  red: ["red"],
  burgundy: ["burgundy", "wine", "maroon"],
  pink: ["pink", "blush"],
  purple: ["purple", "lavender", "lilac"],
  green: ["green", "emerald"],
  olive: ["olive", "army green"],
  sage: ["sage", "mint"],
  yellow: ["yellow", "mustard"],
  orange: ["orange", "rust", "terracotta"],
  brown: ["brown", "chocolate", "mocha"],
  beige: ["beige", "tan", "khaki", "camel", "oatmeal"],
  cream: ["cream", "ivory", "off white", "off-white"],
  gold: ["gold"],
  silver: ["silver"],
  multicolor: ["multicolor", "multicolored", "multi-color", "rainbow"],
};

const PATTERN_DICT: Record<string, string[]> = {
  floral: ["floral", "flower", "flowers"],
  striped: ["stripe", "striped", "stripes"],
  plaid: ["plaid", "checkered", "check", "gingham", "tartan"],
  animal: ["leopard", "cheetah", "zebra", "animal print", "snakeskin"],
  camo: ["camo", "camouflage"],
  "tie dye": ["tie dye", "tie-dye", "tiedye"],
  "polka dot": ["polka dot", "polka dots", "polka-dot"],
  tropical: ["tropical", "palm"],
  graphic: ["graphic", "printed", "print", "logo", "slogan"],
  solid: ["solid", "plain"],
};

const MATERIAL_DICT: Record<string, string[]> = {
  cotton: ["cotton"],
  linen: ["linen"],
  wool: ["wool", "merino", "cashmere", "alpaca"],
  fleece: ["fleece", "sherpa"],
  polyester: ["polyester", "poly"],
  denim: ["denim", "jean", "jeans"],
  leather: ["leather", "faux leather", "pu leather"],
  silk: ["silk", "satin"],
  knit: ["knit", "knitted", "ribbed", "crochet"],
  velvet: ["velvet", "corduroy"],
  nylon: ["nylon", "spandex", "lycra"],
  down: ["down", "puffer", "quilted"],
};

const SIZE_DICT: Record<string, string[]> = {
  "plus size": ["plus size", "plus-size", "curvy", "extended sizes?"],
  "xs / petite": ["xs", "xxs", "petite"],
  xl: ["xl"],
  "2xl+": ["2xl", "xxl", "3xl", "xxxl", "4xl", "5xl"],
  oversized: ["oversized", "oversize", "baggy", "relaxed fit"],
  "one size": ["one size", "onesize", "free size", "os"],
  kids: ["kids", "kid", "toddler", "baby", "girls", "boys", "youth"],
  tall: ["tall"],
  maternity: ["maternity"],
  unisex: ["unisex"],
};

// ---------- main ----------

export function analyze(listings: Listing[], queryText = ""): Analysis {
  const queryTerms = new Set(tokens(queryText));

  // Prices: use the most common currency only; mixing currencies would be meaningless.
  const priced = listings.filter((l) => l.price !== null && Number.isFinite(l.price));
  const byCurrency = new Map<string, number>();
  for (const l of priced) byCurrency.set(l.currency, (byCurrency.get(l.currency) ?? 0) + 1);
  const currency = [...byCurrency.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const inCurrency = priced.filter((l) => l.currency === currency);
  const prices = inCurrency.map((l) => l.price as number);

  const perSource = (["ebay", "etsy", "demo"] as SourceId[])
    .map((source) => {
      const mine = inCurrency.filter((l) => l.source === source).map((l) => l.price as number);
      return {
        source,
        count: listings.filter((l) => l.source === source).length,
        median: mine.length ? priceStats(mine)!.median : null,
      };
    })
    .filter((s) => s.count > 0);

  // Tags (case-insensitive, once per listing).
  const tagCounts = new Map<string, number>();
  let withTags = 0;
  for (const l of listings) {
    const seen = new Set(l.tags.map((t) => t.trim().toLowerCase()).filter(Boolean));
    if (seen.size) withTags++;
    for (const t of seen) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
  }

  // Title keywords and two-word phrases (once per listing; the search terms themselves are skipped).
  const kwCounts = new Map<string, number>();
  const phraseCounts = new Map<string, number>();
  for (const l of listings) {
    const toks = tokens(l.title);
    const kw = new Set<string>();
    const ph = new Set<string>();
    for (let i = 0; i < toks.length; i++) {
      if (isContent(toks[i]) && !queryTerms.has(toks[i]) && !UNIGRAM_SKIP.has(toks[i])) kw.add(toks[i]);
      if (i + 1 < toks.length && isContent(toks[i]) && isContent(toks[i + 1])) {
        if (!(queryTerms.has(toks[i]) && queryTerms.has(toks[i + 1]))) ph.add(`${toks[i]} ${toks[i + 1]}`);
      }
    }
    kw.forEach((t) => kwCounts.set(t, (kwCounts.get(t) ?? 0) + 1));
    ph.forEach((t) => phraseCounts.set(t, (phraseCounts.get(t) ?? 0) + 1));
  }

  const textOf = (l: Listing) => `${l.title} ${l.tags.join(" ")}`.toLowerCase();

  return {
    listingCount: listings.length,
    currency,
    excludedOtherCurrency: priced.length - inCurrency.length,
    excludedNoPrice: listings.length - priced.length,
    price: priceStats(prices),
    histogram: histogram(prices),
    perSource,
    tags: topCounts(tagCounts, listings.length, 25),
    tagCoverage: listings.length ? Math.round((withTags / listings.length) * 1000) / 10 : 0,
    keywords: topCounts(kwCounts, listings.length, 20),
    phrases: topCounts(phraseCounts, listings.length, 15, 2),
    colors: dictionaryCounts(listings, COLOR_DICT, textOf),
    patterns: dictionaryCounts(listings, PATTERN_DICT, textOf),
    materials: dictionaryCounts(listings, MATERIAL_DICT, textOf),
    sizesAndFit: dictionaryCounts(listings, SIZE_DICT, textOf),
    mostFavorited: listings
      .filter((l) => (l.favorites ?? 0) > 0)
      .sort((a, b) => (b.favorites ?? 0) - (a.favorites ?? 0))
      .slice(0, 8),
  };
}
