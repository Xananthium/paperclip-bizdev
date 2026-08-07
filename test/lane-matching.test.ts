/** matchLane — one source of truth for "which lane is this account in",
 * shared by build-summary (hypothesis) and draft-email (template routing) so
 * the two can never disagree. Strongest signal wins, not first-in-DB; lane
 * priority breaks ties when several lanes claim the same signal. Ported from
 * findthem; the lanes fixture is inline (mirroring the reference customer
 * pack) because this repo does not ship that pack. */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({ db: {} }));

import { matchLane, packLanes, type DetectedSignal, type PackLane } from "@/pipeline/steps/shared";

const LANES: PackLane[] = [
  {
    key: "cad_collaboration",
    label: "CAD-to-web collaboration",
    priority: 1,
    signalKeys: [
      "cad_or_3d_evidence",
      "hiring_3d_cad_ar_webgl",
      "product_launch",
      "trade_show_or_event",
      "first_party_form_or_demo",
    ],
  },
  {
    key: "commerce_configurator",
    label: "Interactive product configuration and AR",
    priority: 2,
    signalKeys: [
      "configurator_or_ar_initiative",
      "ecommerce_replatform_or_redesign",
      "product_variants_evidence",
      "product_launch",
    ],
  },
  {
    key: "manuals_training_support",
    label: "Interactive manuals, training, and field support",
    priority: 3,
    signalKeys: ["support_or_manual_change", "technical_content_evidence"],
  },
  {
    key: "agency_partner",
    label: "Agency production and client delivery",
    priority: 4,
    signalKeys: ["agency_3d_services"],
  },
];

const sig = (key: string, weight: number): DetectedSignal => ({
  key,
  label: key,
  matchedText: "x",
  sourceUrl: "https://example.com",
  evidencePhrase: null,
  evidencePhrases: null,
  weight,
  detectedAt: new Date("2026-08-01T00:00:00.000Z"),
});

describe("packLanes", () => {
  it("reads lanes from a lane-bearing config", () => {
    expect(packLanes({ lanes: LANES }).map((l) => l.key)).toEqual([
      "cad_collaboration",
      "commerce_configurator",
      "manuals_training_support",
      "agency_partner",
    ]);
  });

  it("returns [] for packs without lanes (the live esports pack)", () => {
    expect(packLanes({})).toEqual([]);
    expect(packLanes(null)).toEqual([]);
    expect(packLanes({ discoveryHints: {}, crawlPriorityPatterns: [] })).toEqual([]);
  });
});

describe("matchLane", () => {
  it("routes each launch-lane signal to its lane", () => {
    expect(matchLane(LANES, [sig("cad_or_3d_evidence", 6)])?.key).toBe("cad_collaboration");
    expect(matchLane(LANES, [sig("configurator_or_ar_initiative", 12)])?.key).toBe(
      "commerce_configurator",
    );
    expect(matchLane(LANES, [sig("support_or_manual_change", 6)])?.key).toBe(
      "manuals_training_support",
    );
    expect(matchLane(LANES, [sig("agency_3d_services", 5)])?.key).toBe("agency_partner");
  });

  it("the STRONGEST signal picks the lane, regardless of order", () => {
    const detected = [
      sig("support_or_manual_change", 6),
      sig("configurator_or_ar_initiative", 12),
    ];
    expect(matchLane(LANES, detected)?.key).toBe("commerce_configurator");
    expect(matchLane(LANES, [...detected].reverse())?.key).toBe("commerce_configurator");
  });

  it("a shared signal (product_launch) goes to the higher-priority claiming lane", () => {
    expect(matchLane(LANES, [sig("product_launch", 10)])?.key).toBe("cad_collaboration");
  });

  it("returns null when no signal belongs to any lane", () => {
    expect(matchLane(LANES, [sig("esports_program", 40)])).toBeNull();
    expect(matchLane(LANES, [])).toBeNull();
  });

  it("returns null for a lane-less pack no matter the signals — the esports no-op", () => {
    expect(matchLane(packLanes({}), [sig("esports_program", 40), sig("sim_racing", 20)])).toBeNull();
  });
});
