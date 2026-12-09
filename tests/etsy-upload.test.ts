import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildAuthorizeUrl, challengeFor, exchangeCode } from "../src/lib/etsy/auth";
import { draftForm } from "../src/lib/etsy/api";
import { parseSettings } from "../src/lib/etsy/bulk";
import { checkSameOrigin } from "../src/lib/etsy/guard";
import { flattenTaxonomy, matchCategory } from "../src/lib/etsy/taxonomy";

beforeEach(() => {
  process.env.ETSY_KEYSTRING = "key";
  process.env.ETSY_SHARED_SECRET = "shh";
  delete process.env.ETSY_REDIRECT_URI;
});
afterEach(() => vi.unstubAllGlobals());

describe("Etsy OAuth", () => {
  it("computes the PKCE S256 challenge (RFC 7636 appendix B vector)", () => {
    expect(challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("builds the authorize URL with scopes, state and PKCE", () => {
    const u = new URL(buildAuthorizeUrl("st8", "verifier"));
    expect(u.origin + u.pathname).toBe("https://www.etsy.com/oauth/connect");
    expect(u.searchParams.get("client_id")).toBe("key");
    expect(u.searchParams.get("redirect_uri")).toBe("http://localhost:3100/api/etsy/callback");
    expect(u.searchParams.get("scope")).toBe("listings_w listings_r shops_r");
    expect(u.searchParams.get("state")).toBe("st8");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("code_challenge")).toBe(challengeFor("verifier"));
  });

  it("exchanges the code as a form post and reads the user id from the token", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ access_token: "123.abc", refresh_token: "123.ref", expires_in: 3600 }), { status: 200 });
    });
    const t = await exchangeCode("the-code", "the-verifier");
    expect(calls[0].url).toBe("https://openapi.etsy.com/v3/public/oauth/token");
    const form = new URLSearchParams(String(calls[0].init.body));
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("the-code");
    expect(form.get("code_verifier")).toBe("the-verifier");
    expect(form.get("client_id")).toBe("key");
    expect(t.userId).toBe("123");
    expect(t.expiresAt).toBeGreaterThan(Date.now());
  });

  it("surfaces Etsy's error message when the exchange fails", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "invalid_grant", error_description: "code expired" }), { status: 400 }));
    await expect(exchangeCode("c", "v")).rejects.toThrow(/HTTP 400: code expired/);
  });
});

describe("createDraftListing form", () => {
  it("sends required fields, physical type, and comma-separated tags/materials", () => {
    const f = draftForm({
      title: "T",
      description: "D",
      price: 28,
      quantity: 10,
      taxonomyId: 1234,
      whoMade: "someone_else",
      whenMade: "made_to_order",
      shippingProfileId: 5,
      readinessStateId: 6,
      tags: ["a b", "c"],
      materials: ["nylon"],
    });
    expect(Object.fromEntries(f)).toEqual({
      title: "T",
      description: "D",
      price: "28.00",
      quantity: "10",
      taxonomy_id: "1234",
      who_made: "someone_else",
      when_made: "made_to_order",
      is_supply: "false",
      type: "physical",
      shipping_profile_id: "5",
      readiness_state_id: "6",
      tags: "a b,c",
      materials: "nylon",
    });
  });
});

describe("upload settings", () => {
  const ok = { shopId: 1, whoMade: "i_did", whenMade: "made_to_order", shippingProfileId: 2, readinessStateId: 3 };
  it("accepts a complete settings object", () => {
    expect(parseSettings(ok).ok).toBe(true);
  });
  it("requires the seller to answer who/when made and pick profiles", () => {
    expect(parseSettings({ ...ok, whoMade: "" })).toEqual({ ok: false, error: "Choose who made the items." });
    expect(parseSettings({ ...ok, whenMade: "1850" })).toEqual({ ok: false, error: "Choose when the items were made." });
    expect(parseSettings({ ...ok, shippingProfileId: 0 })).toEqual({ ok: false, error: "Choose a shipping profile." });
    expect(parseSettings({ ...ok, readinessStateId: "x" })).toEqual({ ok: false, error: "Choose a processing profile." });
  });
});

describe("same-origin guard", () => {
  const req = (h: Record<string, string>) => new Request("http://localhost:3100/api/etsy/drafts", { method: "POST", headers: h });
  it("allows this app's own page", () => {
    expect(checkSameOrigin(req({ origin: "http://localhost:3100", host: "localhost:3100", "x-trend-scout": "1" }))).toBeNull();
  });
  it("refuses other sites and requests without the custom header", () => {
    expect(checkSameOrigin(req({ origin: "https://evil.example", host: "localhost:3100", "x-trend-scout": "1" }))).toMatch(/Cross-site/);
    expect(checkSameOrigin(req({ origin: "http://localhost:3100", host: "localhost:3100" }))).toMatch(/x-trend-scout/);
    expect(checkSameOrigin(req({ host: "localhost:3100", "x-trend-scout": "1" }))).toMatch(/Missing/);
  });
});

describe("taxonomy matching", () => {
  const tree = flattenTaxonomy([
    {
      id: 1,
      name: "Clothing",
      children: [
        {
          id: 2,
          name: "Women’s Clothing",
          children: [{ id: 3, name: "Sweaters", children: [{ id: 4, name: "Pullover Sweaters" }, { id: 5, name: "Cardigans" }] }],
        },
        { id: 6, name: "Gender-Neutral Kids' Clothing", children: [{ id: 7, name: "Vests" }] },
      ],
    },
  ]);

  it("flattens the tree with full paths", () => {
    expect(tree.find((e) => e.id === 4)?.path).toBe("Clothing > Women’s Clothing > Sweaters > Pullover Sweaters");
  });
  it("matches when the sheet path equals the end of an Etsy path (curly quotes ignored)", () => {
    expect(matchCategory("Women's Clothing > Sweaters > Pullover Sweaters", tree).match?.id).toBe(4);
    expect(matchCategory("Gender-Neutral Kids' Clothing > Vests", tree).match?.id).toBe(7);
  });
  it("only suggests (never auto-picks) when names differ", () => {
    const m = matchCategory("Women's Clothing > Sweaters > Pullovers", tree);
    expect(m.match).toBeUndefined();
    expect(m.suggestions[0].id).toBe(4);
  });
});
