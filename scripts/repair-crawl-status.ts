import "../src/env";
/**
 * Restore the honest crawl status for schools that were flattened to
 * `exhausted`.
 *
 * Before the fix in discover-contacts.ts, running out of enrichment tactics
 * overwrote `blocked`/`unreachable` with `exhausted`. Those mean very
 * different things to the person picking up the account: "their firewall
 * refuses us — paste the athletics URL" is actionable, "we found nothing"
 * is not. The Needs-research worklist was therefore telling the same story
 * about 17 accounts that genuinely block us as about the ones we simply
 * could not find anyone at.
 *
 * The evidence is still in `pages`: the homepage fetch recorded a status
 * code. 401/403/429 => blocked. 0 (timeout/DNS/TLS) or 5xx => unreachable.
 * Anything that returned readable pages stays `exhausted`.
 *
 * DRY RUN BY DEFAULT — pass --apply.
 *
 * Usage: pnpm tsx scripts/repair-crawl-status.ts [tenant-slug] [--apply]
 */
import { sql } from "../src/db/client";

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const slug = args.find((a) => !a.startsWith("--")) ?? "crm-demo";

  const [tenant] = await sql`SELECT id, name FROM tenants WHERE slug = ${slug}`;
  if (!tenant) throw new Error(`tenant '${slug}' not found`);

  // Worst status seen on the school's own domain decides the verdict: one
  // 403 among 404s still means they refused us.
  const rows = await sql`
    WITH dom AS (
      SELECT s.id, s.name,
             split_part(regexp_replace(regexp_replace(s.website_url,'^https?://',''),'^www\.',''),'/',1) AS domain
      FROM schools s
      WHERE s.tenant_id = ${tenant.id} AND s.crawl_status = 'exhausted' AND s.website_url IS NOT NULL
    )
    SELECT dom.id, dom.name, dom.domain,
           bool_or(p.status_code IN (401,403,429)) AS refused,
           bool_or(p.status_code = 0 OR p.status_code >= 500) AS broke,
           bool_or(p.text_content IS NOT NULL) AS readable
    FROM dom JOIN pages p ON p.domain = dom.domain
    GROUP BY dom.id, dom.name, dom.domain`;

  const plan: { id: string; name: string; status: string }[] = [];
  for (const row of rows) {
    if (row.readable) continue; // we could read the site: exhausted is honest
    if (row.refused) plan.push({ id: row.id, name: row.name, status: "blocked" });
    else if (row.broke) plan.push({ id: row.id, name: row.name, status: "unreachable" });
  }

  const counts = plan.reduce<Record<string, number>>((acc, p) => {
    acc[p.status] = (acc[p.status] ?? 0) + 1;
    return acc;
  }, {});
  console.log(`[repair] ${tenant.name}: ${plan.length} school(s) to correct`);
  for (const [status, count] of Object.entries(counts)) console.log(`  ${count} -> ${status}`);
  for (const p of plan.slice(0, 10)) console.log(`  - ${p.name}: ${p.status}`);
  if (plan.length > 10) console.log(`  … and ${plan.length - 10} more`);

  if (!apply) {
    console.log("[repair] dry run — re-run with --apply.");
    await sql.end();
    return;
  }

  for (const p of plan) {
    await sql`UPDATE schools SET crawl_status = ${p.status} WHERE id = ${p.id}`;
  }
  console.log(`[repair] updated ${plan.length} school(s)`);
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
