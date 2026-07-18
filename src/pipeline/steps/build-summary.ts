/** Structured lead summary from evidence rows — a template over data, not
 * generated prose. Guards decide whether drafting proceeds. */
import { eq, and } from "drizzle-orm";
import { db } from "@/db/client";
import { leads, contacts } from "@/db/schema";
import { enqueueJob, type Job } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { ensureLead, getSchool, getTenant, sendableContact } from "./shared";

export async function buildSummaryStep(job: Job): Promise<void> {
  const schoolId = String(job.payload.schoolId ?? "");
  const school = await getSchool(schoolId);
  const tenant = await getTenant(job.tenantId);
  const lead = await ensureLead(job.tenantId, school.id);

  const contactRows = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.tenantId, job.tenantId), eq(contacts.schoolId, school.id)));

  const parts: string[] = [];
  parts.push(
    `${school.name} (${school.type === "high_school" ? "high school" : "college"}${school.state ? `, ${school.state}` : ""}) — score ${lead.score}/100.`,
  );
  const positives = lead.scoreBreakdown.filter((b) => b.weight > 0);
  if (positives.length) {
    parts.push(`Signals: ${positives.map((b) => b.label).join("; ")}.`);
  } else {
    parts.push("No qualifying signals detected.");
  }
  const titled = contactRows.filter((c) => c.title);
  if (contactRows.length) {
    parts.push(
      `Contacts: ${contactRows.length} found${titled.length ? ` (incl. ${titled.map((c) => `${c.name ?? c.email} — ${c.title}`).slice(0, 3).join(", ")})` : ""}.`,
    );
  } else {
    parts.push("No contacts found.");
  }

  await db
    .update(leads)
    .set({ summary: parts.join(" "), updatedAt: new Date() })
    .where(eq(leads.id, lead.id));
  await emitActivity(job.tenantId, "summary_built", `Research summary ready for ${school.name}`, {
    schoolId: school.id,
    leadId: lead.id,
  });

  // Guards: only draft when the lead clears the tenant's score threshold AND
  // a verbatim-scraped (sendable) contact exists.
  const threshold = tenant.settings.draftScoreThreshold ?? 30;
  const contact = await sendableContact(job.tenantId, school.id);
  if (lead.score >= threshold && contact) {
    await enqueueJob(job.tenantId, "draft_email", { schoolId: school.id }, {
      dedupeKey: `draft_email:${school.id}`,
    });
  } else {
    console.log(
      `[build_summary] ${school.name}: stopping (score ${lead.score} < ${threshold} or no sendable contact)`,
    );
  }
}
