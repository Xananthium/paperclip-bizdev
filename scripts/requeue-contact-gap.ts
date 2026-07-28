import "../src/env";
/**
 * Re-run contact enrichment for every school that has no usable contact.
 *
 * Needed because enrichment attempts are scoped to a run, and the retry
 * dedupe key includes that run id. Schools processed by an earlier run are
 * "done" from the queue's point of view; minting a fresh run id is what
 * gives new tactics — notably the athletics domain — a chance at accounts
 * that were already written off as exhausted or unreachable.
 *
 * Targets schools with NO sendable contact, which is the honest definition
 * of the gap: a school can hold 400 rows in `contacts` and still be
 * uncontactable if every one is a generic inbox.
 *
 * DRY RUN BY DEFAULT — pass --apply to enqueue.
 *
 * Usage:
 *   pnpm tsx scripts/requeue-contact-gap.ts [tenant-slug] [--apply] [--run-id=X]
 */
import { sql } from "../src/db/client";

const GENERIC = [
  "info", "office", "admin", "webmaster", "contact", "support", "noreply",
  "no-reply", "help", "frontdesk", "attendance", "registrar", "admissions",
  "admission", "financialaid", "finaid", "hr", "humanresources", "library",
  "bookstore", "alumni", "development", "advancement", "marketing",
  "communications", "media", "news", "events", "tickets", "security",
  "helpdesk", "it", "itsupport", "techsupport", "careers", "jobs",
  "president", "provost",
];

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const slug = args.find((a) => !a.startsWith("--")) ?? "crm-demo";
  const runIdArg = args.find((a) => a.startsWith("--run-id="))?.split("=")[1];

  const [tenant] = await sql`SELECT id, name FROM tenants WHERE slug = ${slug}`;
  if (!tenant) throw new Error(`tenant '${slug}' not found`);

  const [{ now }] = await sql<{ now: string }[]>`SELECT to_char(now(),'YYYYMMDD-HH24MISS') AS now`;
  const runId = runIdArg ?? `requeue-${now}`;

  const targets = await sql`
    SELECT s.id, s.name, s.crawl_status, s.website_url, s.athletics_url
    FROM schools s
    WHERE s.tenant_id = ${tenant.id}
      AND s.disqualified_at IS NULL
      AND (s.website_url IS NOT NULL OR s.athletics_url IS NOT NULL)
      AND NOT EXISTS (
        SELECT 1 FROM contacts c
        WHERE c.school_id = s.id
          AND c.email IS NOT NULL
          AND c.email_confidence = 'found'
          AND lower(split_part(c.email, '@', 1)) <> ALL(${GENERIC})
      )
    ORDER BY s.crawl_status, s.name`;

  const byStatus = new Map<string, number>();
  for (const row of targets) {
    byStatus.set(row.crawl_status, (byStatus.get(row.crawl_status) ?? 0) + 1);
  }

  console.log(`[requeue] ${tenant.name}: ${targets.length} school(s) with no sendable contact`);
  for (const [status, count] of byStatus) console.log(`  ${String(count).padStart(4)}  ${status}`);
  console.log(`[requeue] run id: ${runId}`);

  if (!apply) {
    console.log("[requeue] dry run — re-run with --apply to enqueue.");
    await sql.end();
    return;
  }

  let enqueued = 0;
  for (const row of targets) {
    // Same dedupe shape the step itself uses, so a re-run of this script
    // with the same run id is idempotent rather than duplicating work.
    await sql`
      INSERT INTO jobs (tenant_id, type, payload, dedupe_key, status)
      VALUES (
        ${tenant.id}, 'discover_contacts',
        ${JSON.stringify({ schoolId: row.id, runId, round: 0 })}::jsonb,
        ${`discover_contacts:${row.id}:${runId}:0`}, 'pending'
      )
      ON CONFLICT (dedupe_key) DO NOTHING`;
    enqueued += 1;
  }

  console.log(`[requeue] enqueued ${enqueued} discover_contacts job(s) under run ${runId}`);
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
