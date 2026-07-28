import "../src/env";
/**
 * Clear every prospect and everything derived from one, so the pipeline can
 * be watched from empty.
 *
 * WIPES (for one tenant): schools, leads, signals, contacts, emails,
 * email_events, notes, deals + collections/line items/stage history,
 * score snapshots/feedback, protected accounts, activity events, and the
 * discovery judgement cache (evaluated_sources) so previously-rejected
 * schools are reconsidered instead of silently skipped.
 *
 * KEEPS: the tenant itself, users/memberships, products (the catalog),
 * templates, tenant weights, email connections, integrations, settings.
 * Re-seeding the catalog after this is unnecessary.
 *
 * SNAPSHOT FIRST: every deleted row is written to a timestamped JSON file
 * under .data/snapshots/ before anything is removed. This is destructive
 * and irreversible in the database; the snapshot is the only way back.
 *
 * DRY RUN BY DEFAULT — pass --apply to actually delete.
 *
 * Usage:
 *   pnpm tsx scripts/reset-prospects.ts [tenant-slug] [--apply]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sql } from "../src/db/client";

/** Delete order: children before parents. Each entry is the table and the
 * SQL predicate that scopes it to the tenant's prospects. */
const PLAN: { table: string; where: string }[] = [
  { table: "email_events", where: "email_id IN (SELECT id FROM emails WHERE tenant_id = $1)" },
  { table: "emails", where: "tenant_id = $1" },
  { table: "notes", where: "lead_id IN (SELECT id FROM leads WHERE tenant_id = $1)" },
  { table: "deal_line_items", where: "tenant_id = $1" },
  { table: "deal_collections", where: "tenant_id = $1" },
  { table: "deal_stage_history", where: "tenant_id = $1" },
  { table: "deals", where: "tenant_id = $1" },
  { table: "score_feedback", where: "lead_id IN (SELECT id FROM leads WHERE tenant_id = $1)" },
  { table: "score_snapshots", where: "lead_id IN (SELECT id FROM leads WHERE tenant_id = $1)" },
  { table: "protected_accounts", where: "tenant_id = $1" },
  { table: "activity_events", where: "tenant_id = $1" },
  { table: "signals", where: "school_id IN (SELECT id FROM schools WHERE tenant_id = $1)" },
  { table: "contacts", where: "tenant_id = $1" },
  { table: "leads", where: "tenant_id = $1" },
  { table: "schools", where: "tenant_id = $1" },
  { table: "evaluated_sources", where: "tenant_id = $1" },
];

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const slug = args.find((a) => !a.startsWith("--")) ?? "crm-demo";

  const [tenant] = await sql`SELECT id, name FROM tenants WHERE slug = ${slug}`;
  if (!tenant) throw new Error(`tenant '${slug}' not found`);

  const counts: Record<string, number> = {};
  const snapshot: Record<string, unknown[]> = {};

  for (const step of PLAN) {
    const rows = await sql.unsafe(`SELECT * FROM ${step.table} WHERE ${step.where}`, [tenant.id]);
    counts[step.table] = rows.length;
    snapshot[step.table] = rows;
  }

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`[reset] ${tenant.name} (${slug}) — ${total} row(s) across ${PLAN.length} tables:`);
  for (const [table, count] of Object.entries(counts)) {
    if (count > 0) console.log(`  ${String(count).padStart(6)}  ${table}`);
  }

  if (!apply) {
    console.log("[reset] dry run — re-run with --apply to delete (a snapshot is written first).");
    await sql.end();
    return;
  }

  const dir = path.join(process.cwd(), ".data", "snapshots");
  mkdirSync(dir, { recursive: true });
  const [{ now }] = await sql<{ now: string }[]>`SELECT to_char(now(),'YYYYMMDD-HH24MISS') AS now`;
  const file = path.join(dir, `reset-${slug}-${now}.json`);
  writeFileSync(file, JSON.stringify({ tenant, counts, snapshot }, null, 2), "utf8");
  console.log(`[reset] snapshot written: ${file}`);

  for (const step of PLAN) {
    if (counts[step.table] === 0) continue;
    await sql.unsafe(`DELETE FROM ${step.table} WHERE ${step.where}`, [tenant.id]);
    console.log(`  deleted ${counts[step.table]} from ${step.table}`);
  }

  const [remaining] = await sql`
    SELECT
      (SELECT count(*)::int FROM schools WHERE tenant_id = ${tenant.id}) AS schools,
      (SELECT count(*)::int FROM leads   WHERE tenant_id = ${tenant.id}) AS leads,
      (SELECT count(*)::int FROM products WHERE tenant_id = ${tenant.id}) AS products`;
  console.log(
    `[reset] done. schools=${remaining.schools} leads=${remaining.leads} ` +
      `products=${remaining.products} (catalog intentionally kept)`,
  );
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
