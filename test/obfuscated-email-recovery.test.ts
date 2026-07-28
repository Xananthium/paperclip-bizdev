/** Recovering real addresses from run-together page text.
 *
 * Page text is whitespace-collapsed before matching, so a staff card reading
 * "Phone 734-487-8172  ekido@emich.edu" produced
 * `phone734.487.8172ekido@emich.edu` — an address that does not exist. On
 * the live board Eastern Michigan yielded 238 contacts and roughly a third
 * carried a phone number inside the local part. Every one would have hard
 * bounced, and hard bounces are what get a sending domain blocked.
 *
 * The real cases below are taken verbatim from that run.
 */
import { describe, expect, it } from "vitest";
import { findObfuscatedEmails, recoverLocalpart } from "@/crawler/extract";

describe("recoverLocalpart", () => {
  it.each([
    ["phone734.487.8172ekido", "ekido"],
    ["developmentphone734.487.1050jnietrze", "jnietrze"],
    ["assistantphone734.487.1050lori.grohowski", "lori.grohowski"],
    ["phone734.487.0317mmccar33", "mmccar33"],
  ])("recovers %s -> %s", (raw, expected) => {
    expect(recoverLocalpart(raw)).toBe(expected);
  });

  it.each([
    "mmccar33", "adamsw1", "jsmith", "lori.grohowski", "j.harbison-weaver",
    // Institutional ID formats. Trailing digits are ordinary and an earlier
    // version of this function deleted these as junk — Wayne State and Henry
    // Ford College issue exactly this shape.
    "bb4184", "aj0532", "raali20196", "jjackson131", "kmccrea1",
  ])("leaves the ordinary local part %s alone", (lp) => {
    expect(recoverLocalpart(lp)).toBe(lp);
  });

  it("drops a match with nothing usable after the digits rather than guessing", () => {
    expect(recoverLocalpart("734.487.0318")).toBeNull();
    // A single trailing letter is not a local part.
    expect(recoverLocalpart("phone734487a")).toBeNull();
    // Digits at the end with a leading word is an ID, not junk.
    expect(recoverLocalpart("phone7344870318")).toBe("phone7344870318");
  });

  it("returns null for empty input", () => {
    expect(recoverLocalpart("")).toBeNull();
  });
});

describe("findObfuscatedEmails", () => {
  it("extracts the real address out of a run-together staff card", () => {
    const text = "Assistant Coach Phone734.487.8172ekido@emich.edu Football";
    expect(findObfuscatedEmails(text)).toEqual(["ekido@emich.edu"]);
  });

  it("still reads a plainly obfuscated address", () => {
    expect(findObfuscatedEmails("reach pat [at] example [dot] edu")).toEqual([
      "pat@example.edu",
    ]);
  });

  it("drops an address whose local part is only a phone number", () => {
    expect(findObfuscatedEmails("Phone 734.487.0318 @emich.edu")).toEqual([]);
  });

  it("rejects an absurdly long local part", () => {
    const long = "a".repeat(50);
    expect(findObfuscatedEmails(`${long}@emich.edu`)).toEqual([]);
  });
});
