import { describe, it, expect } from "vitest";
import { normalizeSponsorName, sponsorHost } from "../src/discovery/sponsors";
import { discoverContacts, isGenericLocalpart } from "../src/crawler/contacts";
import { computeScore } from "../src/scoring/engine";
import type { CrawlResult } from "../src/crawler/fetch";

describe("sponsor identity", () => {
  it("treats the same company written two ways as one account", () => {
    expect(normalizeSponsorName("Domino's Pizza, Inc.")).toBe(normalizeSponsorName("Dominos Pizza"));
    expect(normalizeSponsorName("Sherwin Williams")).toBe(normalizeSponsorName("SHERWIN-WILLIAMS"));
  });

  it("keeps genuinely different companies apart", () => {
    expect(normalizeSponsorName("Apex Motorsports")).not.toBe(normalizeSponsorName("Apex Roofing"));
  });

  it("uses the host as the identity key, ignoring www and path", () => {
    expect(sponsorHost("https://www.pepsi.com/careers")).toBe("pepsi.com");
    expect(sponsorHost(null)).toBeNull();
    expect(sponsorHost("not a url")).toBeNull();
  });
});

describe("company inbox rules", () => {
  it("still blocks marketing@ and events@ at a school", () => {
    expect(isGenericLocalpart("marketing")).toBe(true);
    expect(isGenericLocalpart("events")).toBe(true);
    expect(isGenericLocalpart("marketing", "college")).toBe(true);
  });

  it("allows them at a company, where they are the way in", () => {
    // Often the only address a regional brand publishes, and read by the
    // person who owns the activation budget.
    expect(isGenericLocalpart("marketing", "company")).toBe(false);
    expect(isGenericLocalpart("events", "company")).toBe(false);
    expect(isGenericLocalpart("sponsorship", "company")).toBe(false);
  });

  it("does not open the floodgates at a company", () => {
    expect(isGenericLocalpart("noreply", "company")).toBe(true);
    expect(isGenericLocalpart("webmaster", "company")).toBe(true);
    expect(isGenericLocalpart("more", "company")).toBe(true);
  });
});

function crawlWith(context: string, email: string, url: string): CrawlResult {
  return {
    pagesVisited: [{ url, title: "Team", text: context }],
    mailtos: [{ email, context, sourceUrl: url }],
    failures: 0,
  };
}

describe("sponsor titles", () => {
  const crawl = crawlWith(
    "Dana Whitfield – Sponsorship Manager dwhitfield@apexmotors.example",
    "dwhitfield@apexmotors.example",
    "https://apexmotors.example/team",
  );

  it("is invisible to the school allowlist", () => {
    // The point of the separate list: without it, the one person at the
    // sponsor worth writing to is stored with no title at all.
    expect(discoverContacts(crawl)[0].title).toBeNull();
  });

  it("is recognised for a company", () => {
    expect(discoverContacts(crawl, "company")[0].title).toBe("Sponsorship Manager");
  });

  it("does not change what a school sees", () => {
    const school = crawlWith(
      "Pat Nunez, Athletic Director pnunez@example.edu",
      "pnunez@example.edu",
      "https://example.edu/staff",
    );
    expect(discoverContacts(school, "college")[0].title).toBe("Athletic Director");
  });
});

describe("scoring a sponsor", () => {
  const base = {
    now: new Date("2026-07-29T12:00:00Z"),
    demandHits: [],
    engagement: { replies: [] },
    relationship: { wonDeal: null, futureClosedLostDeal: null },
    risk: { latestFeedback: null, staleOutreachNoReply: false, onlyInferredContacts: false },
    eligibility: {
      suppressed: false,
      onlyInvalidEmailContacts: false,
      hasActiveDuplicateDeal: false,
    },
  };

  function fit(schoolType: "college" | "library" | "company", withDecisionTitle: number) {
    return computeScore({
      ...base,
      fit: {
        schoolType,
        schoolState: "IL",
        territoryStates: undefined,
        contactsTotal: 1,
        contactsWithDecisionTitle: withDecisionTitle,
      },
    });
  }

  function points(explanation: ReturnType<typeof computeScore>, code: string): number {
    return explanation.component_breakdown.fit.reasons.find((r) => r.code === code)?.points ?? 0;
  }

  it("gives a company full account-type credit, not the library's partial credit", () => {
    // The old ternary had no default: a fourth type landed in the library
    // branch and scored 6 while looking deliberate.
    expect(points(fit("company", 0), "FIT_ACCOUNT_TYPE")).toBe(10);
    expect(points(fit("library", 0), "FIT_ACCOUNT_TYPE")).toBe(6);
    expect(points(fit("college", 0), "FIT_ACCOUNT_TYPE")).toBe(10);
  });

  it("credits a sponsorship title as a buying role", () => {
    // Without the sponsor keywords, a company with exactly the right person
    // on file scored as though we had found nobody.
    expect(points(fit("company", 1), "FIT_BUYING_ROLE_COVERAGE")).toBeGreaterThan(0);
  });
});

describe("what the first real sponsor run actually produced", () => {
  // Ten contacts across 29 sponsors, and not one a person with a
  // sponsorship title. Each of these is a real address that was stored.
  it("blocks the shared inboxes that got through", () => {
    for (const lp of [
      "customercare", // customercare@dominoscustomercare.com
      "sales", // sales@r-rstl.com — an order desk
      "ussales", // ussales@r-rstl.com
      "supplierdiversity", // supplierdiversity@cleanharbors.com
      "community", // community@schnucks.com
      "giftcards", // giftcards@schnucks.com
      "qa", // qa@vpracingfuels.com
      "snclientserv", // snclientserv@stifel.com
    ]) {
      expect(isGenericLocalpart(lp, "company")).toBe(true);
    }
  });

  it("still lets a sponsorship route through", () => {
    expect(isGenericLocalpart("sponsorship", "company")).toBe(false);
    expect(isGenericLocalpart("partnerships", "company")).toBe(false);
    expect(isGenericLocalpart("marketing", "company")).toBe(false);
  });

  it("does not block a person whose name starts like a blocked word", () => {
    expect(isGenericLocalpart("salvador", "company")).toBe(false);
    expect(isGenericLocalpart("qadir", "company")).toBe(false);
  });
});
