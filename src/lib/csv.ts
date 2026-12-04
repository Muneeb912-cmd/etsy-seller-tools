import type { Listing } from "./types";

const COLUMNS = [
  "source",
  "id",
  "title",
  "price",
  "currency",
  "url",
  "favorites",
  "views",
  "tags",
  "condition",
  "seller",
  "category",
  "created",
] as const;

/**
 * Titles and tags come from strangers on the internet and the file will be opened in
 * Excel/Sheets, so text cells that start with a formula character get a leading quote.
 */
function cell(value: string | number | undefined | null, isText: boolean): string {
  if (value === undefined || value === null) return "";
  let s = String(value);
  if (isText && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(listings: Listing[]): string {
  const rows = listings.map((l) =>
    [
      cell(l.source, true),
      cell(l.id, true),
      cell(l.title, true),
      cell(l.price, false),
      cell(l.currency, true),
      cell(l.url, true),
      cell(l.favorites, false),
      cell(l.views, false),
      cell(l.tags.join("; "), true),
      cell(l.condition, true),
      cell(l.sellerName, true),
      cell(l.category, true),
      cell(l.createdAt, true),
    ].join(","),
  );
  return [COLUMNS.join(","), ...rows].join("\r\n") + "\r\n";
}
