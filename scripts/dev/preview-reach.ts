import "../../src/env";
/** Dry-run REACH drafting against real leads: prints each draft (or the
 * fallback reason) without writing a single email row. Model calls ARE
 * metered in ai_usage — that is the meter doing its job, not a leak.
 *
 * Usage: pnpm tsx scripts/dev/preview-reach.ts [tenant-slug] [count]
 * Requires an active ai_provider integration on the tenant (Settings → AI).
 */
import { and, desc, eq, isNull } from "drizzle-orm";
import { db, sql } from "../../src/db/client";
import { leads, schools, tenants } from "../../src/db/schema";
import { produceReachDraft } from "../../src/drafting/reach-draft";
import { getDetectedSignals, sendableContact } from "../../src/pipeline/steps/shared";

async function main() {
  const slug = process.argv[2] ?? "crm-demo";
  const count = Number(process.argv[3] ?? 3);

  const [tenant] = await db.select().from(tenants).where(eq(tenants.slug, slug));
  if (!tenant) throw new Error(`tenant ${slug} not found`);

  const rows = await db
    .select({ lead: leads, school: schools })
    .from(leads)
    .innerJoin(schools, eq(leads.schoolId, schools.id))
    .where(and(eq(leads.tenantId, tenant.id), isNull(schools.disqualifiedAt)))
    .orderBy(desc(leads.score))
    .limit(count * 4);

  let previewed = 0;
  const outcomes: string[] = [];

  for (const { lead, school } of rows) {
    if (previewed >= count) break;
    if (school.type === "company") continue;
    const contact = await sendableContact(tenant.id, school.id);
    if (!contact?.email) continue;

    const detectedSignals = await getDetectedSignals(school.id);
    previewed += 1;

    console.log(`\n=== ${school.name} (score ${lead.score}) → ${contact.name ?? contact.email} ===`);
    const started = Date.now();
    const result = await produceReachDraft({
      tenant: { id: tenant.id, name: tenant.name, settings: tenant.settings, branding: tenant.branding },
      school,
      lead,
      contact,
      connection: null,
      detectedSignals,
      trackingToken: "preview-token",
      baseUrl: "https://crm.digitaldisconnections.com",
      noteBodies: [],
    });
    const secs = ((Date.now() - started) / 1000).toFixed(1);

    if (result.ok) {
      outcomes.push(`${school.name}: OK (judge ${result.meta.judge?.total}/40, ${secs}s)`);
      console.log(`Subject: ${result.subject}`);
      console.log(`\n${result.bodyText}`);
      console.log(`\n[judge ${result.meta.judge?.total}/40 | evidence: ${result.meta.evidenceUsed.join(", ")}]`);
      if (result.meta.claimFlags.length) console.log(`[verify: ${result.meta.claimFlags.join("; ")}]`);
      console.log(`[why: ${result.meta.rationale}]`);
    } else {
      outcomes.push(`${school.name}: FALLBACK ${result.reason} (${secs}s)`);
      console.log(`FALLBACK → ${result.reason}${result.detail ? `: ${result.detail}` : ""}`);
    }
  }

  console.log(`\n---- summary ----`);
  for (const line of outcomes) console.log(line);
  await sql.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
