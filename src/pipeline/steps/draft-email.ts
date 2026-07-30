/** Draft the outreach email. Two paths produce one pending_approval row:
 *
 *   REACH (LLM)  — when the tenant opted in, the pilot cap has room, and the
 *                  draft survives lint + judge. Evidence-grounded prose,
 *                  provenance stored in reach_meta.
 *   template     — the deterministic render, exactly as before REACH
 *                  existed. Also the fallback for EVERY REACH failure, with
 *                  the reason logged to the activity feed.
 *
 * Either way the automated pipeline ENDS here — a human approves in the UI
 * before send_email is ever enqueued. */
import { randomBytes } from "node:crypto";
import { and, asc, count, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { db } from "@/db/client";
import { emails, emailTemplates, emailConnections, leads, notes } from "@/db/schema";
import { produceReachDraft } from "@/drafting/reach-draft";
import { renderTemplate } from "@/templates/render";
import { buildSlots } from "@/templates/slots";
import { pickFor } from "@/templates/variants";
import { emitActivity } from "@/activity/emit";
import { meetsDraftThreshold, normalizeThreshold } from "@/scoring/threshold";
import type { Job } from "@/worker/queue";
import {
  ensureLead,
  getDetectedSignals,
  getPack,
  getSchool,
  getTenant,
  sendableContact,
  setLeadStage,
} from "./shared";

export async function draftEmailStep(job: Job): Promise<void> {
  const schoolId = String(job.payload.schoolId ?? "");
  const school = await getSchool(schoolId);
  const tenant = await getTenant(job.tenantId);
  const pack = await getPack();
  const lead = await ensureLead(job.tenantId, school.id);

  // Belt and braces: crawl and enrichment already skip disqualified
  // schools, but this is the gate immediately before an email exists, and
  // a stale queued job must not slip a draft through after someone ruled
  // the account out.
  if (school.disqualifiedAt) {
    console.log(`[draft_email] ${school.name}: disqualified, not drafting`);
    return;
  }

  // Sponsor companies stop here until there are templates written for
  // them.
  //
  // Every template in the system is school-shaped, and the choice below is
  // a hardcoded binary on one education signal: a company with no esports
  // programme — which is all of them — would be sent
  // "intro_no_esports_yet", opening with a line about not seeing an esports
  // or sim racing programme at Domino's Pizza. Sending is armed, so this is
  // a real email to a real marketing manager, not a hypothetical.
  //
  // A SKIP, not a disqualification: these are good prospects and the drafts
  // are wanted. They become eligible the moment sponsor templates exist.
  if (school.type === "company") {
    console.log(`[draft_email] ${school.name}: sponsor account, no sponsor template yet`);
    await emitActivity(
      job.tenantId,
      "draft_created",
      `${school.name} is ready to contact, but there is no sponsor template yet — not drafted`,
      { schoolId: school.id, leadId: lead.id, meta: { reason: "no_sponsor_template" } },
    );
    return;
  }

  const contact = await sendableContact(job.tenantId, school.id);
  if (!contact || !contact.email) {
    console.log(`[draft_email] ${school.name}: no sendable contact, skipping`);
    return;
  }

  // Campus hierarchy gate. Seven Kent State regional campuses were queued
  // alongside the main campus — eight near-identical emails into one
  // university system, each naming its campus in the subject line.
  //
  // A SKIP, not a disqualification: some regional campuses buy
  // independently, and this is reversible from the queue. It only holds
  // while the parent is actually being worked; once the parent's email is
  // cancelled or has run its course, the branch becomes eligible again.
  if (school.isBranch && school.parentSchoolId) {
    const [parentEmail] = await db
      .select({ id: emails.id })
      .from(emails)
      .innerJoin(leads, eq(emails.leadId, leads.id))
      .where(
        and(
          eq(leads.schoolId, school.parentSchoolId),
          inArray(emails.status, ["pending_approval", "approved", "sent"]),
        ),
      );
    // Checking only for an EXISTING parent email makes the rule
    // order-dependent: queue a whole batch at once and whichever campus the
    // worker happens to reach first wins. Kent State at Tuscarawas got a
    // draft that way. So a branch also stands down when the parent is
    // merely REACHABLE — if we can contact the main campus, we contact the
    // main campus.
    const parentReachable = parentEmail ? true : Boolean(
      await sendableContact(job.tenantId, school.parentSchoolId),
    );
    if (parentReachable) {
      console.log(`[draft_email] ${school.name}: parent campus already contacted, skipping`);
      await emitActivity(
        job.tenantId,
        "draft_created",
        `${school.name} skipped — we can reach its main campus instead`,
        { schoolId: school.id, leadId: lead.id, meta: { reason: "branch_campus" } },
      );
      return;
    }
  }

  // Outreach quality gate. Below the tenant's bar the lead stops here: no
  // draft, nothing in the approvals queue. Logged to the activity feed so a
  // silent board is explainable ("why did nothing draft?") rather than
  // looking like a broken pipeline.
  const threshold = normalizeThreshold(tenant.settings.minLeadScoreToDraft);
  if (!meetsDraftThreshold(lead.score, threshold)) {
    console.log(
      `[draft_email] ${school.name}: score ${lead.score} below threshold ${threshold}, skipping`,
    );
    await emitActivity(
      job.tenantId,
      "lead_scored",
      `${school.name} scored ${lead.score} — below the ${threshold} outreach threshold, not drafted`,
      { schoolId: school.id, leadId: lead.id, meta: { score: lead.score, threshold } },
    );
    return;
  }

  // One active draft per lead.
  const existing = await db
    .select({ id: emails.id })
    .from(emails)
    .where(and(eq(emails.leadId, lead.id), eq(emails.status, "pending_approval")));
  if (existing.length > 0) return;

  // Detected signals are read directly from `signals`/`signalDefs`,
  // independent of `leads.scoreBreakdown`'s shape (legacy array vs. new
  // Explanation object).
  const detectedSignals = await getDetectedSignals(school.id);

  // Oldest active connection wins — deterministic when a tenant has both a
  // Gmail and a Microsoft mailbox connected (same rule at all four
  // connection-selection sites).
  const [connection] = await db
    .select()
    .from(emailConnections)
    .where(
      and(
        eq(emailConnections.tenantId, job.tenantId),
        eq(emailConnections.status, "active"),
      ),
    )
    .orderBy(asc(emailConnections.createdAt));
  const trackingToken = randomBytes(16).toString("base64url");
  const baseUrl = process.env.APP_BASE_URL ?? "http://localhost:3200";

  // ---- REACH (LLM) path -------------------------------------------------
  // Opt-in, pilot-capped, and allowed to fail: any failure records its
  // reason and drops through to the deterministic template path below, so
  // switching REACH on can slow nothing down and break nothing.
  let reachFallback: string | null = null;
  if (tenant.settings.reachDraftingEnabled) {
    const cap = tenant.settings.reachPilotCap ?? 30;
    const [drafted] = await db
      .select({ n: count() })
      .from(emails)
      .where(and(eq(emails.tenantId, job.tenantId), eq(emails.draftSource, "reach")));
    if ((drafted?.n ?? 0) >= cap) {
      reachFallback = `pilot_cap_reached: ${drafted?.n}/${cap}`;
    } else {
      const noteRows = await db
        .select({ body: notes.body })
        .from(notes)
        .where(eq(notes.leadId, lead.id))
        .orderBy(desc(notes.createdAt))
        .limit(5);

      const reach = await produceReachDraft({
        tenant: { id: tenant.id, name: tenant.name, settings: tenant.settings, branding: tenant.branding },
        school,
        lead,
        contact,
        connection,
        detectedSignals,
        trackingToken,
        baseUrl,
        noteBodies: noteRows.map((n) => n.body),
      });

      if (reach.ok) {
        await db.insert(emails).values({
          tenantId: job.tenantId,
          leadId: lead.id,
          contactId: contact.id,
          connectionId: connection?.id,
          templateId: null,
          subject: reach.subject,
          bodyHtml: reach.bodyHtml,
          bodyText: reach.bodyText,
          status: "pending_approval",
          trackingToken,
          draftSource: "reach",
          reachMeta: reach.meta,
        });
        await setLeadStage(lead.id, "drafted");
        await db.update(leads).set({ updatedAt: new Date() }).where(eq(leads.id, lead.id));
        console.log(
          `[draft_email] ${school.name}: REACH draft ready for approval (${contact.email}) ` +
            `[judge ${reach.meta.judge?.total}/40]`,
        );
        await emitActivity(
          job.tenantId,
          "draft_created",
          `REACH draft ready for ${school.name} → ${contact.name ?? contact.email} — awaiting your approval`,
          {
            schoolId: school.id,
            leadId: lead.id,
            meta: { draftSource: "reach", judgeTotal: reach.meta.judge?.total },
          },
        );
        return;
      }

      reachFallback = `${reach.reason}${reach.detail ? `: ${reach.detail}` : ""}`;
      console.log(`[draft_email] ${school.name}: REACH fell back to template (${reachFallback})`);
    }
  }

  // ---- deterministic template path ---------------------------------------
  const hasEsports = detectedSignals.some((s) => s.key === "esports_program");
  const templateKey = hasEsports ? "intro_sim_racing" : "intro_no_esports_yet";

  // Tenant-specific template override wins over the pack default.
  const templates = await db
    .select()
    .from(emailTemplates)
    .where(
      and(
        eq(emailTemplates.key, templateKey),
        or(eq(emailTemplates.tenantId, job.tenantId), isNull(emailTemplates.tenantId)),
      ),
    );
  // A tenant that has written ANY template for this key gets only its own.
  // Mixing a customised wording with our pack defaults would put words the
  // tenant never approved into their outreach.
  const tenantOwn = templates.filter((t) => t.tenantId === job.tenantId);
  const pool = tenantOwn.length > 0 ? tenantOwn : templates;
  // Stable per lead: a draft regenerated tomorrow reads the same as the one
  // someone approved today.
  const template = pickFor(lead.id, pool, "template") ?? pool[0];
  if (!template) throw new Error(`template ${templateKey} not found`);

  // Shared with the composer's preview so the two can never disagree about
  // what an email will say.
  const slots = buildSlots({
    school,
    contact,
    lead,
    tenant,
    connection,
    detectedSignals,
    trackingToken,
    baseUrl,
  });

  const rendered = renderTemplate({
    subjectTemplate: template.subjectTemplate,
    bodyTemplate: template.bodyTemplate,
    requiredSlots: template.requiredSlots,
    slots,
  });
  if (!rendered.ok) {
    throw new Error(
      `template ${templateKey} missing slots: ${rendered.missingSlots.join(", ")}`,
    );
  }

  await db.insert(emails).values({
    tenantId: job.tenantId,
    leadId: lead.id,
    contactId: contact.id,
    connectionId: connection?.id,
    templateId: template.id,
    subject: rendered.subject,
    bodyHtml: rendered.html,
    bodyText: rendered.text,
    status: "pending_approval",
    trackingToken,
  });

  await setLeadStage(lead.id, "drafted");
  await db.update(leads).set({ updatedAt: new Date() }).where(eq(leads.id, lead.id));
  console.log(
    `[draft_email] ${school.name}: draft ready for approval (${contact.email}) ` +
      `[${templateKey} v${template.variant}]`,
  );
  await emitActivity(
    job.tenantId,
    "draft_created",
    `Draft ready for ${school.name} → ${contact.name ?? contact.email} — awaiting your approval`,
    {
      schoolId: school.id,
      leadId: lead.id,
      meta: { template: templateKey, ...(reachFallback ? { reachFallback } : {}) },
    },
  );
}
