import "../../src/env";
/** Render what a batch of leads would actually receive, without writing
 * anything. The number that matters is how many DISTINCT emails come out of
 * N leads — variety you cannot measure is variety you do not have. */
import { sql } from "../../src/db/client";
import { renderTemplate, buildEvidenceSentence } from "../../src/templates/render";
import { pickFor } from "../../src/templates/variants";

async function main() {
  const slug = process.argv[2] ?? "crm-demo";
  const show = process.argv.includes("--show");
  const [tenant] = await sql`SELECT id, name, branding FROM tenants WHERE slug = ${slug}`;

  const leads = await sql`
    SELECT l.id, s.name AS school, s.id AS school_id
    FROM leads l JOIN schools s ON s.id = l.school_id
    WHERE l.tenant_id = ${tenant.id} AND s.disqualified_at IS NULL
    ORDER BY l.score DESC LIMIT 40`;

  const bodies = new Set<string>();
  const subjects = new Set<string>();
  let shown = 0;

  for (const lead of leads) {
    const signals = await sql`
      SELECT sd.key, sd.label, sg.matched_text FROM signals sg
      JOIN signal_defs sd ON sd.id = sg.signal_def_id WHERE sg.school_id = ${lead.school_id}`;
    const detected = signals.map((s: Record<string, string>) => ({
      key: s.key, label: s.label, matchedText: s.matched_text,
    }));
    const key = detected.some((d) => d.key === "esports_program")
      ? "intro_sim_racing" : "intro_no_esports_yet";
    const pool = await sql`
      SELECT * FROM email_templates WHERE tenant_id = ${tenant.id} AND key = ${key}
      ORDER BY variant`;
    if (pool.length === 0) continue;
    const template = pickFor(lead.id, pool, "template") ?? pool[0];

    const rendered = renderTemplate({
      subjectTemplate: template.subject_template,
      bodyTemplate: template.body_template,
      requiredSlots: template.required_slots,
      slots: {
        contact_greeting: "Pat",
        school_name: lead.school,
        signal_evidence_sentence: buildEvidenceSentence(lead.school, detected, lead.id),
        sender_signoff: "JC\nInit Esports",
        sender_postal_address: tenant.branding?.postalAddress ?? "",
        unsubscribe_url: "https://crm.digitaldisconnections.com/api/u/xxx",
      },
    });
    // Blank the school name so we measure real wording variety, not the
    // trivial fact that the school name differs.
    bodies.add(rendered.text.split(lead.school).join("SCHOOL"));
    subjects.add(rendered.subject.split(lead.school).join("SCHOOL"));
    if (show && shown < 3) {
      console.log(`\n--- ${lead.school} [${key} v${template.variant}] ---`);
      console.log(`Subject: ${rendered.subject}\n`);
      console.log(rendered.text);
      shown++;
    }
  }

  console.log(`\n${leads.length} leads -> ${bodies.size} distinct bodies, ${subjects.size} distinct subjects`);
  await sql.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
