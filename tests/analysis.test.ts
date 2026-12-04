import { describe, expect, it } from "vitest";
import { analyze, histogram, priceStats, quantile } from "../src/lib/analysis";
import type { Listing } from "../src/lib/types";

const mk = (over: Partial<Listing>): Listing => ({
  source: "etsy",
  id: Math.random().toString(36),
  title: "t",
  url: "",
  price: 10,
  currency: "USD",
  tags: [],
  ...over,
});

describe("quantile / priceStats", () => {
  it("interpolates percentiles", () => {
    expect(quantile([10, 20, 30, 40], 0.5)).toBe(25);
    expect(quantile([5], 0.9)).toBe(5);
  });
  it("computes the summary", () => {
    const s = priceStats([10, 20, 30, 40, 50])!;
    expect(s).toMatchObject({ min: 10, median: 30, max: 50, mean: 30, p25: 20, p75: 40 });
  });
  it("returns null for no data", () => {
    expect(priceStats([])).toBeNull();
  });
});

describe("histogram", () => {
  it("keeps every value and marks the last bin open when outliers fold in", () => {
    const values = [...Array.from({ length: 40 }, (_, i) => 20 + i), 900];
    const bins = histogram(values);
    expect(bins.reduce((a, b) => a + b.count, 0)).toBe(values.length);
    expect(bins[bins.length - 1].open).toBe(true);
  });
  it("handles identical prices", () => {
    const bins = histogram([25, 25, 25]);
    expect(bins).toHaveLength(1);
    expect(bins[0].count).toBe(3);
  });
});

describe("analyze", () => {
  const listings = [
    mk({ title: "Oversized Black Cotton Hoodie Floral", tags: ["Hoodie", "black hoodie"], price: 30 }),
    mk({ title: "Black fleece hoodie plus size", tags: ["hoodie", "plus size"], price: 40, favorites: 5 }),
    mk({ title: "Navy linen shirt, xl", tags: [], price: 50, favorites: 90 }),
    mk({ title: "Gray hoodie", tags: ["hoodie"], price: 20, currency: "GBP" }),
    mk({ title: "No price hoodie", price: null }),
  ];
  const a = analyze(listings, "hoodie");

  it("uses only the dominant currency and reports exclusions", () => {
    expect(a.currency).toBe("USD");
    expect(a.excludedOtherCurrency).toBe(1);
    expect(a.excludedNoPrice).toBe(1);
    expect(a.price?.median).toBe(40);
  });
  it("counts tags once per listing, case-insensitively", () => {
    const hoodie = a.tags.find((t) => t.term === "hoodie")!;
    expect(hoodie.count).toBe(3);
    expect(a.tagCoverage).toBe(60);
  });
  it("skips the search term itself in title keywords", () => {
    expect(a.keywords.find((k) => k.term === "hoodie")).toBeUndefined();
    expect(a.keywords.find((k) => k.term === "black")?.count).toBe(2);
  });
  it("detects colors, materials, patterns and sizes/fit", () => {
    expect(a.colors.find((c) => c.term === "black")?.count).toBe(2);
    expect(a.colors.find((c) => c.term === "gray")?.count).toBe(1);
    expect(a.materials.find((c) => c.term === "cotton")?.count).toBe(1);
    expect(a.patterns.find((c) => c.term === "floral")?.count).toBe(1);
    // One listing mentions it in both title and tags: still counted once.
    expect(a.sizesAndFit.find((c) => c.term === "plus size")?.count).toBe(1);
    expect(a.sizesAndFit.find((c) => c.term === "oversized")?.count).toBe(1);
    expect(a.sizesAndFit.find((c) => c.term === "xl")?.count).toBe(1);
  });
  it("drops size as a lone keyword but keeps it inside the phrase plus size", () => {
    const r = analyze(
      [mk({ title: "Black plus size hoodie" }), mk({ title: "Navy plus size hoodie" })],
      "hoodie",
    );
    expect(r.keywords.find((k) => k.term === "size")).toBeUndefined();
    expect(r.phrases.find((p) => p.term === "plus size")?.count).toBe(2);
  });
  it("does not match a color inside another word", () => {
    const r = analyze([mk({ title: "Redwood cabin hoodie" })], "hoodie");
    expect(r.colors.find((c) => c.term === "red")).toBeUndefined();
  });
  it("ranks most favorited", () => {
    expect(a.mostFavorited.map((l) => l.favorites)).toEqual([90, 5]);
  });
  it("copes with an empty result set", () => {
    const e = analyze([], "x");
    expect(e.price).toBeNull();
    expect(e.listingCount).toBe(0);
    expect(e.histogram).toEqual([]);
  });
});
