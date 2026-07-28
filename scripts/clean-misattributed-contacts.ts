import "../src/env";
/**
 * Remove contacts that the athletics tactic attributed to the wrong school.
 *
 * The first version of the tactic filtered mailto links but not the
 * addresses that contact extraction reads out of page TEXT, so anything on
 * a crawled athletics page could land on the account. On the live board
 * that produced 13 contacts on Hillsdale College scraped from the GMAC
 * conference site — a referee's yahoo.com address, the commissioner's
 * gmail.com, conference employees — plus a hospital sponsor's address on
 * Oakland University.
 *
 * The rule here is the corrected guardrail (see filterAthleticsContacts):
 *   - an address must be on the school's registrable domain, or on the
 *     source host's; and
 *   - the source host must have produced at least one address on the
 *     SCHOOL's domain, otherwise it is not that school's athletics site and
 *     everything from it goes.
 *
 * SNAPSHOT FIRST, DRY RUN BY DEFAULT — pass --apply to delete.
 *
 * Usage: pnpm tsx scripts/clean-misattributed-contacts.ts [tenant-slug] [--apply]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sql } from "../src/db/client";
import { registrableDomain } from "../src/crawler/athletics";

interface Row {
  id: string;
  school: string;
  school_domain: string | null;
  email: string;
  source_url: string | null;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const slug = args.find((a) => !a.startsWith("--")) ?? "crm-demo";

  const [tenant] = await sql`SELECT id, name FROM tenants WHERE slug = ${slug}`;
  if (!tenant) throw new Error(`tenant '${slug}' not found`);

  const rows = (await sql`
    SELECT c.id, s.name AS school, s.website_url AS school_domain, c.email, c.source_url
    FROM contacts c
    JOIN schools s ON s.id = c.school_id
    WHERE c.tenant_id = ${tenant.id} AND c.email IS NOT NULL AND c.source_url IS NOT NULL`) as unknown as Row[];

  const hostOf = (url: string | null): string => {
    if (!url) return "";
    try {
      return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    } catch {
      return "";
    }
  };
  const emailDomain = (email: string): string => {
    const at = email.lastIndexOf("@");
    return at < 0 ? "" : registrableDomain(email.slice(at + 1));
  };

  // Group by (school, source host) so the school-domain proof rule can be
  // evaluated per host, exactly as the live filter does.
  const groups = new Map<string, { schoolReg: string; hostReg: string; rows: Row[] }>();
  for (const row of rows) {
    const srcHost = hostOf(row.source_url);
    const schoolReg = registrableDomain(hostOf(row.school_domain));
    if (!srcHost || !schoolReg) continue;
    const hostReg = registrableDomain(srcHost);
    if (hostReg === schoolReg) continue; // on-domain crawl: not this script's business
    const key = `${row.school}|${hostReg}`;
    if (!groups.has(key)) groups.set(key, { schoolReg, hostReg, rows: [] });
    groups.get(key)!.rows.push(row);
  }

  const doomed: Row[] = [];
  for (const [key, group] of groups) {
    const hasProof = group.rows.some((r) => emailDomain(r.email) === group.schoolReg);
    for (const row of group.rows) {
      const dom = emailDomain(row.email);
      const belongs = dom === group.schoolReg || dom === group.hostReg;
      if (!hasProof || !belongs) doomed.push(row);
    }
    const kept = group.rows.length - doomed.filter((d) => `${d.school}|${group.hostReg}` === key).length;
    console.log(
      `  ${key}: ${group.rows.length} contact(s), school-domain proof=${hasProof}, keeping ${kept}`,
    );
  }

  console.log(`\n[clean] ${doomed.length} mis-attributed contact(s) to remove`);
  for (const row of doomed.slice(0, 12)) {
    console.log(`  - ${row.school}: ${row.email} (from ${hostOf(row.source_url)})`);
  }
  if (doomed.length > 12) console.log(`  … and ${doomed.length - 12} more`);

  if (!apply) {
    console.log("[clean] dry run — re-run with --apply to delete.");
    await sql.end();
    return;
  }
  if (doomed.length === 0) {
    await sql.end();
    return;
  }

  const dir = path.join(process.cwd(), ".data", "snapshots");
  mkdirSync(dir, { recursive: true });
  const [{ now }] = await sql<{ now: string }[]>`SELECT to_char(now(),'YYYYMMDD-HH24MISS') AS now`;
  const file = path.join(dir, `misattributed-contacts-${slug}-${now}.json`);
  writeFileSync(file, JSON.stringify(doomed, null, 2), "utf8");
  console.log(`[clean] snapshot written: ${file}`);

  await sql`DELETE FROM contacts WHERE id IN ${sql(doomed.map((d) => d.id))}`;
  console.log(`[clean] deleted ${doomed.length} contact(s)`);
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
