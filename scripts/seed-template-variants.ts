import "../src/env";
/**
 * Additional wordings of the two outreach emails.
 *
 * Before this there was exactly one body per template key, so every school
 * with the same signal profile received a near-identical email — only the
 * greeting, the school name and one evidence sentence differed. At the
 * volume this pipeline now produces that reads as a mail merge to a person
 * and as bulk to a mailbox provider.
 *
 * Each variant is a genuinely different ANGLE, not a thesaurus pass:
 * rewording the same argument fools nobody. Every variant keeps the same
 * required slots, the same single evidence sentence, the unsubscribe link
 * and the postal address.
 *
 * Written to the crm-demo tenant so they override the pack defaults. Note
 * the selection rule in draft-email: if a tenant has ANY templates for a
 * key, only the tenant's are used — so this script must seed a complete set
 * including variant 0, never a partial one.
 *
 * IDEMPOTENT: upserts on (tenant, key, variant).
 * Usage: pnpm tsx scripts/seed-template-variants.ts [tenant-slug]
 */
import { sql } from "../src/db/client";

const SLOTS = [
  "contact_greeting",
  "school_name",
  "signal_evidence_sentence",
  "sender_signoff",
  "unsubscribe_url",
  "sender_postal_address",
];

/** NOTE: `contact_greeting` already contains the greeting word — the slot
 * resolves to "Hi Pat" (or "Hi there"). Writing "Hi {{contact_greeting}},"
 * renders "Hi Hi Pat," which is exactly what shipped the first time. */
const FOOTER =
  "\n\n{{sender_signoff}}\n\n—\nIf you'd rather not hear from me:\n{{unsubscribe_url}}\n{{sender_postal_address}}";

interface Variant {
  key: string;
  variant: number;
  subject: string;
  body: string;
}

const VARIANTS: Variant[] = [
  // ---- schools that already run esports -------------------------------
  {
    key: "intro_sim_racing",
    variant: 0,
    subject: "A sim racing question for {{school_name}}",
    body:
      "{{contact_greeting}},\n\n{{signal_evidence_sentence}}\n\n" +
      "I may be connecting the wrong dots, but it made me wonder whether sim racing is on your radar as the next title — a few programs have added it to reach students who never turned out for the traditional roster. How are you thinking about where the program grows from here?\n\n" +
      "If that's a live question, I can share a one-page look at how they approached it. If it isn't, I'm happy to be corrected." +
      FOOTER,
  },
  {
    key: "intro_sim_racing",
    variant: 1,
    subject: "One rig, a whole roster — {{school_name}}",
    body:
      "{{contact_greeting}},\n\n{{signal_evidence_sentence}}\n\n" +
      "The thing that surprises most programs about sim racing is the ratio: a single rig can carry an entire roster through a season, because races are short and drivers rotate. That makes it one of the cheaper titles to add per student competing.\n\n" +
      "Is roster capacity something you're thinking about for next season, or is the program sized about right as it is?" +
      FOOTER,
  },
  {
    key: "intro_sim_racing",
    variant: 2,
    subject: "Sim racing at {{school_name}} — worth a look?",
    body:
      "{{contact_greeting}},\n\n{{signal_evidence_sentence}}\n\n" +
      "Sim racing tends to come up for programs at that stage for an unglamorous reason: it is the title administrators and parents understand on sight, which makes the budget conversation shorter than it is for most esports titles.\n\n" +
      "Is that a conversation you're having at the moment? If not, I'll leave you be." +
      FOOTER,
  },

  // ---- schools with no esports program yet ----------------------------
  {
    key: "intro_no_esports_yet",
    variant: 0,
    subject: "Starting an esports program at {{school_name}}",
    body:
      "{{contact_greeting}},\n\n{{signal_evidence_sentence}}\n\n" +
      "Schools launching their first esports program increasingly start with sim racing: it's the one title parents and administrators immediately understand, it connects to STEM and CTE funding, and one rig serves a whole roster.\n\n" +
      "Is a program something {{school_name}} has considered, or is it not on the cards?" +
      FOOTER,
  },
  {
    key: "intro_no_esports_yet",
    variant: 1,
    subject: "The students who don't try out — {{school_name}}",
    body:
      "{{contact_greeting}},\n\n{{signal_evidence_sentence}}\n\n" +
      "The argument I hear most often for starting with sim racing isn't about racing at all — it's that it reaches the students who never turn out for a traditional team, without needing a new facility to do it.\n\n" +
      "Is reaching that group something you're actively working on? If it isn't a priority right now, no need to reply." +
      FOOTER,
  },
  {
    key: "intro_no_esports_yet",
    variant: 2,
    subject: "A smaller way in than most esports programs",
    body:
      "{{contact_greeting}},\n\n{{signal_evidence_sentence}}\n\n" +
      "Most schools I talk to assume an esports program means a lab full of PCs. Sim racing is usually a smaller commitment than that — a couple of rigs, a competition pathway, and coaching support — which is why it tends to be where programs start rather than where they end up.\n\n" +
      "Worth a short conversation, or is this the wrong time?" +
      FOOTER,
  },
];

async function main() {
  const slug = process.argv[2] ?? "crm-demo";
  const [tenant] = await sql`SELECT id, name FROM tenants WHERE slug = ${slug}`;
  if (!tenant) throw new Error(`tenant '${slug}' not found`);

  for (const v of VARIANTS) {
    const existing = await sql`
      SELECT id FROM email_templates
      WHERE tenant_id = ${tenant.id} AND key = ${v.key} AND variant = ${v.variant}`;
    if (existing.length > 0) {
      await sql`
        UPDATE email_templates
        SET subject_template = ${v.subject}, body_template = ${v.body},
            required_slots = ${JSON.stringify(SLOTS)}::jsonb
        WHERE id = ${existing[0].id}`;
    } else {
      await sql`
        INSERT INTO email_templates (tenant_id, key, variant, subject_template, body_template, required_slots)
        VALUES (${tenant.id}, ${v.key}, ${v.variant}, ${v.subject}, ${v.body},
                ${JSON.stringify(SLOTS)}::jsonb)`;
    }
  }

  const rows = await sql`
    SELECT key, count(*)::int AS variants FROM email_templates
    WHERE tenant_id = ${tenant.id} GROUP BY key ORDER BY key`;
  console.log(`[templates] ${tenant.name}:`);
  for (const r of rows) console.log(`  ${r.key}: ${r.variants} variant(s)`);
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
