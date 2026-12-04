export type SourceId = "ebay" | "etsy" | "demo";
export type SortMode = "best" | "newest" | "priceLow" | "priceHigh";

export const SOURCE_IDS: SourceId[] = ["ebay", "etsy", "demo"];
export const SORT_MODES: SortMode[] = ["best", "newest", "priceLow", "priceHigh"];

/** One competitor listing, normalized across marketplaces. */
export interface Listing {
  source: SourceId;
  id: string;
  title: string;
  url: string;
  imageUrl?: string;
  price: number | null;
  currency: string;
  /** Seller-chosen tags. Etsy provides these; eBay does not. */
  tags: string[];
  description?: string;
  /** Demand signals: only some marketplaces expose them. */
  favorites?: number;
  views?: number;
  condition?: string;
  sellerName?: string;
  sellerFeedbackPct?: number;
  category?: string;
  createdAt?: string;
}

export interface SearchParams {
  query: string;
  sources: SourceId[];
  /** Listings to fetch per source (10..200). */
  limit: number;
  minPrice?: number;
  maxPrice?: number;
  sort: SortMode;
}

export interface SourceResult {
  source: SourceId;
  status: "ok" | "error" | "unconfigured";
  listings: Listing[];
  totalMatches?: number;
  /** Human-readable explanation for error / unconfigured / demo notes. */
  message?: string;
}

export interface SourceStatus {
  id: SourceId;
  label: string;
  configured: boolean;
  setupHint: string;
}

export interface Connector {
  id: SourceId;
  label: string;
  setupHint: string;
  isConfigured(): boolean;
  search(params: SearchParams): Promise<SourceResult>;
}
