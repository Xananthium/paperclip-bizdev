/** `discoverContacts` — turning a crawl into contact rows.
 *
 * Pure over a `CrawlResult`, so this needs no mocks at all. It pins the
 * rules that decide who ends up in the database: which addresses are
 * dropped, how a title is recognised, and the ordering the send path relies
 * on (`sendableContact` takes the first row, so ordering here IS the choice
 * of who gets emailed).
 */
import { describe, expect, it } from "vitest";
import { discoverContacts, GENERIC_LOCALPARTS, isGenericLocalpart } from "@/crawler/contacts";
import type { CrawlResult } from "@/crawler/fetch";

function crawl(over: Partial<CrawlResult> = {}): CrawlResult {
  return { pagesVisited: [], mailtos: [], failures: 0, ...over };
}

function mailto(email: string, context: string, sourceUrl = "https://example.edu/staff") {
  return { email, context, sourceUrl };
}

describe("discoverContacts — mailto extraction", () => {
  it("extracts a contact and marks it found (verbatim from the page)", () => {
    const out = discoverContacts(
      crawl({ mailtos: [mailto("jsmith@example.edu", "Jane Smith - Athletic Director")] }),
    );
    expect(out).toHaveLength(1);
    expect(out[0].email).toBe("jsmith@example.edu");
    expect(out[0].emailConfidence).toBe("found");
    expect(out[0].sourceUrl).toBe("https://example.edu/staff");
  });

  it("recognises an allowlisted title from surrounding text", () => {
    const out = discoverContacts(
      crawl({ mailtos: [mailto("c@example.edu", "Pat Lee, Esports Head Coach")] }),
    );
    expect(out[0].title).toBe("Esports Coach");
  });

  it("leaves title null when nothing on the allowlist matches", () => {
    const out = discoverContacts(
      crawl({ mailtos: [mailto("c@example.edu", "Pat Lee, Groundskeeper")] }),
    );
    expect(out[0].title).toBeNull();
  });

  it("guesses a name from a dotted localpart when context has none", () => {
    const out = discoverContacts(crawl({ mailtos: [mailto("jane.smith@example.edu", "email us")] }));
    expect(out[0].name).toBe("Jane Smith");
  });

  it("takes the name from an athletics staff URL when context has none", () => {
    // The real Earlham case: goearlham.com yielded johnsni@earlham.edu with
    // no usable surrounding text, but the URL says who it is.
    const out = discoverContacts(
      crawl({
        mailtos: [
          mailto("johnsni@earlham.edu", "Email", "https://goearlham.com/staff-directory/nick-johnson/67"),
        ],
      }),
    );
    expect(out[0].name).toBe("Nick Johnson");
  });

  it("never turns a section slug into a person's name", () => {
    for (const url of [
      "https://goearlham.com/staff-directory",
      "https://goearlham.com/sports/mens-basketball",
      "https://goearlham.com/coaching-staff/index",
    ]) {
      const out = discoverContacts(crawl({ mailtos: [mailto("x@earlham.edu", "Email", url)] }));
      expect(out[0].name).toBeNull();
    }
  });

  it("prefers a name from context over the URL slug", () => {
    const out = discoverContacts(
      crawl({
        mailtos: [
          mailto("x@earlham.edu", "Jane Doe, Athletic Director", "https://goearlham.com/staff-directory/nick-johnson/67"),
        ],
      }),
    );
    expect(out[0].name).toBe("Jane Doe");
  });

  it("drops every generic inbox", () => {
    const out = discoverContacts(
      crawl({
        mailtos: [...GENERIC_LOCALPARTS].slice(0, 8).map((lp) => mailto(`${lp}@example.edu`, "x")),
      }),
    );
    expect(out).toHaveLength(0);
  });

  it("dedupes one address seen twice, keeping the titled sighting", () => {
    const out = discoverContacts(
      crawl({
        mailtos: [
          mailto("c@example.edu", "no title here"),
          mailto("c@example.edu", "Pat Lee, Athletic Director"),
        ],
      }),
    );
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe("Athletic Director");
  });
});

describe("discoverContacts — obfuscated emails", () => {
  const page = (url: string, text: string) => ({ url, title: "t", text });

  it("reads obfuscated addresses on a directory-looking page", () => {
    const out = discoverContacts(
      crawl({
        pagesVisited: [page("https://example.edu/staff-directory", "reach pat [at] example.edu")],
      }),
    );
    expect(out.map((c) => c.email)).toContain("pat@example.edu");
  });

  it("ignores the same text on a page that does not look like a directory", () => {
    const out = discoverContacts(
      crawl({ pagesVisited: [page("https://example.edu/news/2026", "pat [at] example.edu")] }),
    );
    expect(out).toHaveLength(0);
  });
});

describe("discoverContacts — ordering is the send-path choice", () => {
  it("puts titled contacts first, because sendableContact takes the first row", () => {
    const out = discoverContacts(
      crawl({
        mailtos: [
          mailto("nobody@example.edu", "just an address"),
          mailto("coach@example.edu", "Sam Ray, Esports Director"),
        ],
      }),
    );
    expect(out[0].email).toBe("coach@example.edu");
  });
});

describe("isGenericLocalpart — shared inboxes never reach the send path", () => {
  it.each([
    "admissions", "info", "athletics", "licensing", "mtickets",
    "ath-humanresources", "kidsclub", "footballtickets", "hockeycamp",
    "mgoblue.mail", "info.athletics",
  ])("treats %s@ as a shared inbox", (lp) => {
    expect(isGenericLocalpart(lp)).toBe(true);
  });

  it.each([
    // Real U-M staff local parts recovered from mgoblue.com, plus names the
    // patterns must not swallow.
    "adamdunn", "eheinric", "vanmetre", "twywrot", "sancho",
    "tickett", "campos", "camposj", "kidwell",
  ])("keeps %s@ — that is a person", (lp) => {
    expect(isGenericLocalpart(lp)).toBe(false);
  });

  it("is case-insensitive", () => {
    expect(isGenericLocalpart("Athletics")).toBe(true);
  });
});

describe("programme inboxes and page furniture are not people", () => {
  it.each([
    ["esports", "the most on-topic-looking address in the system, still shared"],
    ["gaming", "programme inbox"],
    ["club", "programme inbox"],
    ["more", "a 'Read more' link that resolved to a mailto"],
    ["read", "page furniture"],
    ["apply", "call to action"],
    ["click", "page furniture"],
    ["join", "call to action"],
  ])("blocks %s@ (%s)", (lp) => {
    expect(isGenericLocalpart(lp)).toBe(true);
  });

  it.each(["moreno", "reade", "clicker", "joiner", "gaminger", "teamer"])(
    "still allows the real surname %s@",
    (lp) => {
      expect(isGenericLocalpart(lp)).toBe(false);
    },
  );
});
