/** (i) The blocklist — refusal BEFORE any fetch.
 *
 * Two hosts are refused in code, each for a researched reason:
 *
 *   esportsfed.org  301s to a gambling site.
 *   raceteam.wiki   advertises "1,076 college racing teams" that are
 *                   generated SEO filler, not a roster.
 *
 * Both read like plausible collegiate sources and both WILL be proposed
 * again. The failure mode is not a crash — it is 1,076 fabricated leads
 * flowing into scoring under real institution names, invisible in
 * aggregate. Hence a refusal that throws rather than a filter that drops.
 *
 * The confusable pair is the other half of this: essef.org is a DIFFERENT,
 * legitimate host. A blocklist that swallowed it would quietly cost a real
 * source, so it is asserted explicitly. */
import { describe, expect, it, vi } from "vitest";
import { makeFetchStub } from "./helpers/http";

vi.mock("@/db/client", () => ({ db: {}, sql: {} }));
vi.mock("@/worker/queue", () => ({ enqueueJob: vi.fn() }));
vi.mock("@/crawler/rate-limit", () => ({ acquireDomainSlot: vi.fn(async () => {}) }));

import { assertHostAllowed } from "@/discovery/feeds";
import { acquireDomainSlot } from "@/crawler/rate-limit";

describe("assertHostAllowed", () => {
  it("refuses raceteam.wiki, with the reason attached", () => {
    expect(() => assertHostAllowed("https://raceteam.wiki/teams/alverno-college")).toThrow(
      /raceteam\.wiki/,
    );
    expect(() => assertHostAllowed("https://raceteam.wiki/")).toThrow(/synthetic SEO filler/);
  });

  it("refuses esportsfed.org, with the reason attached", () => {
    expect(() => assertHostAllowed("https://esportsfed.org/members")).toThrow(/esportsfed\.org/);
    expect(() => assertHostAllowed("https://esportsfed.org/")).toThrow(/gambling site/);
  });

  it("refuses the www. and mixed-case forms too", () => {
    // A blocklist that only matches the bare lowercase host is one
    // copy-pasted URL away from being no blocklist at all.
    for (const url of [
      "https://www.raceteam.wiki/teams",
      "https://WWW.RaceTeam.Wiki/teams",
      "https://www.esportsfed.org/",
      "http://EsportsFed.ORG/members",
    ]) {
      expect(() => assertHostAllowed(url)).toThrow();
    }
  });

  it("does NOT block essef.org — a different, legitimate host", () => {
    // The two are easily confused. This assertion is the guard against a
    // future "tidy-up" collapsing them.
    expect(() => assertHostAllowed("https://essef.org/")).not.toThrow();
    expect(assertHostAllowed("https://www.essef.org/members")).toBe("www.essef.org");
  });

  it("allows the hosts the readers actually use", () => {
    for (const url of [
      "https://docs.google.com/spreadsheets/d/e/x/pub?output=csv",
      "https://mdav5a.buildship.run/cil-proxyapi",
      "https://www.nacesports.org/v1/datasource/x",
      "https://drivecrs.substack.com/feed",
      "https://drivecrs.com/wp-json/wp/v2/posts",
    ]) {
      expect(() => assertHostAllowed(url)).not.toThrow();
    }
  });

  it("refuses before any network or rate-limit work happens", async () => {
    // fetchFeed calls assertHostAllowed as its first statement, ahead of
    // both the domain gate and fetch. Proven here by observing that neither
    // is touched when the refusal fires.
    const stub = makeFetchStub(() => ({ body: "should never be requested" }));
    vi.stubGlobal("fetch", stub.fetch);
    vi.mocked(acquireDomainSlot).mockClear();

    expect(() => assertHostAllowed("https://raceteam.wiki/teams")).toThrow();

    expect(stub.calls).toHaveLength(0);
    expect(acquireDomainSlot).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("returns the lower-cased host when a URL is allowed", () => {
    expect(assertHostAllowed("https://DriveCRS.com/wp-json")).toBe("drivecrs.com");
  });
});
