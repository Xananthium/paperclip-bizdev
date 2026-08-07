import { NextResponse } from "next/server";
import { and, count, desc, eq, isNull, ne } from "drizzle-orm";
import { db } from "@/db/client";
import {
  contacts,
  emailConnections,
  emails,
  leads,
  notes,
  schools,
  signalDefs,
  signals,
  tenants,
  signalVisible,
} from "@/db/schema";
import { withOwner } from "@/auth/api";
import { produceReachDraft } from "@/drafting/reach-draft";

/** Redraft a pending email with REACH, on explicit human request.
 *
 * Same rules as the pipeline path, deliberately: only while
 * pending_approval (the thing that was signed off must be the thing that
 * goes out), tracking token reused (the shown unsubscribe URL keeps
 * working), sponsor accounts stand down, and the pilot cap holds — though
 * a draft that is already REACH may be re-rolled without burning a cap
 * slot, since it occupies one already.
 *
 * A failed redraft leaves the existing draft byte-for-byte untouched and
 * reports why — never a half-replaced email. */
export const POST = withOwner(async (_req, auth, params) => {
  const [email] = await db
    .select()
    .from(emails)
    .where(and(eq(emails.id, params.id), eq(emails.tenantId, auth.tenant.id)));
  if (!email) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (email.status !== "pending_approval") {
    return NextResponse.json(
      { error: "not_editable", detail: `This draft is ${email.status.replace(/_/g, " ")}.` },
      { status: 409 },
    );
  }

  const [row] = await db
    .select({ contact: contacts, school: schools, lead: leads })
    .from(emails)
    .innerJoin(contacts, eq(emails.contactId, contacts.id))
    .innerJoin(schools, eq(contacts.schoolId, schools.id))
    .innerJoin(leads, eq(emails.leadId, leads.id))
    .where(eq(emails.id, email.id));
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });

  if (row.school.type === "company") {
    return NextResponse.json(
      { error: "sponsor_unsupported", detail: "REACH drafting covers schools only for now." },
      { status: 422 },
    );
  }

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, auth.tenant.id));

  // Cap check excludes THIS email: re-rolling an existing REACH draft
  // replaces its slot rather than consuming another.
  const cap = tenant.settings.reachPilotCap ?? 30;
  const [drafted] = await db
    .select({ n: count() })
    .from(emails)
    .where(
      and(
        eq(emails.tenantId, auth.tenant.id),
        eq(emails.draftSource, "reach"),
        ne(emails.id, email.id),
      ),
    );
  if ((drafted?.n ?? 0) >= cap) {
    return NextResponse.json(
      { error: "pilot_cap_reached", detail: `The REACH pilot cap (${cap}) is used up — raise it in settings once quality is proven.` },
      { status: 422 },
    );
  }

  const detectedSignals = await db
    .select({
      key: signalDefs.key,
      label: signalDefs.label,
      matchedText: signals.matchedText,
      sourceUrl: signals.sourceUrl,
      detectedAt: signals.detectedAt,
    })
    .from(signals)
    .innerJoin(signalDefs, eq(signals.signalDefId, signalDefs.id))
    .where(and(eq(signals.schoolId, row.school.id), signalVisible()));

  const [connection] = await db
    .select()
    .from(emailConnections)
    .where(
      and(eq(emailConnections.tenantId, auth.tenant.id), eq(emailConnections.status, "active")),
    );

  const noteRows = await db
    .select({ body: notes.body })
    .from(notes)
    .where(eq(notes.leadId, row.lead.id))
    .orderBy(desc(notes.createdAt))
    .limit(5);

  const reach = await produceReachDraft({
    tenant: { id: tenant.id, name: tenant.name, settings: tenant.settings, branding: tenant.branding },
    school: row.school,
    lead: row.lead,
    contact: row.contact,
    connection,
    detectedSignals,
    trackingToken: email.trackingToken,
    baseUrl: process.env.APP_BASE_URL ?? "http://localhost:3200",
    noteBodies: noteRows.map((n) => n.body),
  });

  if (!reach.ok) {
    return NextResponse.json(
      {
        error: "reach_failed",
        reason: reach.reason,
        detail: reach.detail ?? "The model draft did not clear the quality gate — the existing draft is unchanged.",
      },
      { status: 422 },
    );
  }

  const [updated] = await db
    .update(emails)
    .set({
      subject: reach.subject,
      bodyText: reach.bodyText,
      bodyHtml: reach.bodyHtml,
      templateId: null,
      draftSource: "reach",
      reachMeta: reach.meta,
    })
    .where(eq(emails.id, email.id))
    .returning();

  return NextResponse.json({ email: updated, judge: reach.meta.judge });
});
