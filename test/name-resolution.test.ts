/** (e) Name resolution — normalization, then the conservative resolver.
 *
 * These two pin the "abandon rather than guess" behaviour. The dedupe key
 * every downstream engine shares is `ncesId`, so a name resolved to the
 * WRONG campus does not fail loudly — it silently merges two institutions
 * or forks one. A name resolved to nothing costs a single lead. The
 * asymmetry is why resolveProseNameStrict returns null so readily, and why
 * a test that "helpfully" relaxes one of these assertions is a regression. */
import { describe, expect, it, vi } from "vitest";
import { IPEDS_FIXTURE } from "./helpers/ipeds";

vi.mock("@/db/client", () => ({ db: {}, sql: {} }));
vi.mock("@/discovery/nces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/discovery/nces")>()),
  loadIpedsRows: async () => IPEDS_FIXTURE,
}));

import { normalizeInstitutionName } from "@/discovery/registry";
import { matchToIpeds, resolveProseNameStrict } from "@/discovery/feeds";

describe("normalizeInstitutionName", () => {
  it("folds case and collapses whitespace", () => {
    expect(normalizeInstitutionName("  MARIAN   University  ")).toBe("marian university");
  });

  it("strips combining accents rather than dropping the letters", () => {
    expect(normalizeInstitutionName("Université de Montréal")).toBe("universite de montreal");
    expect(normalizeInstitutionName("Universität Köln")).toBe("universitat koln");
  });

  it("expands ampersands to 'and' so A&M and A and M agree", () => {
    expect(normalizeInstitutionName("Texas A&M")).toBe("texas a and m");
    expect(normalizeInstitutionName("Texas A and M")).toBe("texas a and m");
    // WordPress ships titles HTML-escaped; once decoded they must land here.
    expect(normalizeInstitutionName("Texas A & M")).toBe("texas a and m");
  });

  it("turns possessives and abbreviating periods into separators", () => {
    expect(normalizeInstitutionName("St. Mary's College")).toBe("st mary s college");
    expect(normalizeInstitutionName("St Marys College")).toBe("st marys college");
  });

  it("strips leading 'The' and 'University of' repeatedly", () => {
    expect(normalizeInstitutionName("The University of Texas")).toBe("texas");
    expect(normalizeInstitutionName("University of Texas")).toBe("texas");
    expect(normalizeInstitutionName("The Ohio State University")).toBe("ohio state university");
    expect(normalizeInstitutionName("College of Charleston")).toBe("charleston");
  });

  it("returns empty for a name with no identity left", () => {
    expect(normalizeInstitutionName("!!!")).toBe("");
    expect(normalizeInstitutionName("   ")).toBe("");
    // The registry treats an empty key as unusable and throws rather than
    // storing a row keyed on nothing.
    expect(normalizeInstitutionName("###")).toBe("");
  });

  it("only strips a leading noise word when something follows it", () => {
    // The noise pattern requires trailing whitespace, so a name that IS the
    // noise word survives. Nothing upstream produces one, and stripping it
    // would turn "College" into an empty key silently.
    expect(normalizeInstitutionName("The")).toBe("the");
    expect(normalizeInstitutionName("The University")).toBe("university");
  });

  it("is stable — normalizing twice changes nothing", () => {
    for (const name of ["The University of Texas", "Texas A&M", "St. Mary's College"]) {
      const once = normalizeInstitutionName(name);
      expect(normalizeInstitutionName(once)).toBe(once);
    }
  });
});

describe("resolveProseNameStrict", () => {
  it("returns null for Texas A&M — nine campuses, genuinely ambiguous", async () => {
    // The single most important assertion in this file. The writer of the
    // sentence did not say which campus, and probably did not know.
    await expect(resolveProseNameStrict("Texas A&M")).resolves.toBeNull();
    await expect(resolveProseNameStrict("Texas A&M University")).resolves.toBeNull();
  });

  it("resolves Purdue to Main Campus", async () => {
    // Three Purdue campuses, but exactly one is the explicit main campus,
    // so the tie is broken by the directory rather than by a guess.
    const hit = await resolveProseNameStrict("Purdue");
    expect(hit?.name).toBe("Purdue University-Main Campus");
    expect(hit?.ncesId).toBe("243780");

    const full = await resolveProseNameStrict("Purdue University");
    expect(full?.ncesId).toBe("243780");
  });

  it("resolves nothing for a name that is not an institution", async () => {
    await expect(resolveProseNameStrict("Bitcoin Racing USA")).resolves.toBeNull();
    await expect(resolveProseNameStrict("Ethan Jacobs")).resolves.toBeNull();
    await expect(resolveProseNameStrict("")).resolves.toBeNull();
  });

  it("refuses a name that is exact but not unique", async () => {
    // Marian University exists in both Indiana and Wisconsin under the
    // identical official name. An exact hit is not the same as a unique one.
    await expect(resolveProseNameStrict("Marian University")).resolves.toBeNull();
  });

  it("expands mechanical prose abbreviations without guessing", async () => {
    const hit = await resolveProseNameStrict("U of Cincinnati");
    expect(hit?.ncesId).toBe("201885");
    // "VT" and bare "A&M" are deliberately absent from the expansion table
    // — expanding those means picking a campus.
    await expect(resolveProseNameStrict("VT")).resolves.toBeNull();
  });

  it("resolves through IPEDS aliases", async () => {
    const hit = await resolveProseNameStrict("Georgia Tech");
    expect(hit?.ncesId).toBe("139755");
  });

  it("strips a parenthetical gloss before matching", async () => {
    const hit = await resolveProseNameStrict("Georgia Institute of Technology (Georgia Tech)");
    expect(hit?.ncesId).toBe("139755");
  });
});

describe("matchToIpeds", () => {
  const feedRow = (name: string, state: string | null = null) => ({
    name,
    nameKey: normalizeInstitutionName(name),
    state,
    source: "test",
  });

  it("breaks a roster tie toward the best-ranked campus", async () => {
    // Deliberately LESS conservative than the prose resolver: a roster cell
    // reading "Purdue" is a team called Purdue, a known-good input.
    const [row] = await matchToIpeds([feedRow("Purdue")]);
    expect(row.ipeds?.ncesId).toBe("243780");
  });

  it("uses a supplied state to disambiguate same-named institutions", async () => {
    const [indiana] = await matchToIpeds([feedRow("Marian University", "IN")]);
    const [wisconsin] = await matchToIpeds([feedRow("Marian University", "WI")]);
    expect(indiana.ipeds?.ncesId).toBe("150534");
    expect(wisconsin.ipeds?.ncesId).toBe("238926");
  });

  it("records an unmatched roster name as null rather than a near-miss", async () => {
    const [row] = await matchToIpeds([feedRow("Bitcoin Racing USA")]);
    expect(row.ipeds).toBeNull();
  });

  it("matches excluded institution types so they can be rejected on sight", async () => {
    // A cosmetology school on a roster must be MATCHED and rejected, not
    // silently dropped and re-researched from scratch every sweep.
    const [row] = await matchToIpeds([feedRow("Empire Beauty School-Cincinnati")]);
    expect(row.ipeds?.excluded).toBe(true);
  });
});
