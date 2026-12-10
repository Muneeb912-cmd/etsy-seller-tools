/*
 * Once Etsy is connected, this local app can write to the seller's shop. Any website open in the
 * same browser could try to POST to http://localhost:3100, so state-changing routes require:
 *  - an Origin header matching this app's own origin, and
 *  - the custom `x-trend-scout` header, which a cross-site page can't send without a CORS
 *    preflight that this app never approves.
 */
export function checkSameOrigin(req: Request): string | null {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (!origin || !host) return "Missing Origin/Host header.";
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return "Bad Origin header.";
  }
  if (originHost !== host) return "Cross-site request refused.";
  if (req.headers.get("x-trend-scout") !== "1") return "Missing x-trend-scout header.";
  return null;
}

export const refused = (reason: string) => Response.json({ error: reason }, { status: 403 });
