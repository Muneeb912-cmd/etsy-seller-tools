import { describe, expect, it } from "vitest";
import { parseCsv } from "../src/lib/listing-upload/csv-parse";
import {
  COLOR_PROPERTY_ID,
  SIZE_PROPERTY_ID,
  buildInventoryBody,
  cleanVariationValue,
  listingTotals,
  parseBatch,
  productFromJson,
  propertiesFor,
} from "../src/lib/listing-upload/batch";

const HEADER = "product_id,title,description,tags,materials,price,quantity,size,color,sku,photos,category";

function csv(rows: string[]): string {
  return "﻿" + [HEADER, ...rows].join("\r\n") + "\r\n";
}

const first =
  'K05,"Kids Quilted Vest, Warm Layer","Line one\nLine ""two""","kids vest, quilted vest","nylon, polyester fill",28.00,3,S (4-5Y),Black,K05-S-BLA,K05-1-product.jpg; K05-2-model.jpg,Kids > Vests';

describe("parseCsv", () => {
  it("handles BOM, quotes, escaped quotes, embedded newlines and CRLF", () => {
    const rows = parseCsv(csv([first]));
    expect(rows).toHaveLength(2);
    expect(rows[0][0]).toBe("product_id");
    expect(rows[1][1]).toBe("Kids Quilted Vest, Warm Layer");
    expect(rows[1][2]).toBe('Line one\nLine "two"');
    expect(rows[1]).toHaveLength(12);
  });
  it("skips blank lines and handles a missing trailing newline", () => {
    expect(parseCsv("a,b\n\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("parseBatch", () => {
  const text = csv([
    first,
    "K05,,,,,28.00,2,M (6-7Y),Black,K05-M-BLA,,",
    "K05,,,,,30.00,4,S (4-5Y),Navy,K05-S-NAV,,",
    "K05,,,,,30.00,1,M (6-7Y),Navy,K05-M-NAV,,",
  ]);

  it("groups variants under the product and reads listing fields from the first row", () => {
    const { products, errors } = parseBatch(text, new Set(["K05-1-product.jpg", "K05-2-model.jpg"]));
    expect(errors).toEqual([]);
    expect(products).toHaveLength(1);
    const p = products[0];
    expect(p.title).toBe("Kids Quilted Vest, Warm Layer");
    expect(p.tags).toEqual(["kids vest", "quilted vest"]);
    expect(p.materials).toEqual(["nylon", "polyester fill"]);
    expect(p.photos).toEqual(["K05-1-product.jpg", "K05-2-model.jpg"]);
    expect(p.variants).toHaveLength(4);
    expect(p.errors).toEqual([]);
  });

  it("strips parentheses from variation values (Etsy rejects them) and warns", () => {
    const p = parseBatch(text).products[0];
    expect(p.variants[0].size).toBe("S 4-5Y");
    expect(p.warnings.join(" ")).toMatch(/Removed/);
  });

  it("reports photos that are listed but missing from the folder", () => {
    const p = parseBatch(text, new Set(["K05-1-product.jpg"])).products[0];
    expect(p.errors.join(" ")).toMatch(/K05-2-model\.jpg/);
  });

  it("flags Etsy rule violations", () => {
    const bad = csv([
      `X01,${"T".repeat(141)},desc,"${Array.from({ length: 14 }, (_, i) => `tag${i}`).join(", ")}, this tag is far too long, bad#tag","wool-blend",0,1.5,S,Red,,a.jpg,Cat`,
      "X01,,,,,10,1,S,Red,,,",
    ]);
    const e = parseBatch(bad).products[0].errors.join(" | ");
    expect(e).toMatch(/141 characters/);
    expect(e).toMatch(/tags; Etsy allows 13/);
    expect(e).toMatch(/over 20 characters/);
    expect(e).toMatch(/bad#tag/);
    expect(e).toMatch(/wool-blend/);
    expect(e).toMatch(/not a positive number/);
    expect(e).toMatch(/whole number/);
    expect(e).toMatch(/duplicate size\/color/);
  });

  it("allows : % & + only once in a title", () => {
    const p = parseBatch(csv(["X02,A: b: c,desc,,,10,1,S,Red,,a.jpg,Cat"])).products[0];
    expect(p.errors.join(" ")).toMatch(/":" more than once/);
  });

  it("rejects a file without the required columns", () => {
    expect(parseBatch("product_id,title\nA,B").errors[0]).toMatch(/missing column/);
  });

  it("round-trips through productFromJson with the same checks", () => {
    const p = parseBatch(text).products[0];
    const again = productFromJson(JSON.parse(JSON.stringify(p)), new Set(p.photos));
    expect(again?.variants).toEqual(p.variants);
    expect(again?.errors).toEqual([]);
    expect(productFromJson({ productId: "A", variants: [] })).toBeNull();
  });
});

describe("inventory", () => {
  const p = parseBatch(
    csv([
      first,
      "K05,,,,,28.00,2,M (6-7Y),Black,K05-M-BLA,,",
      "K05,,,,,30.00,4,S (4-5Y),Navy,K05-S-NAV,,",
      "K05,,,,,30.00,1,M (6-7Y),Navy,K05-M-NAV,,",
    ]),
  ).products[0];

  it("works out which properties each field varies on", () => {
    expect(propertiesFor(p.variants, "price")).toEqual([COLOR_PROPERTY_ID]);
    expect(propertiesFor(p.variants, "quantity")).toEqual([SIZE_PROPERTY_ID, COLOR_PROPERTY_ID]);
    const sameSizePrice = p.variants.map((v) => ({ ...v, price: v.size.startsWith("S") ? 10 : 12 }));
    expect(propertiesFor(sameSizePrice, "price")).toEqual([SIZE_PROPERTY_ID]);
    expect(propertiesFor(p.variants.map((v) => ({ ...v, price: 5 })), "price")).toEqual([]);
  });

  it("builds an updateListingInventory body with custom size/color properties", () => {
    const body = buildInventoryBody(p, 777);
    expect(body.products).toHaveLength(4);
    expect(body.products[0].property_values).toEqual([
      { property_id: 513, value_ids: [], property_name: "Size", values: ["S 4-5Y"] },
      { property_id: 514, value_ids: [], property_name: "Color", values: ["Black"] },
    ]);
    expect(body.products[0].offerings[0]).toEqual({ price: 28, quantity: 3, is_enabled: true, readiness_state_id: 777 });
    expect(body.sku_on_property).toEqual([SIZE_PROPERTY_ID, COLOR_PROPERTY_ID]);
    expect(body.readiness_state_on_property).toEqual([]);
  });

  it("uses the lowest price and total stock for the draft itself", () => {
    expect(listingTotals(p)).toEqual({ price: 28, quantity: 10 });
  });

  it("cleanVariationValue collapses spaces", () => {
    expect(cleanVariationValue("XL (10-11Y) ")).toBe("XL 10-11Y");
  });
});
