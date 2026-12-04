"use client";

import { useMemo, useState } from "react";
import type { Listing } from "@/lib/types";
import { money, safeUrl } from "./format";

type SortKey = "default" | "priceAsc" | "priceDesc" | "favorites";
const PAGE = 50;

export function ListingsTable({ listings }: { listings: Listing[] }) {
  const [sort, setSort] = useState<SortKey>("default");
  const [shown, setShown] = useState(PAGE);

  const rows = useMemo(() => {
    const r = [...listings];
    if (sort === "priceAsc") r.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
    if (sort === "priceDesc") r.sort((a, b) => (b.price ?? -Infinity) - (a.price ?? -Infinity));
    if (sort === "favorites") r.sort((a, b) => (b.favorites ?? -1) - (a.favorites ?? -1));
    return r;
  }, [listings, sort]);

  const hasFavorites = listings.some((l) => l.favorites !== undefined);

  return (
    <section className="card" aria-label="Listings">
      <div className="chart-head row" style={{ justifyContent: "space-between" }}>
        <div>
          <h2>Listings</h2>
          <p className="sub">
            {listings.length} fetched. Click a title to open it on the marketplace.
          </p>
        </div>
      </div>
      <div style={{ overflowX: "auto" }}>
        <table>
          <thead>
            <tr>
              <th />
              <th>Title and tags</th>
              <th>Source</th>
              <th className="num">
                <button
                  className={`sortbtn ${sort === "priceAsc" || sort === "priceDesc" ? "active" : ""}`}
                  onClick={() => setSort(sort === "priceAsc" ? "priceDesc" : "priceAsc")}
                  aria-label="Sort by price"
                >
                  Price {sort === "priceAsc" ? "↑" : sort === "priceDesc" ? "↓" : ""}
                </button>
              </th>
              {hasFavorites ? (
                <th className="num">
                  <button
                    className={`sortbtn ${sort === "favorites" ? "active" : ""}`}
                    onClick={() => setSort(sort === "favorites" ? "default" : "favorites")}
                    aria-label="Sort by favorites"
                  >
                    Favorites {sort === "favorites" ? "↓" : ""}
                  </button>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).map((l) => {
              const href = safeUrl(l.url);
              const img = safeUrl(l.imageUrl);
              return (
                <tr key={`${l.source}-${l.id}`}>
                  <td style={{ width: 56 }}>
                    {img ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img className="thumb" src={img} alt="" loading="lazy" referrerPolicy="no-referrer" />
                    ) : (
                      <div className="thumb empty" aria-hidden="true" />
                    )}
                  </td>
                  <td className="title">
                    {href ? (
                      <a href={href} target="_blank" rel="noopener noreferrer">
                        {l.title}
                      </a>
                    ) : (
                      <span>{l.title}</span>
                    )}
                    {l.tags.length > 0 ? (
                      <div className="pills">
                        {l.tags.slice(0, 5).map((t) => (
                          <span key={t} className="pill">
                            {t}
                          </span>
                        ))}
                        {l.tags.length > 5 ? <span className="pill">+{l.tags.length - 5}</span> : null}
                      </div>
                    ) : null}
                  </td>
                  <td>
                    <span className={`badge ${l.source === "demo" ? "demo" : ""}`}>{l.source}</span>
                  </td>
                  <td className="num">{money(l.price, l.currency)}</td>
                  {hasFavorites ? <td className="num">{l.favorites ?? "–"}</td> : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {shown < rows.length ? (
        <div style={{ marginTop: 12 }}>
          <button onClick={() => setShown((n) => n + PAGE)}>
            Show {Math.min(PAGE, rows.length - shown)} more
          </button>
        </div>
      ) : null}
    </section>
  );
}
