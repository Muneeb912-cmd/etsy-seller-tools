"use client";

import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from "react";
import { parseBatch, type BatchProduct } from "@/lib/listing-upload/batch";
import { ShopifySection } from "./ShopifySection";

/*
 * Bulk upload: pick a batch folder (CSV + photos) -> check every product against Etsy's rules ->
 * confirm categories and shop settings -> create DRAFT listings one at a time.
 * Nothing is published; the seller reviews and publishes drafts in Etsy.
 */

interface Option {
  id: number;
  label?: string;
  title?: string;
}
interface Settled<T> {
  items: T[];
  error?: string;
}
interface Account {
  configured: boolean;
  connected: boolean;
  redirectUri: string;
  scopes: string[];
  error?: string;
  shop?: { shopId: number; shopName: string; currency: string; url: string };
  shipping?: Settled<Option>;
  processing?: Settled<Option>;
  returns?: Settled<Option>;
}
interface TaxEntry {
  id: number;
  path: string;
}
interface TaxMatch {
  category: string;
  match?: TaxEntry;
  suggestions: TaxEntry[];
}
interface UploadLogEntry {
  shopId: number;
  productId: string;
  listingId: number;
  status: string;
  createdAt: string;
}
interface DraftResult {
  productId: string;
  status: "created" | "partial" | "failed" | "skipped";
  listingId?: number;
  editUrl?: string;
  photosUploaded: number;
  variationsSet: boolean;
  message?: string;
}

const WHO_MADE = [
  ["i_did", "I did"],
  ["collective", "A member of my shop"],
  ["someone_else", "Another company or person"],
] as const;
const WHEN_MADE = [
  ["made_to_order", "Made to order"],
  ["2020_2026", "2020 – 2026"],
  ["2010_2019", "2010 – 2019"],
  ["2007_2009", "2007 – 2009"],
  ["before_2007", "Before 2007"],
] as const;

const api = (url: string, init: RequestInit = {}) =>
  fetch(url, { ...init, headers: { "x-trend-scout": "1", ...(init.headers ?? {}) } });

const baseName = (f: File) => f.name.split("/").pop() ?? f.name;
const relPath = (f: File) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;

