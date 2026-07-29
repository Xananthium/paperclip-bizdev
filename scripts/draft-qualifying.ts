import "../src/env";
/**
 * Queue drafting for every lead that now clears the outreach threshold.
 *
 * Changing the threshold does not retro-draft: drafts are written by the
 * `draft_email` pipeline step, and leads skipped under the old bar were
 * skipped for good. Lowering the bar without this leaves the approvals
 * queue empty and the change looking like it did nothing.
 *
 * Only enqueues where a draft could actually be produced — score at or
 * above the bar, a sendable contact, the account not ruled out, and no
 * draft already awaiting approval (the step enforces one live draft per
 * lead; this just avoids queueing work that would be discarded).
 *
 * DRY RUN BY DEFAULT — pass --apply.
 * Usage: pnpm tsx scripts/draft-qualifying.ts [tenant-slug] [--apply]
 */
import { sql } from "../src/db/client";
import { GENERIC_LOCALPARTS } from "../src/crawler/contacts";

/** The single source of truth, imported rather than copied — a second list
 * here drifted from the real one and let `more@baker.edu` back through. */
const GENERIC = [...GENERIC_LOCALPARTS];

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const slug = args.find((a) => !a.startsWith("--")) ?? "crm-demo";

  const [tenant] = await sql`SELECT id, name, settings FROM tenants WHERE slug = ${slug}`;
  if (!tenant) throw new Error(`tenant '${slug}' not found`);
  const threshold = Number(tenant.settings?.minLeadScoreToDraft ?? 0);

  const targets = await sql`
    SELECT s.id AS school_id, s.name, l.score
    FROM leads l
    JOIN schools s ON s.id = l.school_id
    WHERE l.tenant_id = ${tenant.id}
      AND l.score >= ${threshold}
      AND s.disqualified_at IS NULL
      AND EXISTS (
        SELECT 1 FROM contacts c
        WHERE c.school_id = s.id
          AND c.email IS NOT NULL
          AND c.email_confidence = 'found'
          AND lower(split_part(c.email, '@', 1)) <> ALL(${GENERIC})
      )
      AND NOT EXISTS (
        SELECT 1 FROM emails e
        WHERE e.lead_id = l.id AND e.status = 'pending_approval'
      )
      -- A branch campus whose main campus is already being worked. The
      -- draft step enforces this too; repeating it here keeps the script
      -- from queueing jobs that would only be skipped, and from reporting
      -- work that is not going to happen.
      AND NOT (
        s.is_branch AND s.parent_school_id IS NOT NULL AND (
          EXISTS (
            SELECT 1 FROM emails pe
            JOIN leads pl ON pl.id = pe.lead_id
            WHERE pl.school_id = s.parent_school_id
              AND pe.status IN ('pending_approval','approved','sent')
          )
          -- or the parent is simply reachable: contacting the main campus
          -- is preferred, and checking only for an existing email made the
          -- rule depend on which campus the worker reached first.
          OR EXISTS (
            SELECT 1 FROM contacts pc
            WHERE pc.school_id = s.parent_school_id
              AND pc.email IS NOT NULL
              AND pc.email_confidence = 'found'
              AND lower(split_part(pc.email, '@', 1)) <> ALL(${GENERIC})
          )
        )
      )
    ORDER BY l.score DESC`;

  console.log(
    `[draft] ${tenant.name}: threshold ${threshold}, ${targets.length} lead(s) ready to draft`,
  );
  for (const t of targets.slice(0, 12)) console.log(`  ${String(t.score).padStart(3)}  ${t.name}`);
  if (targets.length > 12) console.log(`  … and ${targets.length - 12} more`);

  if (!apply) {
    console.log("[draft] dry run — re-run with --apply to queue drafting.");
    await sql.end();
    return;
  }

  const [{ now }] = await sql<{ now: string }[]>`SELECT to_char(now(),'YYYYMMDD-HH24MISS') AS now`;
  for (const t of targets) {
    await sql`
      INSERT INTO jobs (tenant_id, type, payload, dedupe_key, status)
      VALUES (${tenant.id}, 'draft_email',
              ${JSON.stringify({ schoolId: t.school_id })}::jsonb,
              ${`draft_email:${t.school_id}:${now}`}, 'pending')
      ON CONFLICT (dedupe_key) DO NOTHING`;
  }
  console.log(`[draft] queued ${targets.length} draft job(s)`);
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
