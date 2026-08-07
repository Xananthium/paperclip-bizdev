/** Structured lead summary from evidence rows — a template over data, not
 * generated prose. Guards decide whether drafting proceeds. */
import { eq, and } from "drizzle-orm";
import { db } from "@/db/client";
import { leads, contacts } from "@/db/schema";
import { enqueueJob, type Job } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { meetsDraftThreshold, normalizeThreshold } from "@/scoring/threshold";
import {
  ensureLead,
  getDetectedSignals,
  getPack,
  getSchool,
  getTenant,
  matchLane,
  packLanes,
  sendableContact,
} from "./shared";

function fillName(text: string, name: string): string {
  return text.replaceAll("{{client_name}}", name);
}

export async function buildSummaryStep(job: Job): Promise<void> {
  const schoolId = String(job.payload.schoolId ?? "");
  const school = await getSchool(schoolId);
  const tenant = await getTenant(job.tenantId);
  const lead = await ensureLead(job.tenantId, school.id);

  const contactRows = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.tenantId, job.tenantId), eq(contacts.schoolId, school.id)));

  // REACH evidence discipline: facts (scraped signals) are kept strictly
  // separate from inferences (the tentative relevance hypothesis) and from
  // named unknowns — the hypothesis is never presented as a fact. Detected
  // signals are read directly from `signals`/`signalDefs`, independent of
  // `leads.scoreBreakdown`'s shape (legacy array vs. new Explanation object).
  const detectedSignals = await getDetectedSignals(school.id);
  const uniqueSignals = Array.from(new Map(detectedSignals.map((s) => [s.key, s])).values());
  const esports = uniqueSignals.some((s) => s.key === "esports_program");
  const racing = uniqueSignals.some((s) => s.key === "sim_racing");

  // Hypothesis ladder: pack lane first (strongest detected signal wins —
  // the SAME matchLane used for template routing, so summary and draft
  // agree about the lane), then the existing hardcoded branches, preserved
  // verbatim for packs without config.lanes (the live esports pack).
  const pack = await getPack();
  const matchedLane = matchLane(packLanes(pack.config), uniqueSignals) ?? undefined;

  let hypothesis: string;
  let reasonsWrong: string;
  let unknowns: string;
  if (matchedLane?.hypothesis) {
    hypothesis = `${fillName(matchedLane.hypothesis, school.name)} — uncertain; this is an inference, not a stated priority.`;
    reasonsWrong =
      fillName(matchedLane.reasonsWrong ?? "", school.name) ||
      "The signal may be stale, already addressed in-house, or owned by no one; the current workflow may be working fine.";
    unknowns =
      matchedLane.unknowns ??
      "Who owns this decision; whether it is a current priority.";
  } else if (esports && !racing) {
    hypothesis = `Because ${school.name} runs an esports program but shows no sim-racing yet, they MAY be open to adding it as a next title — uncertain; this is an inference, not a stated priority.`;
    reasonsWrong =
      "May already offer sim racing off-site or through a club not reflected on the website; Esports may be student-run with no budget owner for new equipment.";
    unknowns = "Who owns the esports/activities budget; whether program expansion is a current priority.";
  } else if (esports && racing) {
    hypothesis = `${school.name} already shows both esports and sim-racing signals, so the open question is program depth/growth rather than initial interest — uncertain; this is an inference, not a stated priority.`;
    reasonsWrong =
      "Program growth may already be planned without needing outside help; Esports may be student-run with no budget owner.";
    unknowns = "Who owns the esports/activities budget; whether program expansion is a current priority.";
  } else {
    hypothesis = `${school.name} shows no esports or sim-racing signal yet, so any outreach is testing whether starting a program is even on their radar — uncertain; this is an inference, not a stated priority.`;
    reasonsWrong =
      "May already have plans not yet published on the school website; There may be no budget owner or administrative sponsor for a new program.";
    unknowns = "Who owns the esports/activities budget; whether program expansion is a current priority.";
  }

  const titled = contactRows.filter((c) => c.title);
  const contactsLine = contactRows.length
    ? `Contacts: ${contactRows.length} found${titled.length ? ` (incl. ${titled.map((c) => `${c.name ?? c.email} — ${c.title}`).slice(0, 3).join(", ")})` : ""}.`
    : "No contacts found.";

  const summary = [
    `Snapshot: ${school.name} (${school.type === "high_school" ? "high school" : "college"}${school.state ? `, ${school.state}` : ""}) — score ${lead.score}/100.`,
    ...(matchedLane ? [``, `Lane: ${matchedLane.label}.`] : []),
    "",
    uniqueSignals.length
      ? `Signals (fact): ${uniqueSignals.map((s) => s.label).join("; ")}.`
      : "Signals (fact): No qualifying signals detected.",
    "",
    `Relevance hypothesis (inference, tentative): ${hypothesis}`,
    "",
    `Reasons it may be wrong: ${reasonsWrong}`,
    "",
    `Critical unknowns: ${unknowns}`,
    "",
    contactsLine,
  ].join("\n");

  await db
    .update(leads)
    .set({ summary, updatedAt: new Date() })
    .where(eq(leads.id, lead.id));
  await emitActivity(job.tenantId, "summary_built", `Research summary ready for ${school.name}`, {
    schoolId: school.id,
    leadId: lead.id,
  });

  // Guards: only draft when the lead clears the tenant's score threshold AND
  // a verbatim-scraped (sendable) contact exists. Same setting and same
  // helper as the draft_email gate — one bar, tuned in Settings → Outreach.
  const threshold = normalizeThreshold(tenant.settings.minLeadScoreToDraft);
  const contact = await sendableContact(job.tenantId, school.id);
  if (meetsDraftThreshold(lead.score, threshold) && contact) {
    // Run-tagged so a refresh chain can re-reach drafting; draft_email's
    // own one-active-draft-per-lead guard prevents duplicates.
    const runTag = typeof job.payload.runTag === "string" && job.payload.runTag ? job.payload.runTag : null;
    await enqueueJob(job.tenantId, "draft_email", { schoolId: school.id }, {
      dedupeKey: `draft_email:${school.id}${runTag ? `:${runTag}` : ""}`,
    });
  } else {
    console.log(
      `[build_summary] ${school.name}: stopping (score ${lead.score} < ${threshold} or no sendable contact)`,
    );
  }
}