export function BulkUpload() {
  const [account, setAccount] = useState<Account | null>(null);
  const [flash, setFlash] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const [files, setFiles] = useState<File[]>([]);
  const [csvName, setCsvName] = useState("");
  const [csvText, setCsvText] = useState("");

  const [taxonomy, setTaxonomy] = useState<Record<string, TaxMatch>>({});
  const [taxChoice, setTaxChoice] = useState<Record<string, string>>({});
  const [taxError, setTaxError] = useState("");

  const [log, setLog] = useState<UploadLogEntry[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [force, setForce] = useState(false);

  const [whoMade, setWhoMade] = useState("");
  const [whenMade, setWhenMade] = useState("");
  const [shippingId, setShippingId] = useState("");
  const [processingId, setProcessingId] = useState("");
  const [returnId, setReturnId] = useState("");

  const [confirming, setConfirming] = useState(false);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<DraftResult[]>([]);

  const loadAccount = useCallback(async () => {
    const r = await fetch("/api/etsy/account");
    setAccount(await r.json());
  }, []);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("connected")) setFlash({ kind: "ok", text: "Etsy shop connected." });
    if (q.get("error")) setFlash({ kind: "error", text: q.get("error")! });
    if (q.size) window.history.replaceState(null, "", "/upload");
    void loadAccount();
    void fetch("/api/etsy/drafts")
      .then((r) => r.json())
      .then((d) => setLog(d.uploads ?? []));
  }, [loadAccount]);

  // ---------------------------------------------------------------- batch
  const csvFiles = useMemo(() => files.filter((f) => /\.csv$/i.test(f.name)), [files]);
  const photoMap = useMemo(() => {
    const m = new Map<string, File>();
    for (const f of files) {
      if (!/\.(jpe?g|png|gif|webp)$/i.test(f.name)) continue;
      const name = baseName(f);
      // Prefer a file inside a "photos" folder when the same name appears twice.
      if (!m.has(name) || /\/photos\//i.test(relPath(f))) m.set(name, f);
    }
    return m;
  }, [files]);

  const batch = useMemo(() => (csvText ? parseBatch(csvText, new Set(photoMap.keys())) : null), [csvText, photoMap]);
  const products = useMemo(() => batch?.products ?? [], [batch]);
  const shopId = account?.shop?.shopId;
  const uploadedBefore = useCallback(
    (p: BatchProduct) =>
      shopId ? [...log].reverse().find((e) => e.shopId === shopId && e.productId === p.productId && e.status !== "failed") : undefined,
    [log, shopId],
  );

  async function chooseCsv(file: File | undefined) {
    if (!file) return;
    setCsvName(relPath(file));
    setCsvText(await file.text());
    setResults([]);
    setConfirming(false);
  }

  async function onPick(e: ChangeEvent<HTMLInputElement>) {
    const list = Array.from(e.target.files ?? []);
    setFiles(list);
    setCsvText("");
    setCsvName("");
    setTaxonomy({});
    setTaxChoice({});
    const csvs = list.filter((f) => /\.csv$/i.test(f.name));
    if (csvs.length === 1) await chooseCsv(csvs[0]);
  }

  // Default selection: products with no errors that weren't uploaded before.
  useEffect(() => {
    setSelected(new Set(products.filter((p) => p.errors.length === 0 && !uploadedBefore(p)).map((p) => p.productId)));
  }, [products, uploadedBefore]);

  // Category matching (needs only the app keys, not a connected shop).
  useEffect(() => {
    const cats = [...new Set(products.map((p) => p.category).filter(Boolean))];
    if (cats.length === 0 || !account?.configured) return;
    setTaxError("");
    void api("/api/etsy/taxonomy", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ categories: cats }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.error) return setTaxError(d.error);
        const map: Record<string, TaxMatch> = {};
        const choice: Record<string, string> = {};
        for (const m of d.matches as TaxMatch[]) {
          map[m.category] = m;
          if (m.match) choice[m.category] = String(m.match.id);
        }
        setTaxonomy(map);
        setTaxChoice((prev) => ({ ...choice, ...prev }));
      })
      .catch((err) => setTaxError(String(err)));
  }, [products, account?.configured]);

  const categoryId = (p: BatchProduct) => {
    const n = Number(taxChoice[p.category]);
    return Number.isInteger(n) && n > 0 ? n : undefined;
  };

  // ---------------------------------------------------------------- upload
  const settingsReady = Boolean(account?.connected && shopId && whoMade && whenMade && shippingId && processingId);
  const toUpload = products.filter((p) => selected.has(p.productId));
  const blockers: string[] = [];
  if (!account?.connected) blockers.push("Connect your Etsy shop.");
  if (!whoMade || !whenMade) blockers.push("Answer who made the items and when.");
  if (!shippingId) blockers.push("Choose a shipping profile.");
  if (!processingId) blockers.push("Choose a processing profile.");
  if (toUpload.length === 0) blockers.push("Select at least one product.");
  const missingCat = toUpload.filter((p) => !categoryId(p));
  if (missingCat.length) blockers.push(`Choose an Etsy category for ${missingCat.map((p) => p.productId).join(", ")}.`);

  async function runUpload() {
    if (!settingsReady || !shopId) return;
    setRunning(true);
    setConfirming(false);
    setResults([]);
    const settings = {
      shopId,
      whoMade,
      whenMade,
      shippingProfileId: Number(shippingId),
      readinessStateId: Number(processingId),
      returnPolicyId: returnId ? Number(returnId) : undefined,
    };
    for (const p of toUpload) {
      const fd = new FormData();
      fd.set("product", JSON.stringify(p));
      fd.set("taxonomyId", String(categoryId(p)));
      fd.set("settings", JSON.stringify(settings));
      if (force) fd.set("force", "1");
      for (const name of p.photos) {
        const f = photoMap.get(name);
        if (f) fd.append("photos", f, name);
      }
      let result: DraftResult;
      try {
        const r = await api("/api/etsy/drafts", { method: "POST", body: fd });
        const d = await r.json();
        result = d.result ?? { productId: p.productId, status: "failed", photosUploaded: 0, variationsSet: false, message: d.error ?? `HTTP ${r.status}` };
      } catch (err) {
        result = { productId: p.productId, status: "failed", photosUploaded: 0, variationsSet: false, message: String(err) };
      }
      setResults((prev) => [...prev, result]);
      if (result.listingId && result.status !== "skipped") {
        setLog((prev) => [...prev, { shopId, productId: p.productId, listingId: result.listingId!, status: result.status, createdAt: new Date().toISOString() }]);
      }
    }
    setRunning(false);
  }

  async function disconnect() {
    await api("/api/etsy/disconnect", { method: "POST" });
    await loadAccount();
  }

  // ---------------------------------------------------------------- render
  const dirProps = { webkitdirectory: "", directory: "" } as Record<string, string>;
  const doneCount = results.filter((r) => r.status === "created").length;

  return (
    <div className="wrap stack">
      <header className="top">
        <div>
          <h1>Bulk upload to Etsy</h1>
          <p className="sub">Turn a batch folder (listings CSV + photos) into Etsy draft listings, and copy the same products to Shopify. Nothing goes live until you publish it.</p>
        </div>
        <a href="/">← Trend Scout research</a>
      </header>

      {flash && <div className={flash.kind === "error" ? "error-box" : "banner"} role="status">{flash.text}</div>}

      {/* 1. Connection */}
      <section className="card stack">
        <h2>1. Etsy shop</h2>
        {!account && <p className="muted">Checking…</p>}
        {account && !account.configured && (
          <div className="banner">
            <strong>Etsy keys missing.</strong> Add <span className="code">ETSY_KEYSTRING</span> and <span className="code">ETSY_SHARED_SECRET</span> to{" "}
            <span className="code">.env.local</span>, register <span className="code">{account.redirectUri}</span> as a callback URL on your Etsy app,
            then restart <span className="code">npm run dev</span>.
          </div>
        )}
        {account?.configured && !account.connected && (
          <div className="row">
            <a className="button primary" href="/api/etsy/connect">Connect Etsy shop</a>
            <span className="sub">
              Etsy will ask you to allow: create/edit listings, read listings, read shop info. Callback URL: <span className="code">{account.redirectUri}</span>
            </span>
          </div>
        )}
        {account?.connected && (
          <div className="row">
            {account.shop ? (
              <span>
                Connected to <strong>{account.shop.shopName}</strong> <span className="sub">(shop {account.shop.shopId}, {account.shop.currency})</span>
              </span>
            ) : (
              <span className="error-box">{account.error ?? "Connected, but the shop could not be loaded."}</span>
            )}
            <button className="small" onClick={disconnect}>Disconnect</button>
          </div>
        )}
      </section>

      {/* 2. Batch */}
      <section className="card stack">
        <h2>2. Batch folder</h2>
        <p className="sub">Choose the folder that holds the listings CSV and a photos folder, e.g. <span className="code">etsy-upload-batch3</span>.</p>
        <label className="field">
          Batch folder
          <input type="file" multiple onChange={onPick} {...dirProps} />
        </label>
        {files.length > 0 && csvFiles.length === 0 && <div className="error-box">No .csv file in that folder.</div>}
        {csvFiles.length > 1 && (
          <label className="field">
            Which CSV?
            <select value={csvName} onChange={(e) => chooseCsv(csvFiles.find((f) => relPath(f) === e.target.value))}>
              <option value="">Choose…</option>
              {csvFiles.map((f) => (
                <option key={relPath(f)} value={relPath(f)}>{relPath(f)}</option>
              ))}
            </select>
          </label>
        )}
        {batch?.errors.map((e) => <div key={e} className="error-box">{e}</div>)}
        {taxError && <div className="error-box">Category lookup failed: {taxError}</div>}

        {products.length > 0 && (
          <>
            <p className="sub">
              {csvName}: {products.length} products, {products.reduce((n, p) => n + p.variants.length, 0)} variants, {photoMap.size} photos found.
            </p>
            <div style={{ overflowX: "auto" }}>
              <table>
                <thead>
                  <tr>
                    <th>Upload</th>
                    <th>Product</th>
                    <th className="num">Variants</th>
                    <th className="num">Photos</th>
                    <th>Etsy category</th>
                    <th>Checks</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => {
                    const prior = uploadedBefore(p);
                    const tm = taxonomy[p.category];
                    const options = tm ? [...(tm.match ? [tm.match] : []), ...tm.suggestions] : [];
                    return (
                      <tr key={p.productId}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Upload ${p.productId}`}
                            disabled={p.errors.length > 0 || running}
                            checked={selected.has(p.productId)}
                            onChange={(e) =>
                              setSelected((s) => {
                                const n = new Set(s);
                                if (e.target.checked) n.add(p.productId);
                                else n.delete(p.productId);
                                return n;
                              })
                            }
                          />
                        </td>
                        <td className="title">
                          <strong>{p.productId}</strong> {p.title}
                          {prior && (
                            <div className="sub">
                              Already a draft (#{prior.listingId}, {prior.createdAt.slice(0, 10)})
                            </div>
                          )}
                        </td>
                        <td className="num">{p.variants.length}</td>
                        <td className="num">{p.photos.filter((n) => photoMap.has(n)).length}/{p.photos.length}</td>
                        <td>
                          <div className="sub">{p.category}</div>
                          {account?.configured && (
                            <select
                              aria-label={`Etsy category for ${p.productId}`}
                              value={taxChoice[p.category] ?? ""}
                              onChange={(e) => setTaxChoice((c) => ({ ...c, [p.category]: e.target.value }))}
                            >
                              <option value="">{tm ? (options.length ? "Choose a category…" : "No match, enter an ID below") : "Looking up…"}</option>
                              {options.map((o) => (
                                <option key={o.id} value={o.id}>
                                  {tm?.match?.id === o.id ? "✓ " : ""}
                                  {o.path}
                                </option>
                              ))}
                              {taxChoice[p.category] && !options.some((o) => String(o.id) === taxChoice[p.category]) && (
                                <option value={taxChoice[p.category]}>ID {taxChoice[p.category]}</option>
                              )}
                            </select>
                          )}
                          {account?.configured && tm && !tm.match && (
                            <input
                              type="number"
                              placeholder="or Etsy taxonomy ID"
                              aria-label={`Etsy taxonomy ID for ${p.productId}`}
                              style={{ width: 170, marginTop: 4 }}
                              onChange={(e) => setTaxChoice((c) => ({ ...c, [p.category]: e.target.value }))}
                            />
                          )}
                        </td>
                        <td>
                          {p.errors.length === 0 && p.warnings.length === 0 && <span className="muted">OK</span>}
                          {p.errors.map((e) => (
                            <div key={e} style={{ color: "var(--critical)" }}>{e}</div>
                          ))}
                          {p.warnings.map((w) => (
                            <div key={w} className="sub">{w}</div>
                          ))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="sub">A category is only pre-selected when it matches Etsy&rsquo;s name exactly. Check the others, because the category decides where buyers find the item.</p>
          </>
        )}
      </section>

      {/* 3. Settings */}
      <section className="card stack">
        <h2>3. Listing details for this batch</h2>
        <div className="filters">
          <label className="field">
            Who made it?
            <select value={whoMade} onChange={(e) => setWhoMade(e.target.value)}>
              <option value="">Choose…</option>
              {WHO_MADE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="field">
            When was it made?
            <select value={whenMade} onChange={(e) => setWhenMade(e.target.value)}>
              <option value="">Choose…</option>
              {WHEN_MADE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="field">
            Shipping profile
            <select value={shippingId} onChange={(e) => setShippingId(e.target.value)} disabled={!account?.connected}>
              <option value="">Choose…</option>
              {account?.shipping?.items.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
            </select>
          </label>
          <label className="field">
            Processing profile
            <select value={processingId} onChange={(e) => setProcessingId(e.target.value)} disabled={!account?.connected}>
              <option value="">Choose…</option>
              {account?.processing?.items.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <label className="field">
            Return policy (optional)
            <select value={returnId} onChange={(e) => setReturnId(e.target.value)} disabled={!account?.connected}>
              <option value="">Shop default</option>
              {account?.returns?.items.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
        </div>
        {[account?.shipping, account?.processing, account?.returns].map((s, i) =>
          s?.error ? <div key={i} className="error-box">{s.error}</div> : null,
        )}
        {account?.connected && account.shipping && account.shipping.items.length === 0 && !account.shipping.error && (
          <p className="sub">No shipping profiles yet. Create one in Etsy (Settings → Delivery settings), then reload this page.</p>
        )}
        {account?.connected && account.processing && account.processing.items.length === 0 && !account.processing.error && (
          <p className="sub">No processing profiles yet. Create one in Etsy&rsquo;s listing editor or delivery settings, then reload this page.</p>
        )}
        <p className="sub">
          Answer &ldquo;who made it&rdquo; truthfully: Etsy uses it to decide whether items can be sold as handmade. If your photos are AI-generated, check Etsy&rsquo;s
          current photo and disclosure rules, and add at least one real photo of the actual item before publishing.
        </p>
      </section>

      {/* 4. Upload */}
      <section className="card stack">
        <h2>4. Create drafts</h2>
        <label className="chip" style={{ alignSelf: "flex-start" }}>
          <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} disabled={running} />
          Re-create products that were already uploaded (makes duplicates)
        </label>
        {blockers.length > 0 && products.length > 0 && (
          <ul className="sub" style={{ margin: 0 }}>
            {blockers.map((b) => <li key={b}>{b}</li>)}
          </ul>
        )}
        {!confirming ? (
          <button className="primary" disabled={blockers.length > 0 || running} onClick={() => setConfirming(true)} style={{ alignSelf: "flex-start" }}>
            {running ? `Uploading ${results.length + 1} of ${toUpload.length}…` : `Create ${toUpload.length} draft listing${toUpload.length === 1 ? "" : "s"}`}
          </button>
        ) : (
          <div className="banner stack">
            <span>
              This creates <strong>{toUpload.length} draft listing{toUpload.length === 1 ? "" : "s"}</strong> in <strong>{account?.shop?.shopName}</strong>:{" "}
              {toUpload.map((p) => p.productId).join(", ")}. Drafts are not visible to buyers.
            </span>
            <div className="row">
              <button className="primary" onClick={runUpload}>Yes, create drafts</button>
              <button onClick={() => setConfirming(false)}>Cancel</button>
            </div>
          </div>
        )}

        {results.length > 0 && (
          <>
            <p className="sub">
              {running ? "Working…" : `Done: ${doneCount} created, ${results.filter((r) => r.status === "partial").length} need attention, ${results.filter((r) => r.status === "failed").length} failed, ${results.filter((r) => r.status === "skipped").length} skipped.`}
            </p>
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Result</th>
                  <th className="num">Photos</th>
                  <th>Variations</th>
                  <th>Draft</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.productId}>
                    <td><strong>{r.productId}</strong></td>
                    <td>
                      <span className="badge" style={{ borderColor: r.status === "created" ? "var(--good)" : r.status === "failed" ? "var(--critical)" : "var(--warning)" }}>
                        {r.status}
                      </span>
                      {r.message && <div className="sub">{r.message}</div>}
                    </td>
                    <td className="num">{r.status === "skipped" ? "–" : r.photosUploaded}</td>
                    <td>{r.status === "skipped" ? "–" : r.variationsSet ? "set" : "not set"}</td>
                    <td>{r.editUrl ? <a href={r.editUrl} target="_blank" rel="noreferrer">Open in Etsy</a> : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      {products.length > 0 && <ShopifySection products={products} photoMap={photoMap} />}
    </div>
  );
}
