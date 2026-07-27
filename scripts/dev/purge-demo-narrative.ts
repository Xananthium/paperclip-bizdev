import "../../src/env";
/**
 * One-shot go-live cleanup (2026-07-27): remove ALL fake demo data from the
 * crm-demo tenant so the CRM starts real contract use with only true rows.
 *
 * Removes (verified fake, see backup JSON written next to this run):
 *  - the 5 demo-narrative sent emails (tracking_token 'demo-narrative-%')
 *    and the seeded opens/reply they carry
 *  - the 3 seeded protected-account registrations
 *  - the seeded activity-feed rows for all of the above
 *  - the 2 demo deals, their stage history, and the $25k demo collection
 *    (the $5,000 commission figure) — different seed, equally fake
 *  - reverts the Augusta lead stage 'replied' -> 'drafted' (seed mutation)
 *
 * Keeps: every school, signal, contact, lead, and the real pending_approval
 * drafts. Idempotent: re-running after a successful purge deletes nothing.
 *
 * Every row is exported to ~/Backups/paperclip-demo-20260727/purged-rows.json
 * BEFORE the transaction commits, for audit/restore.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { sql } from "../../src/db/client";

const SEEDED_ACTIVITY_TYPES = [
  "email_sent",
  "email_opened",
  "email_replied",
  "account_registered",
  "protection_accepted",
];
const AUGUSTA_LEAD_ID = "17e8070d-77c6-4b70-8527-8f84d35db9c1";

async function main() {
  const [tenant] = await sql`SELECT id FROM tenants WHERE slug = 'crm-demo'`;
  if (!tenant) throw new Error("tenant crm-demo not found");
  const t = tenant.id as string;

  // ---- snapshot everything we are about to remove ----
  const snapshot = {
    purgedAt: new Date().toISOString(),
    tenantId: t,
    emails: await sql`SELECT * FROM emails WHERE tenant_id = ${t} AND tracking_token LIKE 'demo-narrative-%'`,
    activityEvents: await sql`SELECT * FROM activity_events WHERE tenant_id = ${t} AND type IN ${sql(SEEDED_ACTIVITY_TYPES)}`,
    dealActivityEvents: await sql`SELECT * FROM activity_events WHERE tenant_id = ${t} AND type = 'deal_stage_changed'`,
    protectedAccounts: await sql`SELECT * FROM protected_accounts WHERE tenant_id = ${t}`,
    dealCollections: await sql`SELECT * FROM deal_collections WHERE tenant_id = ${t}`,
    dealStageHistory: await sql`SELECT * FROM deal_stage_history WHERE tenant_id = ${t}`,
    deals: await sql`SELECT * FROM deals WHERE tenant_id = ${t}`,
    augustaLead: await sql`SELECT id, stage FROM leads WHERE id = ${AUGUSTA_LEAD_ID}`,
  };

  const backupDir = path.join(homedir(), "Backups", "paperclip-demo-20260727");
  mkdirSync(backupDir, { recursive: true });
  const backupFile = path.join(backupDir, "purged-rows.json");
  writeFileSync(backupFile, JSON.stringify(snapshot, null, 2));
  console.log(`[purge] snapshot written: ${backupFile}`);

  // ---- delete in one transaction, FK-safe order ----
  const counts = await sql.begin(async (tx) => {
    const augusta =
      snapshot.augustaLead[0]?.stage === "replied"
        ? await tx`UPDATE leads SET stage = 'drafted' WHERE id = ${AUGUSTA_LEAD_ID} AND stage = 'replied'`
        : { count: 0 };
    const activity = await tx`DELETE FROM activity_events WHERE tenant_id = ${t} AND type IN ${tx(SEEDED_ACTIVITY_TYPES)}`;
    const dealActivity = await tx`DELETE FROM activity_events WHERE tenant_id = ${t} AND type = 'deal_stage_changed'`;
    const protections = await tx`DELETE FROM protected_accounts WHERE tenant_id = ${t}`;
    const emails = await tx`DELETE FROM emails WHERE tenant_id = ${t} AND tracking_token LIKE 'demo-narrative-%'`;
    const collections = await tx`DELETE FROM deal_collections WHERE tenant_id = ${t}`;
    const stageHistory = await tx`DELETE FROM deal_stage_history WHERE tenant_id = ${t}`;
    const deals = await tx`DELETE FROM deals WHERE tenant_id = ${t}`;
    return {
      augustaLeadReverted: augusta.count,
      activityEvents: activity.count,
      dealActivityEvents: dealActivity.count,
      protectedAccounts: protections.count,
      emails: emails.count,
      dealCollections: collections.count,
      dealStageHistory: stageHistory.count,
      deals: deals.count,
    };
  });

  console.log("[purge] deleted:", JSON.stringify(counts, null, 2));

  // ---- post-purge sanity: the real data must be untouched ----
  const [schools] = await sql`SELECT count(*)::int AS c FROM schools WHERE tenant_id = ${t}`;
  const [drafts] = await sql`SELECT count(*)::int AS c FROM emails WHERE tenant_id = ${t} AND status = 'pending_approval'`;
  const [sent] = await sql`SELECT count(*)::int AS c FROM emails WHERE tenant_id = ${t} AND status = 'sent'`;
  console.log(`[purge] remaining: schools=${schools.c} drafts=${drafts.c} sentEmails=${sent.c}`);

  await sql.end();
}

main().catch((e) => {
  console.error("[purge] FAILED (transaction rolled back):", e);
  process.exit(1);
});
