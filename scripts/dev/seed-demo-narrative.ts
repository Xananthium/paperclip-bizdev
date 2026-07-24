import "../../src/env";
/**
 * Demo-narrative seed for the crm-demo tenant (Monday walkthrough).
 *
 * Makes the demo's story surfaces non-zero WITHOUT sending anything:
 *  - 5 outreach emails in sent / opened / replied states (content copied from
 *    the lead's own real draft), staggered over the past week
 *  - 3 protected-account registrations: 2 accepted (the contract's 24-month
 *    protection window), 1 pending Init review (5-business-day clock)
 *  - matching backdated activity_events so the Live feed tells the story
 *
 * SAFE: pure DB inserts. The send kill switch stays off; nothing leaves the
 * box. IDEMPOTENT: guarded by the demo-narrative- tracking-token prefix —
 * re-running is a no-op.
 */
import { sql } from "../../src/db/client";

const DAY = 24 * 60 * 60 * 1000;
// ISO strings, not Date objects — postgres.js binds these cleanly as
// timestamptz text params.
const ago = (days: number, hours = 0) =>
  new Date(Date.now() - days * DAY - hours * 3600 * 1000).toISOString();
const plus = (iso: string, days: number) =>
  new Date(new Date(iso).getTime() + days * DAY).toISOString();

