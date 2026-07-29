/** A hand-trimmed stand-in for the IPEDS HD directory.
 *
 * Small on purpose: it only carries the institutions the resolution tests
 * actually reason about, plus the multi-campus families that make the
 * "abandon rather than guess" behaviour observable. The real file is ~6k
 * rows and a network download; neither belongs in a unit test. */
import type { IpedsRecord } from "@/discovery/nces";

function record(
  name: string,
  state: string,
  ncesId: string,
  extra: Partial<IpedsRecord> = {},
): IpedsRecord {
  return {
    name,
    aliases: [],
    city: null,
    state,
    websiteUrl: `https://example.edu/${ncesId}`,
    ncesId,
    excluded: false,
    rank: 0,
    // Main campus unless a test says otherwise — the fixtures here predate
    // branch detection and every one of them is an independent institution.
    opeid: null,
    opeflag: null,
    ...extra,
  };
}

/** Texas A&M really is nine separate UNITIDs. "Texas A&M" in a sentence
 * does not name one of them, and neither does the person who wrote it. */
const TEXAS_AM = [
  "Texas A&M University-College Station",
  "Texas A&M University-Commerce",
  "Texas A&M University-Corpus Christi",
  "Texas A&M University-Kingsville",
  "Texas A&M University-Texarkana",
  "Texas A&M University-Central Texas",
  "Texas A&M University-San Antonio",
  "Texas A&M University at Galveston",
  "Texas A&M International University",
].map((name, i) => record(name, "TX", `10${String(i).padStart(4, "0")}`));

export const IPEDS_FIXTURE: IpedsRecord[] = [
  ...TEXAS_AM,

  // Multi-campus WITH an explicit main campus — resolvable, unlike A&M.
  record("Purdue University-Main Campus", "IN", "243780", { aliases: ["Purdue"] }),
  record("Purdue University Northwest", "IN", "243851"),
  record("Purdue University Fort Wayne", "IN", "243197"),

  record("University of Cincinnati-Main Campus", "OH", "201885"),
  record("Ohio State University-Main Campus", "OH", "204796", {
    aliases: ["Ohio State", "OSU"],
  }),

  // Two genuinely different institutions with the SAME official name.
  record("Marian University", "IN", "150534"),
  record("Marian University", "WI", "238926"),

  record("University of Northwestern Ohio", "OH", "204209"),

  // Alias-only reachable: the official name is nothing like the roster name.
  record("Georgia Institute of Technology-Main Campus", "GA", "139755", {
    aliases: ["Georgia Tech"],
  }),

  // An excluded institution type, so feed matching can be seen rejecting it.
  record("Empire Beauty School-Cincinnati", "OH", "441742", {
    excluded: true,
    rank: 3,
  }),
];
