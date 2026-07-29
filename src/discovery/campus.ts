/** Main campus vs branch campus, from the federal OPEID.
 *
 * Why this exists: seven Kent State regional campuses were queued for
 * outreach alongside the main campus — eight near-identical emails into one
 * university system, each with the campus name in the subject line. Nothing
 * in the data distinguished them.
 *
 * Why OPEID and not the name: the last two digits of an OPEID are the branch
 * number, assigned by the Department of Education. Measured across the
 * tenant's 193 schools it flagged all 7 Kent regionals, excluded the main
 * campus, and produced zero false positives. Name matching was tried first
 * and rejected — `" at "` also matches "North Carolina State University at
 * Raleigh" (a main campus), and "Kent State University at Kent" is itself a
 * main campus. A name rule yielded 26 false positives, including every
 * Indiana University regional and both independent University of Michigan
 * campuses, all of which hold their own `…00` OPEID.
 *
 * Pure: no database, no file reads.
 */

/** The 6-digit institution prefix shared by a main campus and its branches.
 * `00305100` (Kent main) and `00305103` (Tuscarawas) both yield `003051`. */
export function opeidFamily(opeid: string | null | undefined): string | null {
  const digits = (opeid ?? "").trim();
  if (!/^\d{8}$/.test(digits)) return null;
  return digits.slice(0, 6);
}

/** The branch number: `00` for a main campus, `01`+ for a branch. */
export function opeidBranchSuffix(opeid: string | null | undefined): string | null {
  const digits = (opeid ?? "").trim();
  if (!/^\d{8}$/.test(digits)) return null;
  return digits.slice(6);
}

/** Is this institution a branch of another?
 *
 * `opeflag === 2` means "reported under a parent's OPEID" and catches the
 * handful of branches that share the parent's number outright instead of
 * taking a suffix (e.g. Indiana Institute of Technology's College of
 * Professional Studies).
 *
 * An unparseable or missing OPEID returns false: unknown is treated as a
 * main campus, because the cost of wrongly suppressing outreach to a real
 * prospect is higher than the cost of one duplicate email. */
export function isBranchCampus(
  opeid: string | null | undefined,
  opeflag: number | null | undefined,
): boolean {
  if (opeflag === 2) return true;
  const suffix = opeidBranchSuffix(opeid);
  if (suffix === null) return false;
  return suffix !== "00";
}

export interface CampusRow {
  id: string;
  opeid: string | null;
  opeflag?: number | null;
}

/** Match each branch to the main campus in its OPEID family.
 *
 * Returns only the pairs it is sure of. A branch whose parent is not in the
 * data set is still a branch — it simply has no parent to point at, and
 * saying so is better than inventing a link. */
export function linkBranchesToParents<T extends CampusRow>(
  rows: T[],
): { row: T; isBranch: boolean; parentId: string | null }[] {
  const mainByFamily = new Map<string, string>();
  for (const row of rows) {
    if (isBranchCampus(row.opeid, row.opeflag)) continue;
    const family = opeidFamily(row.opeid);
    if (family && !mainByFamily.has(family)) mainByFamily.set(family, row.id);
  }

  return rows.map((row) => {
    const branch = isBranchCampus(row.opeid, row.opeflag);
    const family = opeidFamily(row.opeid);
    const parentId = branch && family ? (mainByFamily.get(family) ?? null) : null;
    return { row, isBranch: branch, parentId };
  });
}
