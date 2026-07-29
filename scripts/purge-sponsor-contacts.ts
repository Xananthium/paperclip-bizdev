import "../src/env";
/**
 * Remove company contacts that the tightened rules would never have stored.
 *
 * Two faults, both found on the first real sponsor run:
 *
 *  - OFF-DOMAIN: "St. Louis Wheel" was credited with nancy@insightrocks.com,
 *    their web agency, linked from their own footer. The same failure as
 *    Hillsdale's conference-site contacts, in a place nothing guarded.
 *  - SHARED INBOX: customercare@, sales@, giftcards@, supplierdiversity@ —
 *    order desks and opt-out forms, reached because the first version of the
 *    company allowlist was too generous.
 *
 * DRY RUN BY DEFAULT — pass --apply.
 * Usage: pnpm tsx scripts/purge-sponsor-contacts.ts [tenant-slug] [--apply]
 */
import { sql } from "../src/db/client";
import { isGenericLocalpart } from "../src/crawler/contacts";
import { registrableDomain } from "../src/crawler/athletics";

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const slug = args.find((a) => !a.startsWith("--")) ?? "crm-demo";

  const [tenant] = await sql`SELECT id, name FROM tenants WHERE slug = ${slug}`;
  if (!tenant) throw new Error(`tenant '${slug}' not found`);

  const rows = await sql<
    {
      id: string;
      email: string;
      name: string | null;
      title: string | null;
      sourceUrl: string | null;
      school: string;
      website: string | null;
    }[]
  >`
    SELECT c.id, c.email, c.name, c.title, c.source_url AS "sourceUrl", s.name AS school, s.website_url AS website
    FROM contacts c
    JOIN schools s ON s.id = c.school_id
    WHERE c.tenant_id = ${tenant.id} AND s.type = 'company' AND c.email IS NOT NULL`;

  const doomed: { id: string; email: string; school: string; why: string }[] = [];
  for (const row of rows) {
    const at = row.email.lastIndexOf("@");
    const domain = at >= 0 ? registrableDomain(row.email.slice(at + 1)) : "";
    const own = row.website ? registrableDomain(new URL(row.website).hostname) : null;
    if (own && domain !== own) {
      doomed.push({ ...row, why: `off-domain (${domain} ≠ ${own})` });
      continue;
    }
    const local = row.email.slice(0, Math.max(at, 0));
    if (isGenericLocalpart(local, "company")) {
      doomed.push({ ...row, why: "shared inbox" });
      continue;
    }
    // No identified sponsorship role. Crawled company contacts now require
    // one. A hand-entered contact has no sourceUrl — a person vouched for
    // it, so it is exempt.
    if (!row.title && row.sourceUrl) {
      doomed.push({ ...row, why: "no sponsorship role identified" });
    }
  }

  console.log(`[purge] ${tenant.name}: ${rows.length} company contact(s), ${doomed.length} to remove`);
  for (const d of doomed) console.log(`  ${d.school}: ${d.email} — ${d.why}`);

  if (!apply) {
    console.log("[purge] dry run — re-run with --apply.");
    await sql.end();
    return;
  }

  for (const d of doomed) {
    // Emails reference contacts; a contact that was ever written to is left
    // alone rather than orphaning an audit trail.
    const [used] = await sql`SELECT 1 FROM emails WHERE contact_id = ${d.id} LIMIT 1`;
    if (used) {
      console.log(`  kept ${d.email} — an email already references it`);
      continue;
    }
    await sql`DELETE FROM contacts WHERE id = ${d.id}`;
  }
  console.log(`[purge] done`);
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
