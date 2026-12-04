import { describe, expect, it } from "vitest";
import { toCsv } from "../src/lib/csv";
import { parseSearchParams } from "../src/lib/validate";

describe("toCsv", () => {
  it("escapes quotes, commas and newlines", () => {
    const csv = toCsv([
      { source: "etsy", id: "1", title: 'Say "hi", friend\nnew', url: "", price: 9.5, currency: "USD", tags: ["a", "b"] },
    ]);
    expect(csv).toContain('"Say ""hi"", friend\nnew"');
    expect(csv).toContain("a; b");
  });
  it("neutralizes spreadsheet formulas in text cells but leaves numbers alone", () => {
    const csv = toCsv([
      { source: "ebay", id: "2", title: '=HYPERLINK("http://x")', url: "", price: 12, currency: "USD", tags: [] },
    ]);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv.split("\r\n")[1]).toContain(",12,");
  });
});

describe("parseSearchParams", () => {
  const ok = { query: " swim  suit ", sources: ["ebay", "bogus", "ebay"], limit: 5000, sort: "price-nope" };
  it("normalizes and clamps", () => {
    const r = parseSearchParams(ok);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.params.query).toBe("swim suit");
      expect(r.params.sources).toEqual(["ebay"]);
      expect(r.params.limit).toBe(200);
      expect(r.params.sort).toBe("best");
    }
  });
  it("rejects bad input", () => {
    expect(parseSearchParams(null).ok).toBe(false);
    expect(parseSearchParams({ ...ok, query: "x" }).ok).toBe(false);
    expect(parseSearchParams({ ...ok, sources: [] }).ok).toBe(false);
    expect(parseSearchParams({ ...ok, minPrice: 50, maxPrice: 10 }).ok).toBe(false);
    expect(parseSearchParams({ ...ok, minPrice: -1 }).ok).toBe(false);
  });
});
