import { describe, expect, it } from "vitest";
import {
  buildEventDemandHit,
  EVENT_SIGNAL_KEY,
  type SponsorEventRow,
} from "@/scoring/event-signals";
import { codeForSignalKey } from "@/scoring/spec";

const NOW = new Date("2026-07-31T12:00:00Z");

function row(overrides: Partial<SponsorEventRow> = {}): SponsorEventRow {
  return {
    sponsorLinkId: "link-1",
    eventId: "event-1",
    eventName: "Midwest Sim Cup",
    eventDate: "2026-08-15",
    endDate: null,
    eventUrl: "https://midwestsimcup.example.com",
    tier: null,
    linkedAt: new Date("2026-07-20T00:00:00Z"),
    ...overrides,
  };
}

describe("buildEventDemandHit", () => {
  it("returns null when the account sponsors nothing", () => {
    expect(buildEventDemandHit([], NOW)).toBeNull();
  });

  it("builds a hit whose key maps to ACT_EVENT_OR_SPONSOR_ANNOUNCEMENT", () => {
    const hit = buildEventDemandHit([row()], NOW)!;
    expect(hit.signalKey).toBe(EVENT_SIGNAL_KEY);
    expect(codeForSignalKey(hit.signalKey)).toBe("ACT_EVENT_OR_SPONSOR_ANNOUNCEMENT");
  });

  it("carries honest provenance: label, matchedText, sourceUrl, evidence id", () => {
    const hit = buildEventDemandHit([row({ tier: "gold" })], NOW)!;
    expect(hit.id).toBe("link-1");
    expect(hit.label).toBe("Event sponsor: Midwest Sim Cup");
    expect(hit.matchedText).toBe("Sponsor of Midwest Sim Cup on 2026-08-15 (tier: gold)");
    expect(hit.sourceUrl).toBe("https://midwestsimcup.example.com");
    expect(hit.detectedAt).toEqual(new Date("2026-07-20T00:00:00Z"));
  });

  it("omits the tier suffix when the link has no tier", () => {
    const hit = buildEventDemandHit([row()], NOW)!;
    expect(hit.matchedText).toBe("Sponsor of Midwest Sim Cup on 2026-08-15");
  });

  it("falls back to the internal event page when the event has no URL", () => {
    const hit = buildEventDemandHit([row({ eventUrl: null })], NOW)!;
    expect(hit.sourceUrl).toBe("/events/event-1");
  });

  it("prefers an upcoming event over a fresher-linked past event", () => {
    const past = row({
      sponsorLinkId: "link-past",
      eventId: "event-past",
      eventDate: "2026-07-01",
      linkedAt: new Date("2026-07-30T00:00:00Z"), // linked AFTER the upcoming one
    });
    const upcoming = row({
      sponsorLinkId: "link-up",
      eventId: "event-up",
      eventDate: "2026-09-01",
      linkedAt: new Date("2026-06-01T00:00:00Z"),
    });
    expect(buildEventDemandHit([past, upcoming], NOW)!.id).toBe("link-up");
  });

  it("picks the soonest of several upcoming events", () => {
    const later = row({ sponsorLinkId: "link-later", eventDate: "2026-10-01" });
    const sooner = row({ sponsorLinkId: "link-sooner", eventDate: "2026-08-05" });
    expect(buildEventDemandHit([later, sooner], NOW)!.id).toBe("link-sooner");
  });

  it("picks the most-recently-ended event when all are past", () => {
    const older = row({ sponsorLinkId: "link-older", eventDate: "2026-05-01" });
    const recent = row({ sponsorLinkId: "link-recent", eventDate: "2026-07-15" });
    expect(buildEventDemandHit([older, recent], NOW)!.id).toBe("link-recent");
  });

  it("anchors decay on endDate for multi-day events", () => {
    const hit = buildEventDemandHit(
      [row({ eventDate: "2026-08-14", endDate: "2026-08-16" })],
      NOW,
    )!;
    expect(hit.eventDate).toEqual(new Date("2026-08-16T00:00:00Z"));
  });

  it("treats a multi-day event as upcoming through its endDate", () => {
    // Day two of a live multi-day event vs a fresher one-day past event.
    const live = row({
      sponsorLinkId: "link-live",
      eventDate: "2026-07-30",
      endDate: "2026-08-01",
    });
    const ended = row({ sponsorLinkId: "link-ended", eventDate: "2026-07-30" });
    expect(buildEventDemandHit([live, ended], NOW)!.id).toBe("link-live");
  });
});
