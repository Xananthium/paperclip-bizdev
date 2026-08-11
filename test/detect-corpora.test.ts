/** Detection corpora (audit root-cause fix): signals may opt in to matching
 * link hrefs, JSON-LD, head/transport facts and the title — because builder
 * fingerprints and marketplace links never appear in visible body text.
 *
 * THE LOAD-BEARING INVARIANT: a signal with no `scope` sees ONLY visible
 * text. The esports pack declares no scopes anywhere, so its detection is
 * byte-identical — pinned by the first test. */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({ db: {}, sql: {} }));

import { buildCorpora, matchSignal, expandYearTokens } from "@/pipeline/steps/detect-signals";

function page(over: Record<string, unknown> = {}) {
  return {
    id: "p1",
    domain: "sams.example",
    url: "https://sams.example/",
    urlHash: "x",
    statusCode: 200,
    title: "Sam's Woodworks",
    textContent: "Handmade furniture in Pittsburgh. Call for a free estimate.",
    links: [] as { url: string; label: string }[],
    mailtos: [],
    jsonLd: [] as unknown[],
    meta: null as Record<string, unknown> | null,
    fetchedAt: new Date(),
    ...over,
  } as never;
}

describe("scope-less signals see only visible text (esports invariant)", () => {
  it("does not match a URL that exists only in links[]", () => {
    const corpora = buildCorpora(
      page({ links: [{ url: "https://www.etsy.com/shop/samswood", label: "Shop" }] }),
    );
    const hit = matchSignal({ regexes: ["etsy\\.com/shop/"] }, corpora);
    expect(hit).toBeNull();
  });

  it("still matches visible text exactly as before", () => {
    const hit = matchSignal({ keywords: ["call for a free estimate"] }, buildCorpora(page()));
    expect(hit?.scope).toBe("text");
    expect(hit?.match).toContain("Call for a free estimate");
  });
});

describe("opt-in scopes", () => {
  it("links scope matches an etsy shop href", () => {
    const corpora = buildCorpora(
      page({ links: [{ url: "https://www.etsy.com/shop/samswood", label: "Shop" }] }),
    );
    const hit = matchSignal({ regexes: ["etsy\\.com/shop/"], scope: ["text", "links"] }, corpora);
    expect(hit?.scope).toBe("links");
  });

  it("meta scope matches generator and http-only final_url fact lines", () => {
    const corpora = buildCorpora(
      page({
        meta: {
          generator: "Wix.com Website Builder",
          assetHosts: ["static.wixstatic.com"],
          finalUrl: "http://sams.example/",
          fetchMs: 4200,
        },
      }),
    );
    expect(matchSignal({ regexes: ["generator=[^\\n]*wix"], scope: ["meta"] }, corpora)?.scope).toBe("meta");
    expect(matchSignal({ regexes: ["assethost=[^\\n]*wixstatic"], scope: ["meta"] }, corpora)).toBeTruthy();
    expect(matchSignal({ regexes: ["final_url=http://"], scope: ["meta"] }, corpora)).toBeTruthy();
    expect(matchSignal({ regexes: ["fetch_ms_bucket=slow"], scope: ["meta"] }, corpora)).toBeTruthy();
  });

  it("meta corpus is empty for legacy rows (meta NULL) — no crash, no match", () => {
    const corpora = buildCorpora(page({ meta: null }));
    expect(corpora.meta).toBe("");
    expect(matchSignal({ regexes: ["generator="], scope: ["meta"] }, corpora)).toBeNull();
  });

  it("title scope matches parked-domain titles", () => {
    const corpora = buildCorpora(page({ title: "sams.example is for sale" }));
    expect(matchSignal({ keywords: ["is for sale"], scope: ["title"] }, corpora)?.scope).toBe("title");
  });
});

describe("{{PAST_YEARS:n}} token", () => {
  const NOW = new Date("2026-08-11T00:00:00Z");

  it("matches a stale year but not a fresh one", () => {
    const source = "(copyright|©)\\s*{{PAST_YEARS:2}}";
    const re = new RegExp(expandYearTokens(source, NOW), "i");
    expect(re.test("Copyright 2024")).toBe(true);
    expect(re.test("Copyright 2019")).toBe(true);
    expect(re.test("Copyright 2025")).toBe(false);
    expect(re.test("Copyright 2026")).toBe(false);
  });

  it("leaves token-free sources untouched and never matches when the window is empty", () => {
    expect(expandYearTokens("plain\\d+", NOW)).toBe("plain\\d+");
    const never = new RegExp(expandYearTokens("{{PAST_YEARS:99}}", NOW));
    expect(never.test("2010")).toBe(false);
  });
});
