import "../src/env";
/**
 * Bring the approvals queue in line with the tenant's current outreach
 * threshold (Settings → Outreach).
 *
 * The pipeline gates NEW drafts at draft time, but drafts written before a
 * threshold was set — or before it was raised — are already sitting in
 * pending_approval. This cancels the ones that no longer clear the bar.
 *
 * Cancels, never deletes: a cancelled draft keeps its body and its history,
 * so "what did we nearly send this school, and why did it stop?" stays
 * answerable. The lead itself is untouched and can still be worked by hand.
 *
 * DRY RUN BY DEFAULT — pass --apply to actually cancel.
 *
 * Usage:
 *   pnpm tsx scripts/apply-outreach-threshold.ts [tenant-slug] [--apply]
 */
import { sql } from "../src/db/client";
import { normalizeThreshold } from "../src/scoring/threshold";

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const slug = args.find((a) => !a.startsWith("--")) ?? "crm-demo";

  const [tenant] = await sql`SELECT id, name, settings FROM tenants WHERE slug = ${slug}`;
  if (!tenant) throw new Error(`tenant '${slug}' not found`);

  const threshold = normalizeThreshold(tenant.settings?.minLeadScoreToDraft);
  if (threshold <= 0) {
    console.log(`[threshold] ${tenant.name}: gate is off (0) — nothing to cancel.`);
    await sql.end();
    return;
  }

  const doomed = await sql`
    SELECT e.id, l.score, s.name AS school
    FROM emails e
    JOIN leads l ON l.id = e.lead_id
    JOIN schools s ON s.id = l.school_id
    WHERE e.tenant_id = ${tenant.id}
      AND e.status = 'pending_approval'
      AND l.score < ${threshold}
    ORDER BY l.score DESC`;

  console.log(
    `[threshold] ${tenant.name}: bar is ${threshold}; ${doomed.length} pending draft(s) below it.`,
  );
  for (const row of doomed.slice(0, 10)) {
    console.log(`  - ${row.school} (score ${row.score})`);
  }
  if (doomed.length > 10) console.log(`  … and ${doomed.length - 10} more`);

  if (!apply) {
    console.log("[threshold] dry run — re-run with --apply to cancel these.");
    await sql.end();
    return;
  }

  if (doomed.length > 0) {
    const ids = doomed.map((row) => String(row.id));
    await sql`UPDATE emails SET status = 'cancelled' WHERE id IN ${sql(ids)}`;
    await sql`
      INSERT INTO activity_events (tenant_id, type, message, meta)
      VALUES (
        ${tenant.id}, 'draft_created',
        ${`${doomed.length} draft(s) cancelled — below the ${threshold} outreach threshold`},
        ${JSON.stringify({ threshold, cancelled: doomed.length })}::jsonb
      )`;
  }

  console.log(`[threshold] cancelled ${doomed.length} draft(s).`);
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
