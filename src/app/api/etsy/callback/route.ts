import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { exchangeCode, saveTokens } from "@/lib/etsy/auth";

export const dynamic = "force-dynamic";

/** Etsy redirects here after the seller approves (or declines) access. */
export async function GET(req: NextRequest) {
  const back = (q: string) => Response.redirect(new URL(`/upload?${q}`, req.url), 303);
  const jar = await cookies();
  const expectedState = jar.get("etsy_oauth_state")?.value;
  const verifier = jar.get("etsy_oauth_verifier")?.value;
  jar.delete("etsy_oauth_state");
  jar.delete("etsy_oauth_verifier");

  const params = req.nextUrl.searchParams;
  const error = params.get("error");
  if (error) return back("error=" + encodeURIComponent(`Etsy said: ${params.get("error_description") || error}`));

  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state || !expectedState || !verifier || state !== expectedState) {
    return back("error=" + encodeURIComponent("Sign-in link expired or didn't match. Please press Connect again."));
  }

  try {
    await saveTokens(await exchangeCode(code, verifier));
  } catch (err) {
    return back("error=" + encodeURIComponent(err instanceof Error ? err.message : "Etsy sign-in failed."));
  }
  return back("connected=1");
}
