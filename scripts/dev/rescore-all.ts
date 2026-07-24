/** Rescore every lead for a tenant under the current scoring engine (Wave 3
 * explainable priority model, @/scoring/engine + @/scoring/spec) and
 * persist the result via @/scoring/persist — the same write path used by
 * the pipeline and the feedback route.
 *
 *   pnpm tsx scripts/dev/rescore-all.ts [tenant-slug]
 *
 * Defaults to "dxd-sales" when no slug is given. Prints old -> new score,
 * tier, and eligibility for every lead so a demo tenant's board reflects
 * real breakdowns after a scoring-model change.
 */
import "../../src/env";
import { eq } from "drizzle-orm";
import { db, sql } from "../../src/db/client";
import { tenants, leads, schools } from "../../src/db/schema";
import { scoreSchool } from "../../src/scoring/engine";
import { persistScore } from "../../src/scoring/persist";

async function main() {
  const slug = process.argv[2] ?? "dxd-sales";

  const [tenant] = await db.select().from(tenants).where(eq(tenants.slug, slug));
  if (!tenant) {
    console.error(`no tenant with slug "${slug}"`);
    process.exit(1);
  }

  const rows = await db
    .select({
      leadId: leads.id,
      schoolId: leads.schoolId,
      name: schools.name,
      oldScore: leads.score,
    })
    .from(leads)
    .innerJoin(schools, eq(leads.schoolId, schools.id))
    .where(eq(leads.tenantId, tenant.id));

  console.log(`[rescore-all] tenant ${tenant.name} (${slug}) — ${rows.length} leads`);

  let rescored = 0;
  for (const row of rows) {
    const explanation = await scoreSchool(tenant.id, row.schoolId);
    await persistScore(tenant.id, row.leadId, explanation);
    const newScore = Math.round(explanation.score);
    console.log(
      `  ${row.name}: ${row.oldScore} -> ${newScore} (${explanation.tier}, eligible=${explanation.eligible})`,
    );
    rescored++;
  }

  console.log(`[rescore-all] ${rescored} leads rescored`);
  await sql.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
