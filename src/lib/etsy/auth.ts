import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ApiError, extractApiMessage, readJson } from "../connectors/util";

/*
 * Etsy OAuth 2.0 (authorization code + PKCE), per the Open API v3 spec:
 *   authorize: https://www.etsy.com/oauth/connect
 *   token:     https://openapi.etsy.com/v3/public/oauth/token
 * Every API request also needs `x-api-key: <keystring>:<shared secret>`.
 *
 * Tokens are stored in data/etsy-auth.json (git-ignored, owner read/write only). The access
 * token lasts about an hour and is refreshed automatically with the refresh token.
 */

export const AUTHORIZE_URL = "https://www.etsy.com/oauth/connect";
export const TOKEN_URL = "https://openapi.etsy.com/v3/public/oauth/token";
export const API_BASE = "https://openapi.etsy.com/v3/application";
/** listings_w: create drafts. listings_r: read them back. shops_r: shop, shipping and processing profiles. */
export const SCOPES = ["listings_w", "listings_r", "shops_r"];

const TOKEN_FILE = path.join(process.cwd(), "data", "etsy-auth.json");
const REFRESH_EARLY_MS = 2 * 60 * 1000;

export function etsyKeysConfigured(): boolean {
  return Boolean(process.env.ETSY_KEYSTRING?.trim() && process.env.ETSY_SHARED_SECRET?.trim());
}

export function apiKeyHeader(): string {
  return `${process.env.ETSY_KEYSTRING!.trim()}:${process.env.ETSY_SHARED_SECRET!.trim()}`;
}

/** The callback URL must match one registered on the Etsy app exactly. */
export function redirectUri(): string {
  return process.env.ETSY_REDIRECT_URI?.trim() || "http://localhost:3100/api/etsy/callback";
}

// ---------------------------------------------------------------------------
// PKCE
// ---------------------------------------------------------------------------

const base64url = (buf: Buffer) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function createVerifier(): string {
  return base64url(randomBytes(32));
}

export function challengeFor(verifier: string): string {
  return base64url(createHash("sha256").update(verifier).digest());
}

export function createState(): string {
  return base64url(randomBytes(16));
}

export function buildAuthorizeUrl(state: string, verifier: string): string {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", process.env.ETSY_KEYSTRING!.trim());
  url.searchParams.set("redirect_uri", redirectUri());
  url.searchParams.set("scope", SCOPES.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challengeFor(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  /** epoch ms */
  expiresAt: number;
  /** Etsy prefixes access tokens with the numeric user id ("12345.abc..."). */
  userId: string;
  scopes: string[];
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
}

async function requestToken(form: Record<string, string>): Promise<StoredTokens> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(form).toString(),
  });
  const body = (await readJson(res)) as TokenResponse | null;
  if (!res.ok || !body?.access_token || !body.refresh_token) {
    const detail = extractApiMessage(body);
    throw new ApiError(`Etsy sign-in failed (HTTP ${res.status}${detail ? `: ${detail}` : ""}).`, res.status);
  }
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
    userId: body.access_token.split(".")[0],
    scopes: SCOPES,
  };
}

export function exchangeCode(code: string, verifier: string): Promise<StoredTokens> {
  return requestToken({
    grant_type: "authorization_code",
    client_id: process.env.ETSY_KEYSTRING!.trim(),
    redirect_uri: redirectUri(),
    code,
    code_verifier: verifier,
  });
}

export function refreshTokens(refreshToken: string): Promise<StoredTokens> {
  return requestToken({
    grant_type: "refresh_token",
    client_id: process.env.ETSY_KEYSTRING!.trim(),
    refresh_token: refreshToken,
  });
}

export async function saveTokens(t: StoredTokens): Promise<void> {
  await mkdir(path.dirname(TOKEN_FILE), { recursive: true });
  await writeFile(TOKEN_FILE, JSON.stringify(t, null, 2), { encoding: "utf8", mode: 0o600 });
  await chmod(TOKEN_FILE, 0o600);
}

export async function loadTokens(): Promise<StoredTokens | null> {
  try {
    const t = JSON.parse(await readFile(TOKEN_FILE, "utf8")) as StoredTokens;
    return t?.accessToken && t.refreshToken ? t : null;
  } catch {
    return null;
  }
}

export async function clearTokens(): Promise<void> {
  await rm(TOKEN_FILE, { force: true });
}

let refreshing: Promise<StoredTokens> | null = null;

/** A usable access token, refreshing it first if it is about to expire. Null when not connected. */
export async function getAccessToken(): Promise<StoredTokens | null> {
  const t = await loadTokens();
  if (!t) return null;
  if (t.expiresAt - Date.now() > REFRESH_EARLY_MS) return t;
  refreshing ??= refreshTokens(t.refreshToken)
    .then(async (fresh) => {
      await saveTokens(fresh);
      return fresh;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}
