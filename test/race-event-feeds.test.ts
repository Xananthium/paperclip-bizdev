import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseCilEvents } from "@/discovery/event-feeds";
import { CIL_LEAGUES } from "@/discovery/feeds";

// Real College Cup Season 14 payload captured 2026-07-28: 12 events,
// 2026-01-27T02:05Z through 2026-04-21T01:05Z.
const payload = JSON.parse(
  readFileSync(path.join(__dirname, "fixtures", "cil-events-college-cup.json"), "utf8"),
);
const league = CIL_LEAGUES.find((l) => l.label === "College Cup")!;

describe("parseCilEvents", () => {
  it("returns only events strictly after `now`", () => {
    // Mid-season: 4 races down (R4 is 2026-02-17T02:05Z), 8 to go.
    const midSeason = parseCilEvents(payload, league, new Date("2026-02-20T00:00:00Z"));
    expect(midSeason.eventsSeen).toBe(12);
    expect(midSeason.candidates).toHaveLength(8);

    // Season over: zero candidates, but the 12 seen are still reported so
    // the caller can say "season complete" instead of "no schedule".
    const postSeason = parseCilEvents(payload, league, new Date("2026-07-28T00:00:00Z"));
    expect(postSeason.eventsSeen).toBe(12);
    expect(postSeason.candidates).toHaveLength(0);
  });

  it("maps fields with league-prefixed name and online-venue labeling", () => {
    const { candidates } = parseCilEvents(payload, league, new Date("2026-01-01T00:00:00Z"));
    const first = candidates[0];
    expect(first.name.startsWith("CIL College Cup: ")).toBe(true);
    expect(first.venue).toMatch(/\(online\)$/);
    expect(first.organizer).toBe("Collegiate iRacing League");
    expect(first.source).toBe("cil:College Cup");
    expect(first.notes).toContain("ONLINE");
  });

  it("renders the event date in US Eastern, not UTC", () => {
    const { candidates } = parseCilEvents(payload, league, new Date("2026-01-01T00:00:00Z"));
    // R1 is 2026-01-27T02:05Z = Jan 26, 9:05pm ET — the calendar day JC
    // would actually watch it on.
    expect(candidates[0].eventDate).toBe("2026-01-26");
  });

  it("splits track locations into city/state", () => {
    const { candidates } = parseCilEvents(payload, league, new Date("2026-01-01T00:00:00Z"));
    // R1: Charlotte Motor Speedway — "Concord, North Carolina, USA".
    expect(candidates[0].city).toBe("Concord");
    expect(candidates[0].state).toBe("North Carolina");
  });

  it("tolerates malformed payloads without throwing", () => {
    expect(parseCilEvents(null, league, new Date())).toEqual({
      candidates: [],
      eventsSeen: 0,
      malformed: 0,
    });
    expect(parseCilEvents({ Events: null }, league, new Date())).toEqual({
      candidates: [],
      eventsSeen: 0,
      malformed: 0,
    });
    const junk = parseCilEvents(
      { Events: [{ EventName: "No date" }, { EventDate: "2999-01-01T00:00:00Z" }] },
      league,
      new Date("2026-01-01T00:00:00Z"),
    );
    // First has no date (malformed); second has a date but no title.
    expect(junk.eventsSeen).toBe(2);
    expect(junk.candidates).toHaveLength(0);
    expect(junk.malformed).toBe(2);
  });
});
