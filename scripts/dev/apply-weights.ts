import "../../src/env";
import { eq } from "drizzle-orm";
import { db, sql } from "../../src/db/client";
import { tenants, signalDefs, tenantWeights, schools, leads } from "../../src/db/schema";
import { scoreSchool } from "../../src/scoring/engine";
import { persistScore } from "../../src/scoring/persist";

const PROPOSED: Record<string, number> = {
  esports_program: 40,
  sim_racing: 50,
  simulators_owned: 30,
  stem_cte: 5,
  grants_funding: 15,
  league_membership: 10,
  nil_mention: 3,
  ea_titles: 8,
};

async function main() {
  const [tenant] = await db.select().from(tenants).where(eq(tenants.slug, "dxd-sales"));
  const defs = await db.select().from(signalDefs);
  let applied = 0;
  for (const def of defs) {
    const weight = PROPOSED[def.key];
    if (weight === undefined) continue;
    await db
      .insert(tenantWeights)
      .values({ tenantId: tenant.id, signalDefId: def.id, weight })
      .onConflictDoUpdate({
        target: [tenantWeights.tenantId, tenantWeights.signalDefId],
        set: { weight },
      });
    applied++;
    console.log(`  ${def.key}: ${def.defaultWeight} → ${weight}`);
  }
  console.log(`[weights] ${applied} tenant overrides applied`);

  // Re-score every researched lead with the new model.
  const rows = await db
    .select({ leadId: leads.id, schoolId: leads.schoolId, name: schools.name, old: leads.score })
    .from(leads)
    .innerJoin(schools, eq(leads.schoolId, schools.id))
    .where(eq(leads.tenantId, tenant.id));
  for (const row of rows) {
    const explanation = await scoreSchool(tenant.id, row.schoolId);
    await persistScore(tenant.id, row.leadId, explanation);
    const newScore = Math.round(explanation.score);
    if (newScore !== row.old) {
      console.log(`  rescored ${row.name}: ${row.old} → ${newScore} (${explanation.tier})`);
    }
  }
  console.log(`[weights] ${rows.length} leads rescored`);
  await sql.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
