/** Product-truth gating — a draft may only carry a claim whose status is
 * allowed for external copy, whose reverify deadline has not passed, and
 * whose safe_for list includes the task. Extended past the findthem port
 * with class-default expiries (blueprint §19): competitor prices die at
 * 30 days, researched account facts at 90, even when the pack author
 * forgot reverifyAfter. */
import { describe, expect, it } from "vitest";
import {
  allowedClaims,
  productTruthOf,
  proofPointFor,
  reverifyDeadline,
  type ProductTruthCatalog,
} from "@/templates/product-truth";

const NOW = new Date("2026-08-06T00:00:00.000Z");

const catalog: ProductTruthCatalog = {
  claims: [
    { id: "fact_ok", status: "approved_public_fact", text: "Portable static storefront." },
    { id: "fact_beta", status: "needs_substantiation", text: "4 million users." },
    {
      id: "fact_expired",
      status: "approved_public_fact",
      reverifyAfter: "2026-08-01",
      text: "Old price card.",
    },
    {
      id: "fact_discovery_only",
      status: "approved_public_fact",
      safeFor: ["discovery"],
      text: "Commerce integrations detail.",
    },
    {
      id: "fact_pending_flag",
      status: "pending_launch_flag",
      text: "Fully automated ecommerce.",
    },
    {
      id: "comp_price_fresh",
      status: "approved_public_fact",
      class: "competitor_price",
      verifiedAt: "2026-07-20",
      text: "Competitor plan is $29/mo (checked 2026-07-20).",
    },
    {
      id: "comp_price_stale",
      status: "approved_public_fact",
      class: "competitor_price",
      verifiedAt: "2026-07-01",
      text: "Competitor plan was $19/mo (checked 2026-07-01).",
    },
    {
      id: "research_stale",
      status: "approved_public_fact",
      class: "research_fact",
      verifiedAt: "2026-04-01",
      text: "The site runs on Wix (observed 2026-04-01).",
    },
  ],
  proofPoints: {
    small_maker: { claimId: "fact_ok", text: "See the live storefront proof.", limit: "one mention" },
    pod_brand: { claimId: "fact_pending_flag", text: "Fully automated store.", limit: "one mention" },
  },
};

describe("allowedClaims", () => {
  it("passes approved, unexpired, task-permitted claims only", () => {
    const ids = allowedClaims(catalog, "outreach", NOW).map((c) => c.id);
    expect(ids).toContain("fact_ok");
    expect(ids).not.toContain("fact_beta"); // status blocked
    expect(ids).not.toContain("fact_expired"); // explicit reverifyAfter passed
    expect(ids).not.toContain("fact_discovery_only"); // wrong task
    expect(ids).not.toContain("fact_pending_flag"); // launch-gated status
  });

  it("honors safe_for on the permitted task", () => {
    const ids = allowedClaims(catalog, "discovery", NOW).map((c) => c.id);
    expect(ids).toContain("fact_discovery_only");
  });

  it("returns nothing for a pack without a catalog (esports today)", () => {
    expect(productTruthOf({})).toBeNull();
    expect(allowedClaims(null, "outreach", NOW)).toEqual([]);
  });
});

describe("class-default expiries (blueprint §19)", () => {
  it("competitor prices survive 30 days from verification, then die", () => {
    const ids = allowedClaims(catalog, "outreach", NOW).map((c) => c.id);
    expect(ids).toContain("comp_price_fresh"); // 17 days old
    expect(ids).not.toContain("comp_price_stale"); // 36 days old
  });

  it("research facts die at 90 days", () => {
    const ids = allowedClaims(catalog, "outreach", NOW).map((c) => c.id);
    expect(ids).not.toContain("research_stale"); // 127 days old
  });

  it("explicit reverifyAfter always wins over the class default", () => {
    const claim = {
      id: "x",
      status: "approved_public_fact",
      class: "competitor_price" as const,
      verifiedAt: "2026-08-01",
      reverifyAfter: "2026-08-02",
      text: "t",
    };
    expect(reverifyDeadline(claim)).toEqual(new Date("2026-08-02"));
  });

  it("unclassed claims without reverifyAfter never auto-expire", () => {
    expect(reverifyDeadline({ id: "y", status: "approved_public_fact", text: "t" })).toBeNull();
  });
});

describe("system-naming claims (integration registry rule, §10)", () => {
  const sysCatalog = {
    claims: [
      {
        id: "claim_printful",
        status: "approved_public_fact",
        system: "printful",
        text: "Printful-linked products.",
      },
      { id: "claim_plain", status: "approved_public_fact", text: "Portable files." },
    ],
  };

  it("fails closed: a system-naming claim is invisible without a passing registry row", () => {
    const ids = allowedClaims(sysCatalog, "outreach", NOW).map((c) => c.id);
    expect(ids).not.toContain("claim_printful");
    expect(ids).toContain("claim_plain");
  });

  it("renders when the system's registry row is passing", () => {
    const ids = allowedClaims(sysCatalog, "outreach", NOW, {
      passingSystems: new Set(["printful"]),
    }).map((c) => c.id);
    expect(ids).toContain("claim_printful");
  });
});

describe("proofPointFor", () => {
  it("returns the lane proof point when its backing claim survives", () => {
    expect(proofPointFor(catalog, "small_maker", "follow_up", NOW)).toEqual({
      text: "See the live storefront proof.",
      limit: "one mention",
    });
  });

  it("returns null when the backing claim is launch-gated — never an unapproved claim", () => {
    expect(proofPointFor(catalog, "pod_brand", "follow_up", NOW)).toBeNull();
  });

  it("returns null for an unknown lane", () => {
    expect(proofPointFor(catalog, "nope", "follow_up", NOW)).toBeNull();
  });
});
