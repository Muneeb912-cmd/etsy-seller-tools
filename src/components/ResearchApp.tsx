"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Analysis } from "@/lib/analysis";
import type { BoardSummary } from "@/lib/boards";
import { toCsv } from "@/lib/csv";
import type { SearchParams, SortMode, SourceId, SourceResult, SourceStatus } from "@/lib/types";
import { BarChart, PriceHistogram } from "./Charts";
import { ListingsTable } from "./ListingsTable";
import { SetupGuide } from "./SetupGuide";
import { money, whole } from "./format";

interface ResultState {
  params: SearchParams;
  results: Pick<SourceResult, "source" | "status" | "message" | "listings" | "totalMatches">[];
  analysis: Analysis;
  fetchedAt: string;
  cached: boolean;
  /** Set when this view was loaded from a saved snapshot (stats only, no listing rows). */
  fromBoard?: BoardSummary;
}

const SUGGESTIONS = ["swimsuit", "winter coat", "oversized hoodie", "cargo pants", "linen shirt", "puffer jacket"];
const LABELS: Record<SourceId, string> = { ebay: "eBay", etsy: "Etsy", demo: "Demo data" };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Request failed (HTTP ${res.status})`);
  return data;
}

export function ResearchApp() {
  const [statuses, setStatuses] = useState<SourceStatus[] | null>(null);
  const [query, setQuery] = useState("");
  const [sources, setSources] = useState<Set<SourceId>>(new Set());
  const [limit, setLimit] = useState(100);
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [sort, setSort] = useState<SortMode>("best");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ResultState | null>(null);
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  }, []);

  const loadBoards = useCallback(async () => {
    try {
      setBoards((await api<{ boards: BoardSummary[] }>("/api/boards")).boards);
    } catch {
      /* saved research is optional; ignore */
    }
  }, []);

  useEffect(() => {
    api<{ sources: SourceStatus[] }>("/api/status")
      .then(({ sources: s }) => {
        setStatuses(s);
        const real = s.filter((x) => x.configured && x.id !== "demo").map((x) => x.id);
        setSources(new Set(real.length ? real : (["demo"] as SourceId[])));
      })
      .catch(() => setError("Could not reach the app server."));
    loadBoards();
  }, [loadBoards]);

  const toggleSource = (id: SourceId) =>
    setSources((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const noRealSources = statuses !== null && !statuses.some((s) => s.configured && s.id !== "demo");

  const runSearch = useCallback(
    async (opts: { refresh?: boolean; q?: string } = {}) => {
      const q = (opts.q ?? query).trim();
      setLoading(true);
      setError(null);
      try {
        const data = await api<Omit<ResultState, "fromBoard">>("/api/search", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            query: q,
            sources: [...sources],
            limit,
            minPrice: minPrice.trim() === "" ? undefined : Number(minPrice),
            maxPrice: maxPrice.trim() === "" ? undefined : Number(maxPrice),
            sort,
            refresh: opts.refresh,
          }),
        });
        setResult(data);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Search failed.");
      } finally {
        setLoading(false);
      }
    },
    [query, sources, limit, minPrice, maxPrice, sort],
  );

  const listings = useMemo(() => result?.results.flatMap((r) => r.listings) ?? [], [result]);

  const exportCsv = () => {
    if (!result || listings.length === 0) return;
    const blob = new Blob([toCsv(listings)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    const slug = result.params.query.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    a.href = URL.createObjectURL(blob);
    a.download = `etsy-seller-tools-${slug || "search"}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const saveResearch = async () => {
    if (!result) return;
    try {
      await api("/api/boards", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: result.params.query,
          params: result.params,
          analysis: result.analysis,
          sourceNotes: result.results.map(({ source, status, message }) => ({ source, status, message })),
        }),
      });
      await loadBoards();
      flash("Saved (stats only, not the listings).");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    }
  };

  const openBoard = async (id: string) => {
    try {
      const { board } = await api<{
        board: BoardSummary & { params: SearchParams; analysis: Analysis; sourceNotes: ResultState["results"] };
      }>(`/api/boards/${id}`);
      setQuery(board.params.query);
      setSources(new Set(board.params.sources));
      setLimit(board.params.limit);
      setMinPrice(board.params.minPrice?.toString() ?? "");
      setMaxPrice(board.params.maxPrice?.toString() ?? "");
      setSort(board.params.sort);
      setError(null);
      setResult({
        params: board.params,
        results: board.sourceNotes.map((n) => ({ ...n, listings: [] })),
        analysis: board.analysis,
        fetchedAt: board.createdAt,
        cached: false,
        fromBoard: board,
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open that saved research.");
    }
  };

  const removeBoard = async (id: string) => {
    if (confirmDelete !== id) {
      setConfirmDelete(id);
      return;
    }
    setConfirmDelete(null);
    try {
      await api(`/api/boards/${id}`, { method: "DELETE" });
      await loadBoards();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete.");
    }
  };

  const a = result?.analysis;
  const hasDemo = result?.results.some((r) => r.source === "demo") ?? false;
  const canSearch = query.trim().length >= 2 && sources.size > 0 && !loading;

  return (
    <div className="wrap stack">
      <header className="top">
        <div>
          <h1>Etsy Seller Tools</h1>
          <p className="sub">
            See what competitors charge, how they tag and title listings, and which colors and sizes show up, before
            you post your own.
          </p>
        </div>
        <a href="/upload">Bulk upload to Etsy →</a>
      </header>

      <form
        className="card search-grid"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSearch) runSearch();
        }}
      >
        <div className="query-row">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="What are you researching? e.g. women's swimsuit"
            aria-label="Search text"
            autoFocus
          />
          <button type="submit" className="primary" disabled={!canSearch}>
            {loading ? "Researching…" : "Research"}
          </button>
        </div>

        <div className="row" aria-label="Example searches">
          <span className="sub">Try:</span>
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              className="suggest"
              onClick={() => {
                setQuery(s);
                if (sources.size > 0 && !loading) runSearch({ q: s });
              }}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="chips" role="group" aria-label="Sources">
          {(statuses ?? []).map((s) => {
            const on = sources.has(s.id);
            return (
              <label
                key={s.id}
                className={`chip ${on ? "on" : ""} ${!s.configured ? "disabled" : ""}`}
                title={s.setupHint}
              >
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!s.configured}
                  onChange={() => toggleSource(s.id)}
                />
                {s.label}
                <span className="sub">{s.configured ? (s.id === "demo" ? "sample only" : "connected") : "needs keys"}</span>
              </label>
            );
          })}
        </div>

        <div className="filters">
          <label className="field">
            Listings per source
            <select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
              {[50, 100, 150, 200].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Min price
            <input type="number" min={0} value={minPrice} onChange={(e) => setMinPrice(e.target.value)} placeholder="any" />
          </label>
          <label className="field">
            Max price
            <input type="number" min={0} value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} placeholder="any" />
          </label>
          <label className="field">
            Order
            <select value={sort} onChange={(e) => setSort(e.target.value as SortMode)}>
              <option value="best">Best match</option>
              <option value="newest">Newest</option>
              <option value="priceLow">Price, low to high</option>
              <option value="priceHigh">Price, high to low</option>
            </select>
          </label>
        </div>
      </form>

      {noRealSources && !result ? (
        <div className="banner" role="note">
          <strong>No marketplace keys yet.</strong>
          Demo data is selected so you can explore the layout. Open &ldquo;Connect real marketplace data&rdquo; below
          to get real numbers.
        </div>
      ) : null}

      {error ? (
        <div className="error-box" role="alert">
          {error}
        </div>
      ) : null}

      {result && a ? (
        <div className={`stack ${loading ? "dim" : ""}`} aria-busy={loading}>
          {hasDemo ? (
            <div className="banner" role="note">
              <strong>Demo data.</strong>
              These listings are synthetic, generated to preview the dashboard. They are not real market numbers.
            </div>
          ) : null}

          {result.fromBoard ? (
            <div className="banner" role="note" style={{ borderColor: "var(--baseline)" }}>
              <strong>Saved snapshot from {new Date(result.fromBoard.createdAt).toLocaleDateString()}.</strong>
              Stats only; individual listings aren&rsquo;t stored. Press Research to fetch fresh ones.
            </div>
          ) : null}

          <div className="row" style={{ justifyContent: "space-between" }}>
            <div>
              <h2 style={{ fontSize: 20 }}>&ldquo;{result.params.query}&rdquo;</h2>
              <p className="sub">
                {result.fromBoard ? "Saved" : "Fetched"} {new Date(result.fetchedAt).toLocaleString()}
                {result.cached ? " (reused a search from the last 10 minutes)" : ""}
              </p>
            </div>
            <div className="row">
              <a
                href={`https://trends.google.com/trends/explore?q=${encodeURIComponent(result.params.query)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Check seasonality on Google Trends ↗
              </a>
              {!result.fromBoard ? (
                <>
                  {result.cached ? (
                    <button className="small" onClick={() => runSearch({ refresh: true })} disabled={loading}>
                      Refresh
                    </button>
                  ) : null}
                  <button className="small" onClick={exportCsv} disabled={listings.length === 0}>
                    Export CSV
                  </button>
                  <button className="small" onClick={saveResearch}>
                    Save research
                  </button>
                </>
              ) : null}
            </div>
          </div>

          <div className="stack" aria-label="Source status" style={{ gap: 8 }}>
            {result.results.map((r) => (
              <div key={r.source} className={`status ${r.status}`}>
                <span className="icon" aria-hidden="true">
                  {r.status === "ok" ? "✓" : r.status === "error" ? "!" : "–"}
                </span>
                <div>
                  <strong>{LABELS[r.source]}</strong>{" "}
                  {r.status === "ok"
                    ? `${r.listings.length ? `${r.listings.length} listings fetched` : "connected"}${
                        r.totalMatches ? `, ${r.totalMatches.toLocaleString()} matches in total` : ""
                      }`
                    : r.status === "error"
                      ? "failed"
                      : "not connected"}
                  {r.message ? <div className="sub">{r.message}</div> : null}
                </div>
              </div>
            ))}
          </div>

          {a.listingCount === 0 ? (
            <div className="card empty">
              No listings came back, so there is nothing to analyze. Check the source messages above, or try broader
              search text.
            </div>
          ) : (
            <>
              <div className="tiles">
                <div className="card tile">
                  <div className="label">Listings analyzed</div>
                  <div className="value">{a.listingCount.toLocaleString()}</div>
                  <div className="note">
                    {a.perSource.map((s) => `${LABELS[s.source]} ${s.count}`).join(" · ")}
                  </div>
                </div>
                <div className="card tile">
                  <div className="label">Median price</div>
                  <div className="value">{money(a.price?.median, a.currency)}</div>
                  <div className="note">
                    {a.perSource.length > 1
                      ? a.perSource.map((s) => `${LABELS[s.source]} ${money(s.median, a.currency)}`).join(" · ")
                      : "Half of listings charge less than this"}
                  </div>
                </div>
                <div className="card tile">
                  <div className="label">Middle half of prices</div>
                  <div className="value">
                    {whole(a.price?.p25, a.currency)}–{whole(a.price?.p75, a.currency)}
                  </div>
                  <div className="note">A safe competitive band to price inside</div>
                </div>
                <div className="card tile">
                  <div className="label">Premium end (top 10%)</div>
                  <div className="value">{whole(a.price?.p90, a.currency)}+</div>
                  <div className="note">
                    Range {whole(a.price?.min, a.currency)} to {whole(a.price?.max, a.currency)}
                  </div>
                </div>
              </div>
              {a.excludedOtherCurrency > 0 || a.excludedNoPrice > 0 ? (
                <p className="sub">
                  Price stats leave out{" "}
                  {[
                    a.excludedOtherCurrency > 0 ? `${a.excludedOtherCurrency} listings in another currency` : "",
                    a.excludedNoPrice > 0 ? `${a.excludedNoPrice} without a price` : "",
                  ]
                    .filter(Boolean)
                    .join(" and ")}
                  .
                </p>
              ) : null}

              <div className="charts">
                <PriceHistogram bins={a.histogram} currency={a.currency} total={a.price ? a.listingCount - a.excludedNoPrice - a.excludedOtherCurrency : 0} />
                <BarChart
                  title="Title keywords"
                  subtitle="Words competitors put in titles, beyond your search text."
                  rows={a.keywords}
                />
                <BarChart
                  title="Seller tags"
                  subtitle={
                    a.tagCoverage > 0
                      ? `Most-used tags (${a.tagCoverage}% of listings have tags; Etsy only).`
                      : "Tags come from Etsy. Connect Etsy to see them."
                  }
                  rows={a.tags}
                  emptyText="No tags in these results. eBay doesn't expose seller tags."
                />
                <BarChart title="Two-word phrases" subtitle="Phrases that repeat across titles." rows={a.phrases} emptyText="No phrase appears in more than one title." />
                <BarChart title="Colors" subtitle="Mentioned in titles or tags." rows={a.colors} />
                <BarChart title="Sizes and fit" subtitle="From titles and tags; marketplaces don't return size data in search." rows={a.sizesAndFit} />
                <BarChart title="Materials" rows={a.materials} />
                <BarChart title="Patterns and prints" rows={a.patterns} />
              </div>

              {a.mostFavorited.length > 0 ? (
                <BarChart
                  title="Most favorited listings"
                  subtitle="A rough popularity signal (Etsy favorites)."
                  unit="favorites"
                  rows={a.mostFavorited.map((l) => ({
                    term: l.title.length > 48 ? `${l.title.slice(0, 47)}…` : l.title,
                    count: l.favorites ?? 0,
                    pct: Math.round(((l.favorites ?? 0) / Math.max(1, a.listingCount)) * 1000) / 10,
                  }))}
                />
              ) : null}

              {listings.length > 0 ? <ListingsTable listings={listings} /> : null}
            </>
          )}
        </div>
      ) : null}

      <section className="card" aria-label="Saved research">
        <div className="chart-head">
          <h2>Saved research</h2>
          <p className="sub">Search settings and summary stats only. Listings are never stored.</p>
        </div>
        {boards.length === 0 ? (
          <p className="empty">Nothing saved yet. Run a search and press Save research.</p>
        ) : (
          <div className="boards">
            {boards.map((b) => (
              <div key={b.id} className="board">
                <div>
                  <strong>{b.name}</strong>{" "}
                  {b.sources.includes("demo") ? <span className="badge demo">demo</span> : null}
                  <div className="sub">
                    {new Date(b.createdAt).toLocaleDateString()} · {b.listingCount} listings · median{" "}
                    {money(b.medianPrice, b.currency)} · {b.sources.map((s) => LABELS[s]).join(", ")}
                  </div>
                </div>
                <div className="row">
                  <button className="small" onClick={() => openBoard(b.id)}>
                    Open
                  </button>
                  <button className="small" onClick={() => removeBoard(b.id)} onBlur={() => setConfirmDelete(null)}>
                    {confirmDelete === b.id ? "Confirm delete" : "Delete"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <SetupGuide />
      {toast ? (
        <div className="toast" role="status">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
