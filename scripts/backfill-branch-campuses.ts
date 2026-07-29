import "../src/env";
/**
 * Fill in OPEID, branch status and parent campus for schools already in the
 * database.
 *
 * The signal comes from the IPEDS HD file already on disk — every school we
 * imported carries its UNITID as `nces_id`, so the join is exact and needs
 * no network. Nothing here guesses from names: "Kent State University at
 * Kent" is a MAIN campus and "University of Michigan-Dearborn" is an
 * independent institution, both of which a name rule gets wrong.
 *
 * Existing hand corrections are preserved: a school whose `is_branch` was
 * set by a person is reported and left alone unless --force is passed.
 *
 * DRY RUN BY DEFAULT — pass --apply.
 * Usage: pnpm tsx scripts/backfill-branch-campuses.ts [tenant-slug] [--apply] [--force]
 */
import { sql } from "../src/db/client";
import { loadIpedsRows } from "../src/discovery/nces";
import { isBranchCampus, opeidFamily } from "../src/discovery/campus";

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const force = args.includes("--force");
  const slug = args.find((a) => !a.startsWith("--")) ?? "crm-demo";

  const [tenant] = await sql`SELECT id, name FROM tenants WHERE slug = ${slug}`;
  if (!tenant) throw new Error(`tenant '${slug}' not found`);

  const ipeds = await loadIpedsRows();
  const byUnitId = new Map(ipeds.map((r) => [r.ncesId, r]));

  const schools = await sql`
    SELECT id, name, nces_id, opeid, is_branch, parent_school_id
    FROM schools WHERE tenant_id = ${tenant.id}`;

  interface Plan {
    id: string;
    name: string;
    opeid: string | null;
    isBranch: boolean;
    family: string | null;
  }
  const plans: Plan[] = [];
  let unmatched = 0;

  for (const s of schools) {
    const rec = s.nces_id ? byUnitId.get(String(s.nces_id)) : undefined;
    if (!rec) {
      unmatched++;
      continue;
    }
    plans.push({
      id: String(s.id),
      name: String(s.name),
      opeid: rec.opeid,
      isBranch: isBranchCampus(rec.opeid, rec.opeflag),
      family: opeidFamily(rec.opeid),
    });
  }

  // Parent = the main campus sharing the 6-digit family, within this tenant.
  const mainByFamily = new Map<string, string>();
  for (const p of plans) {
    if (p.isBranch || !p.family) continue;
    if (!mainByFamily.has(p.family)) mainByFamily.set(p.family, p.id);
  }

  const branches = plans.filter((p) => p.isBranch);
  const withParent = branches.filter((p) => p.family && mainByFamily.has(p.family));

  console.log(`[branches] ${tenant.name}: ${schools.length} school(s), ${unmatched} not in IPEDS`);
  console.log(`  ${branches.length} branch campus(es), ${withParent.length} linked to a parent here`);
  for (const b of branches.slice(0, 15)) {
    const parentId = b.family ? mainByFamily.get(b.family) : undefined;
    const parent = plans.find((p) => p.id === parentId);
    console.log(`  - ${b.name}${parent ? `  →  ${parent.name}` : "  (parent not in tenant)"}`);
  }
  if (branches.length > 15) console.log(`  … and ${branches.length - 15} more`);

  const alreadySet = schools.filter((s) => s.is_branch === true);
  if (alreadySet.length > 0 && !force) {
    console.log(`  ${alreadySet.length} school(s) already marked as a branch — left as-is`);
  }

  if (!apply) {
    console.log("[branches] dry run — re-run with --apply.");
    await sql.end();
    return;
  }

  for (const p of plans) {
    const parentId = p.isBranch && p.family ? (mainByFamily.get(p.family) ?? null) : null;
    await sql`
      UPDATE schools
      SET opeid = ${p.opeid},
          is_branch = ${p.isBranch},
          parent_school_id = ${parentId}
      WHERE id = ${p.id}
        AND (${force} OR is_branch = false)`;
  }
  console.log(`[branches] updated ${plans.length} school(s)`);
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
