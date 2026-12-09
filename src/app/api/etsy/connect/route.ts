import { cookies } from "next/headers";
import { buildAuthorizeUrl, createState, createVerifier, etsyKeysConfigured } from "@/lib/etsy/auth";

export const dynamic = "force-dynamic";

/** Starts Etsy sign-in: remembers a one-time state + PKCE verifier, then sends the browser to Etsy. */
export async function GET(req: Request) {
  if (!etsyKeysConfigured()) {
    return Response.redirect(new URL("/upload?error=" + encodeURIComponent("Add ETSY_KEYSTRING and ETSY_SHARED_SECRET to .env.local first."), req.url), 303);
  }
  const state = createState();
  const verifier = createVerifier();
  const jar = await cookies();
  const opts = { httpOnly: true, sameSite: "lax" as const, path: "/api/etsy", maxAge: 600 };
  jar.set("etsy_oauth_state", state, opts);
  jar.set("etsy_oauth_verifier", verifier, opts);
  return Response.redirect(buildAuthorizeUrl(state, verifier), 303);
}