async function main() {
  const [tenant] = await sql`SELECT id FROM tenants WHERE slug = 'crm-demo'`;
  if (!tenant) throw new Error("crm-demo tenant not found");
  const tid = tenant.id;

  const [{ count: already }] = await sql`
    SELECT count(*)::int AS count FROM emails
    WHERE tenant_id = ${tid} AND tracking_token LIKE 'demo-narrative-%'`;
  if (already > 0) {
    console.log(`[narrative] already seeded (${already} rows) — no-op`);
    await sql.end();
    return;
  }

  const [demoUser] = await sql`
    SELECT u.id FROM users u
    JOIN memberships m ON m.user_id = u.id
    WHERE m.tenant_id = ${tid} ORDER BY u.created_at LIMIT 1`;
  if (!demoUser) throw new Error("no user with a crm-demo membership");

  // Top leads that have BOTH a real pending draft (for authentic copy) and a
  // contact — the same accounts an operator would actually have worked.
  const candidates = await sql`
    SELECT DISTINCT ON (l.id)
      l.id AS lead_id, l.school_id, s.name AS school_name,
      e.subject, e.body_text, e.body_html, e.template_id,
      c.id AS contact_id, c.name AS contact_name, c.email AS contact_email
    FROM leads l
    JOIN schools s ON s.id = l.school_id
    JOIN emails e ON e.lead_id = l.id AND e.status = 'pending_approval'
    JOIN contacts c ON c.id = e.contact_id
    WHERE l.tenant_id = ${tid}
    ORDER BY l.id, e.created_at DESC`;
  const top = candidates
    .sort((a: { school_name: string }, b: { school_name: string }) =>
      a.school_name.localeCompare(b.school_name))
    .slice(0, 5);
  if (top.length < 5) throw new Error(`only ${top.length} draft-bearing leads found`);

  // Timeline: oldest sent 6 days ago … newest yesterday.
  // 3 of 5 opened; 1 of those replied.
  const plan = [
    { sentDaysAgo: 6, opened: true, replied: true },
    { sentDaysAgo: 5, opened: true, replied: false },
    { sentDaysAgo: 4, opened: false, replied: false },
    { sentDaysAgo: 2, opened: true, replied: false },
    { sentDaysAgo: 1, opened: false, replied: false },
  ];

  for (let i = 0; i < plan.length; i++) {
    const p = plan[i];
    const lead = top[i];
    const sentAt = ago(p.sentDaysAgo, 3 + i);
    const openedAt = p.opened ? ago(p.sentDaysAgo, 1) : null;
    const repliedAt = p.replied ? ago(p.sentDaysAgo - 1, 6) : null;
    const token = `demo-narrative-${i + 1}`;

    await sql`
      INSERT INTO emails (tenant_id, lead_id, contact_id, template_id, subject,
        body_html, body_text, status, tracking_token, sent_at, opened_at,
        replied_at, created_at)
      VALUES (${tid}, ${lead.lead_id}, ${lead.contact_id}, ${lead.template_id},
        ${lead.subject}, ${lead.body_html}, ${lead.body_text}, 'sent', ${token},
        ${sentAt}, ${openedAt}, ${repliedAt}, ${sentAt})`;

    const who = lead.contact_name ?? lead.contact_email;
    await sql`
      INSERT INTO activity_events (tenant_id, school_id, lead_id, type, message, meta, created_at)
      VALUES (${tid}, ${lead.school_id}, ${lead.lead_id}, 'email_sent',
        ${"Email sent to " + who + " (" + lead.school_name + ")"}, '{}', ${sentAt})`;
    if (openedAt) {
      await sql`
        INSERT INTO activity_events (tenant_id, school_id, lead_id, type, message, meta, created_at)
        VALUES (${tid}, ${lead.school_id}, ${lead.lead_id}, 'email_opened',
          ${lead.school_name + " opened the intro email"}, '{}', ${openedAt})`;
    }
    if (repliedAt) {
      await sql`
        INSERT INTO activity_events (tenant_id, school_id, lead_id, type, message, meta, created_at)
        VALUES (${tid}, ${lead.school_id}, ${lead.lead_id}, 'email_replied',
          ${who + " replied — wants to talk esports program details"}, '{}', ${repliedAt})`;
      await sql`UPDATE leads SET stage = 'replied' WHERE id = ${lead.lead_id}`;
    }
    console.log(`[narrative] ${lead.school_name}: sent${openedAt ? " → opened" : ""}${repliedAt ? " → REPLIED" : ""}`);
  }

  // ---- protected-account registrations (the contract's attribution story) --
  // 2 accepted (24-month protection), 1 pending Init's 5-business-day review.
  const protectable = await sql`
    SELECT l.school_id, s.name AS school_name, l.id AS lead_id
    FROM leads l JOIN schools s ON s.id = l.school_id
    WHERE l.tenant_id = ${tid} AND l.score >= 40
      AND l.school_id NOT IN (SELECT school_id FROM protected_accounts WHERE tenant_id = ${tid})
    ORDER BY l.score DESC LIMIT 3`;
  if (protectable.length < 3) throw new Error("not enough high-score schools to protect");

  const regPlan = [
    { reg: 21, status: "accepted" },
    { reg: 12, status: "accepted" },
    { reg: 1, status: "pending_review" },
  ];
  for (let i = 0; i < regPlan.length; i++) {
    const r = regPlan[i];
    const s = protectable[i];
    const registeredAt = ago(r.reg, 5);
    const reviewDueAt = plus(registeredAt, 7); // ~5 business days
    const decided = r.status === "accepted";
    const decidedAt = decided ? plus(registeredAt, 2) : null;
    // Contract: later of 24 months from registration / 12 from last activity.
    // NOT NULL in schema — a pending registration carries the provisional
    // 24-month expiry from its registration date.
    const expiresAt = plus(registeredAt, 730);

    await sql`
      INSERT INTO protected_accounts (tenant_id, school_id, protected_by_user_id,
        status, registered_at, review_due_at, decided_at, decided_by_user_id,
        last_activity_at, protection_expires_at, created_at, updated_at)
      VALUES (${tid}, ${s.school_id}, ${demoUser.id}, ${r.status}, ${registeredAt},
        ${reviewDueAt}, ${decidedAt}, ${decided ? demoUser.id : null},
        ${ago(r.reg - 1)}, ${expiresAt}, ${registeredAt}, ${decidedAt ?? registeredAt})`;

    await sql`
      INSERT INTO activity_events (tenant_id, school_id, lead_id, type, message, meta, created_at)
      VALUES (${tid}, ${s.school_id}, ${s.lead_id}, 'account_registered',
        ${s.school_name + " registered for account protection"}, '{}', ${registeredAt})`;
    if (decided) {
      await sql`
        INSERT INTO activity_events (tenant_id, school_id, lead_id, type, message, meta, created_at)
        VALUES (${tid}, ${s.school_id}, ${s.lead_id}, 'protection_accepted',
          ${s.school_name + " accepted — protected for 24 months"}, '{}', ${decidedAt})`;
    }
    console.log(`[narrative] protection: ${s.school_name} → ${r.status}`);
  }

  console.log("[narrative] done");
  await sql.end();
}

main().catch((e) => { console.error("[narrative] failed:", e); process.exit(1); });
