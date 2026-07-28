import "../src/env";
/**
 * Delete contacts whose local part is not a real local part.
 *
 * The obfuscated-email matcher ran backwards into adjacent page text on
 * whitespace-collapsed staff cards, producing addresses like
 * `phone734.487.8172ekido@emich.edu`. Those do not exist. Sending to them
 * hard-bounces, and hard bounces are what get a sending domain blocked —
 * so this is worth cleaning before sending is ever armed, not after.
 *
 * Uses the same `recoverLocalpart` the extractor now uses: a row is removed
 * when its local part is unrecoverable, and it is CORRECTED in place when
 * the real address can be recovered from it (that is the common case, and
 * it keeps the contact rather than losing a genuine person).
 *
 * SNAPSHOT FIRST, DRY RUN BY DEFAULT — pass --apply.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sql } from "../src/db/client";
import { recoverLocalpart } from "../src/crawler/extract";

interface Row {
  id: string;
  email: string;
  name: string | null;
  school: string;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const slug = args.find((a) => !a.startsWith("--")) ?? "crm-demo";

  const [tenant] = await sql`SELECT id, name FROM tenants WHERE slug = ${slug}`;
  if (!tenant) throw new Error(`tenant '${slug}' not found`);

  const rows = (await sql`
    SELECT c.id, c.email, c.name, s.name AS school
    FROM contacts c JOIN schools s ON s.id = c.school_id
    WHERE c.tenant_id = ${tenant.id} AND c.email IS NOT NULL`) as unknown as Row[];

  const fixes: { id: string; from: string; to: string }[] = [];
  const doomed: Row[] = [];

  for (const row of rows) {
    const at = row.email.lastIndexOf("@");
    if (at < 0) {
      doomed.push(row);
      continue;
    }
    const local = row.email.slice(0, at);
    const domain = row.email.slice(at + 1);
    const recovered = recoverLocalpart(local);
    if (!recovered || recovered.length > 40) {
      doomed.push(row);
    } else if (recovered !== local.toLowerCase()) {
      fixes.push({ id: row.id, from: row.email, to: `${recovered}@${domain}` });
    }
  }

  console.log(`[purge] ${tenant.name}: ${rows.length} contact(s) checked`);
  console.log(`  ${fixes.length} correctable, ${doomed.length} unrecoverable`);
  for (const f of fixes.slice(0, 8)) console.log(`  fix  ${f.from} -> ${f.to}`);
  for (const d of doomed.slice(0, 8)) console.log(`  drop ${d.email} (${d.school})`);

  if (!apply) {
    console.log("[purge] dry run — re-run with --apply.");
    await sql.end();
    return;
  }

  const dir = path.join(process.cwd(), ".data", "snapshots");
  mkdirSync(dir, { recursive: true });
  const [{ now }] = await sql<{ now: string }[]>`SELECT to_char(now(),'YYYYMMDD-HH24MISS') AS now`;
  writeFileSync(
    path.join(dir, `malformed-contacts-${slug}-${now}.json`),
    JSON.stringify({ fixes, doomed }, null, 2),
    "utf8",
  );

  for (const f of fixes) {
    // A corrected address may already exist on the same school; drop the
    // duplicate rather than fail the whole run.
    try {
      await sql`UPDATE contacts SET email = ${f.to} WHERE id = ${f.id}`;
    } catch {
      await sql`DELETE FROM contacts WHERE id = ${f.id}`;
    }
  }
  if (doomed.length > 0) {
    await sql`DELETE FROM contacts WHERE id IN ${sql(doomed.map((d) => d.id))}`;
  }
  console.log(`[purge] corrected ${fixes.length}, deleted ${doomed.length}`);
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
