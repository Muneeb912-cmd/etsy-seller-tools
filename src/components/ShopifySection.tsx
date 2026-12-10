"use client";

import { useEffect, useState } from "react";
import type { BatchProduct } from "@/lib/listing-upload/batch";
import { folderFromFileUrl, toShopifyCsv } from "@/lib/shopify/convert";

/*
 * Copy the same batch to Shopify, two ways:
 *  - Download a Shopify product-import CSV (no keys needed; images need a public folder URL).
 *  - Create draft products directly through the Admin API (needs Shopify keys in .env.local).
 */

interface Status {
  configured: boolean;
  problem?: string;
  error?: string;
  mode?: string;
  store?: string;
  name?: string;
  currency?: string;
  locations?: { id: string; name: string }[];
  uploads?: { store: string; productId: string; shopifyId: string; createdAt: string }[];
}
interface Result {
  productId: string;
  status: "created" | "failed" | "skipped";
  adminUrl?: string;
  images: number;
  message?: string;
}

export function ShopifySection({ products, photoMap }: { products: BatchProduct[]; photoMap: Map<string, File> }) {
  const valid = products.filter((p) => p.errors.length === 0);
  const [status, setStatus] = useState<Status | null>(null);
  const [vendor, setVendor] = useState("");
  const [publish, setPublish] = useState<"draft" | "active">("draft");
  const [fileUrl, setFileUrl] = useState("");
  const [locationId, setLocationId] = useState("");
  const [force, setForce] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<Result[]>([]);

  useEffect(() => {
    void fetch("/api/shopify/status")
      .then((r) => r.json())
      .then((s: Status) => {
        setStatus(s);
        if (s.locations?.length) setLocationId(s.locations[0].id);
      });
  }, []);

  const imageBase = fileUrl.trim() ? folderFromFileUrl(fileUrl) : "";
  const sentBefore = (p: BatchProduct) => status?.uploads?.find((u) => u.store === status.store && u.productId === p.productId);

  function downloadCsv() {
    const csv = toShopifyCsv(valid, { vendor: vendor.trim(), status: publish, imageBaseUrl: imageBase || undefined });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = "shopify-products.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function sendToShopify() {
    setConfirming(false);
    setRunning(true);
    setResults([]);
    for (const p of valid) {
      const fd = new FormData();
      fd.set("product", JSON.stringify(p));
      fd.set("options", JSON.stringify({ vendor: vendor.trim(), status: publish, locationId: locationId || undefined }));
      if (force) fd.set("force", "1");
      for (const name of p.photos) {
        const f = photoMap.get(name);
        if (f) fd.append("photos", f, name);
      }
      let r: Result;
      try {
        const res = await fetch("/api/shopify/products", { method: "POST", body: fd, headers: { "x-trend-scout": "1" } });
        const d = await res.json();
        r = d.result ?? { productId: p.productId, status: "failed", images: 0, message: d.error ?? `HTTP ${res.status}` };
      } catch (err) {
        r = { productId: p.productId, status: "failed", images: 0, message: String(err) };
      }
      setResults((prev) => [...prev, r]);
    }
    setRunning(false);
  }

  const apiReady = Boolean(status?.configured && !status.error && vendor.trim() && valid.length > 0);

  return (
    <section className="card stack">
      <h2>5. Copy to Shopify</h2>
      <p className="sub">
        Converts the same batch into Shopify products: options Size and Color, one variant per row with its price, SKU and stock, the description as
        HTML, tags, and the photos in order. Uses the {valid.length} product{valid.length === 1 ? "" : "s"} above that passed the checks.
      </p>

      <div className="filters">
        <label className="field">
          Vendor (your brand)
          <input type="text" value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="e.g. your shop name" />
        </label>
        <label className="field">
          Status in Shopify
          <select value={publish} onChange={(e) => setPublish(e.target.value as "draft" | "active")}>
            <option value="draft">Draft (hidden until you publish)</option>
            <option value="active">Active (visible right away)</option>
          </select>
        </label>
      </div>

      <h3>Option A: download a Shopify import CSV (no keys needed)</h3>
      <p className="sub">
        Shopify only imports images from public links. Upload the batch&rsquo;s photos in Shopify admin → Content → Files, copy the link of any one of
        them and paste it here; the other file names are added to the same folder. Leave it empty to import without images.
      </p>
      <label className="field">
        Link to one uploaded photo (optional)
        <input type="text" value={fileUrl} onChange={(e) => setFileUrl(e.target.value)} placeholder="https://cdn.shopify.com/s/files/1/…/files/W01-1-product.jpg?v=…" />
      </label>
      {imageBase && <p className="sub">Images will load from <span className="code">{imageBase}</span>&lt;file name&gt;</p>}
      <button disabled={!vendor.trim() || valid.length === 0} onClick={downloadCsv} style={{ alignSelf: "flex-start" }}>
        Download Shopify CSV ({valid.length} products)
      </button>
      <p className="sub">Then in Shopify admin: Products → Import → choose the file. Import the first product on its own first to check it looks right.</p>

      <h3>Option B: create the products directly (needs Shopify keys)</h3>
      {!status && <p className="muted">Checking Shopify…</p>}
      {status && !status.configured && (
        <div className="banner">
          <strong>Shopify keys missing.</strong> {status.problem} Add them to <span className="code">.env.local</span> and restart <span className="code">npm run dev</span>.
        </div>
      )}
      {status?.configured && status.error && <div className="error-box">{status.error}</div>}
      {status?.configured && !status.error && (
        <>
          <p>
            Connected to <strong>{status.name}</strong> <span className="sub">({status.store}, {status.currency})</span>
          </p>
          <label className="field" style={{ alignSelf: "flex-start" }}>
            Stock location
            <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              {status.locations?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              <option value="">Don&rsquo;t set stock</option>
            </select>
          </label>
          <label className="chip" style={{ alignSelf: "flex-start" }}>
            <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} disabled={running} />
            Re-send products already created in Shopify (makes duplicates)
          </label>
          {valid.some(sentBefore) && !force && (
            <p className="sub">Already in Shopify, will be skipped: {valid.filter(sentBefore).map((p) => p.productId).join(", ")}</p>
          )}
          {!confirming ? (
            <button className="primary" disabled={!apiReady || running} onClick={() => setConfirming(true)} style={{ alignSelf: "flex-start" }}>
              {running ? `Sending ${results.length + 1} of ${valid.length}…` : `Create ${valid.length} ${publish} product${valid.length === 1 ? "" : "s"} in Shopify`}
            </button>
          ) : (
            <div className="banner stack">
              <span>
                This creates <strong>{valid.length} {publish === "draft" ? "draft" : "LIVE"} product{valid.length === 1 ? "" : "s"}</strong> in{" "}
                <strong>{status.name}</strong>: {valid.map((p) => p.productId).join(", ")}.
                {publish === "active" && " Active products are visible to customers immediately."}
              </span>
              <div className="row">
                <button className="primary" onClick={sendToShopify}>Yes, create them</button>
                <button onClick={() => setConfirming(false)}>Cancel</button>
              </div>
            </div>
          )}
        </>
      )}

      {results.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th>Result</th>
              <th className="num">Images</th>
              <th>Shopify</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r) => (
              <tr key={r.productId}>
                <td><strong>{r.productId}</strong></td>
                <td>
                  <span className="badge" style={{ borderColor: r.status === "created" ? "var(--good)" : r.status === "failed" ? "var(--critical)" : "var(--warning)" }}>{r.status}</span>
                  {r.message && <div className="sub">{r.message}</div>}
                </td>
                <td className="num">{r.images}</td>
                <td>{r.adminUrl ? <a href={r.adminUrl} target="_blank" rel="noreferrer">Open in Shopify</a> : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
