/** Smoke check for the league-feed discovery engine.
 *
 * Read-only: reads every feed, matches to IPEDS, and asserts the counts
 * verified when the readers were written. Does NOT touch the database —
 * discoverFromFeeds() is exercised separately once the schema is migrated.
 *
 *   pnpm tsx scripts/dev/feeds-test.ts
 */
import "../../src/env";
import {
  assertHostAllowed,
  extractProseCandidates,
  matchToIpeds,
  readAllFeeds,
  readCilLeague,
  resolveProseNameStrict,
  type FeedResult,
} from "../../src/discovery/feeds";
import { normalizeInstitutionName } from "../../src/discovery/registry";

let failures = 0;
function check(label: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${label} — ${detail}`);
  if (!ok) failures++;
}

function line(r: FeedResult): string {
  const total = r.reportedTotal !== undefined ? `/${r.reportedTotal} reported` : "";
  return (
    `${r.source.padEnd(22)} ${r.health.padEnd(15)} ` +
    `${String(r.schools.length).padStart(4)} distinct  ` +
    `${String(r.rowsSeen).padStart(4)} rows${total}` +
    (r.message ? `\n${" ".repeat(24)}↳ ${r.message}` : "")
  );
}

async function main(): Promise<void> {
  const sweep = await readAllFeeds();

  console.log("\n=== per-source ===");
  for (const r of sweep.results) console.log(line(r));

  console.log(`\n=== rollup: ${sweep.health} ===`);
  for (const p of sweep.problems) console.log(`  ${p}`);

  console.log("\n=== assertions ===");

  const bySource = (prefix: string) =>
    sweep.results.filter((r) => r.source.startsWith(prefix));

  // No reader may ever claim "ok" while returning nothing. This is the
  // single most important invariant in the module.
  const lyingOk = sweep.results.filter((r) => r.health === "ok" && r.schools.length === 0);
  check("no reader returns ok-with-zero", lyingOk.length === 0, `${lyingOk.length} violations`);

  const enascar = bySource("enascar")[0];
  check(
    "eNASCAR parsed",
    enascar.health === "ok" || enascar.health === "degraded",
    `${enascar.schools.length} schools from ${enascar.rowsSeen} rows (expected ~123 / 167)`,
  );

  const cil = bySource("cil:");
  const cilNonEmpty = cil.filter((r) => r.health !== "empty-expected");
  const cilSchools = new Set(cil.flatMap((r) => r.schools.map((s) => s.nameKey)));
  check(
    "CIL leagues healthy",
    cilNonEmpty.every((r) => r.health === "ok" || r.health === "degraded"),
    cilNonEmpty.map((r) => `${r.source}=${r.schools.length}`).join(" "),
  );
  check(
    "CIL Short Track is empty-expected, not broken",
    cil.some((r) => r.source.includes("Short Track") && r.health === "empty-expected"),
    cil.find((r) => r.source.includes("Short Track"))?.health ?? "missing",
  );

  const nace = bySource("nace")[0];
  check(
    "NACE reports KNOWN-INCOMPLETE",
    nace.health === "degraded" && (nace.reportedTotal ?? 0) > 100,
    `${nace.schools.length} iRacing of 100 reachable / ${nace.reportedTotal} reported`,
  );

  // The union figure the brief pins: eNASCAR ∪ CIL under the shared
  // normalizer. Drift here means the normalizer changed or a roster moved.
  const enascarKeys = new Set(enascar.schools.map((s) => s.nameKey));
  const union = new Set([...enascarKeys, ...cilSchools]);
  const overlap = [...enascarKeys].filter((k) => cilSchools.has(k));
  check(
    "eNASCAR ∪ CIL distinct ≈ 166",
    Math.abs(union.size - 166) <= 12,
    `${union.size} distinct (eNASCAR ${enascarKeys.size} + CIL ${cilSchools.size})`,
  );
  check(
    "eNASCAR ∩ CIL overlap ≈ 21",
    Math.abs(overlap.length - 21) <= 8,
    `${overlap.length} overlapping`,
  );

  const matched = await matchToIpeds([...union].map((k) => ({
    name: k,
    nameKey: k,
    state: null,
    source: "smoke",
  })));
  const hit = matched.filter((m) => m.ipeds).length;
  check(
    "IPEDS match rate",
    hit / matched.length > 0.6,
    `${hit}/${matched.length} matched (${Math.round((hit / matched.length) * 100)}%)`,
  );

  check(
    "normalizer collapses leading noise",
    normalizeInstitutionName("The University of Texas") ===
      normalizeInstitutionName("University of Texas"),
    "the/university of stripped",
  );

  /* ---------------- CRS Substack (prose reader) ---------------- */

  const crsSub = bySource("crs:substack")[0];
  check(
    "CRS Substack parsed",
    crsSub !== undefined && crsSub.schools.length > 0,
    `${crsSub?.schools.length ?? 0} institutions resolved from post bodies ` +
      `(7 at verification: Clemson, Tulane, Fordham, Purdue, Ranken, Cincinnati, North Alabama)`,
  );
  // Same posture as NACE: a reader that can only name a fraction of what
  // its source claims must never present that fraction as a total.
  check(
    "CRS Substack is permanently degraded, never ok",
    crsSub.health === "degraded",
    `health=${crsSub.health} — ${crsSub.message?.slice(0, 120)}`,
  );
  check(
    "CRS Substack schools carry the building_program signal",
    crsSub.schools.length > 0 && crsSub.schools.every((s) => s.signal === "building_program"),
    `${crsSub.schools.filter((s) => s.signal === "building_program").length}/${crsSub.schools.length}`,
  );

  const counter = crsSub.counter;
  check(
    "CRS self-reported counter found",
    counter !== undefined && counter.value >= 40,
    counter ? `${counter.value} — "${counter.quote.slice(0, 90)}"` : "no counter parsed",
  );
  // First sighting is a baseline, not news; only a genuine move is news.
  check(
    "counter change detection is consistent with its baseline",
    counter !== undefined &&
      counter.changed === (counter.previous !== null && counter.previous !== counter.value),
    counter
      ? `previous=${counter.previous ?? "none"} value=${counter.value} changed=${counter.changed}`
      : "no counter",
  );
  // The gap is the headline: the reader names a handful, CRS claims dozens.
  check(
    "CRS gap is reported, not hidden",
    counter !== undefined && (crsSub.reportedTotal ?? 0) > crsSub.schools.length,
    `${crsSub.schools.length} named vs ${crsSub.reportedTotal} claimed — ` +
      `${(crsSub.reportedTotal ?? 0) - crsSub.schools.length} never published`,
  );

  // The conservative rule, both directions. "Texas A&M" spans nine IPEDS
  // campuses and MUST be abandoned; a full official name must resolve.
  const ambiguous = await resolveProseNameStrict("Texas A&M");
  check(
    "ambiguous prose name is abandoned, not guessed",
    ambiguous === null,
    `Texas A&M -> ${ambiguous?.name ?? "null"}`,
  );
  const flagship = await resolveProseNameStrict("Purdue");
  check(
    "campus-suffix name resolves to main campus only",
    flagship?.name.includes("Purdue") === true && /main campus/i.test(flagship.name),
    `Purdue -> ${flagship?.name ?? "null"}`,
  );
  const expanded = await resolveProseNameStrict("U of Cincinnati");
  check(
    "prose abbreviation U of X expands",
    expanded?.name.includes("Cincinnati") === true,
    `U of Cincinnati -> ${expanded?.name ?? "null"}`,
  );
  const invented = await resolveProseNameStrict("Bitcoin Racing USA");
  check(
    "non-institution prose resolves to nothing",
    invented === null,
    `Bitcoin Racing USA -> ${invented?.name ?? "null"}`,
  );

  const enumerated = extractProseCandidates(
    "We are actively building ND MX-5s for: Clemson, Tulane, Fordham, VT, Purdue, " +
      "Ranken, Texas A&M, U of Cincinnati, and University of North Alabama.",
  );
  check(
    "enumeration after a colon is split into candidates",
    enumerated.filter((c) => c.enumerated).length >= 9,
    enumerated.filter((c) => c.enumerated).map((c) => c.text).join(" | "),
  );

  /* ---------------- CRS WordPress (structured reader) ---------------- */

  const crsWp = bySource("crs:wordpress")[0];
  check(
    "CRS WordPress member roster",
    crsWp !== undefined &&
      (crsWp.health === "ok" || crsWp.health === "degraded") &&
      crsWp.schools.length >= 4,
    `${crsWp?.schools.length ?? 0} members (8 at verification): ` +
      `${crsWp?.schools.map((s) => s.name).join(", ")}`,
  );
  check(
    "CRS WordPress uses x-wp-total for change detection",
    crsWp.reportedTotal !== undefined && crsWp.reportedTotal === crsWp.schools.length,
    `x-wp-total=${crsWp.reportedTotal} vs ${crsWp.schools.length} parsed`,
  );

  /* ---------------- blocklist ---------------- */

  let blocked = false;
  try {
    assertHostAllowed("https://esportsfed.org/members");
  } catch {
    blocked = true;
  }
  check("esportsfed.org is blocklisted", blocked, "refused before fetch");

  // raceteam.wiki advertises 1,076 "college racing teams" that are
  // generated SEO filler — Alverno College, which has no motorsports
  // program, has a page claiming it races in CRS. Ingesting it would put
  // ~1,076 fabricated signals into lead scoring under REAL school names,
  // which is why the refusal is a test and not a note.
  let wikiBlocked = false;
  try {
    assertHostAllowed("https://raceteam.wiki/teams");
  } catch {
    wikiBlocked = true;
  }
  check("raceteam.wiki is blocklisted", wikiBlocked, "synthetic roster, refused before fetch");

  // THE central requirement: zero-because-broken must never look like
  // zero-because-empty. A bogus league code makes the CIL proxy emit its
  // leaked internal error at HTTP 500; that must read as `broken`, and it
  // must NOT be confused with Short Track's legitimate `empty-expected`.
  const bogus = await readCilLeague({
    label: "BOGUS (negative test)",
    code: "00000000-0000-0000-0000-000000000000",
    expectedTeams: 10,
  });
  check(
    "bogus league code reports broken, not empty",
    bogus.health === "broken" && bogus.schools.length === 0,
    `health=${bogus.health} — ${bogus.message?.slice(0, 90)}`,
  );

  console.log(
    `\n=== full union across all sources: ${sweep.schools.length} distinct, ` +
      `${sweep.schools.filter((s) => s.ipeds).length} IPEDS-matched ===`,
  );
  console.log(
    "unmatched:",
    sweep.schools.filter((s) => !s.ipeds).map((s) => s.name).slice(0, 25).join(" | "),
  );

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed`);
    process.exit(1);
  }
  console.log("\nall assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
