import { NextResponse } from "next/server";
import { and, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import {
  contacts,
  schools,
  leads,
  emailTemplates,
  emailConnections,
  signals,
  signalDefs,
  tenants,
  signalVisible,
} from "@/db/schema";
import { withAuth } from "@/auth/api";
import { renderTemplate } from "@/templates/render";
import { buildSlots } from "@/templates/slots";

const previewSchema = z.object({
  contactId: z.string().uuid(),
  templateId: z.string().uuid(),
});

/** Render a real template against a real prospect.
 *
 * Uses the SAME slot builder the pipeline uses, so what the composer shows
 * is what would actually be written — a preview that differs from the send
 * is worse than no preview. The unsubscribe link is the only placeholder:
 * its token is minted when the email row is created, not before. */
export const POST = withAuth(async (req, auth) => {
  const parsed = previewSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const [row] = await db
    .select({ contact: contacts, school: schools })
    .from(contacts)
    .innerJoin(schools, eq(contacts.schoolId, schools.id))
    .where(
      and(eq(contacts.id, parsed.data.contactId), eq(contacts.tenantId, auth.tenant.id)),
    );
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const [template] = await db
    .select()
    .from(emailTemplates)
    .where(
      and(
        eq(emailTemplates.id, parsed.data.templateId),
        or(eq(emailTemplates.tenantId, auth.tenant.id), isNull(emailTemplates.tenantId)),
      ),
    );
  if (!template) return NextResponse.json({ error: "unknown_template" }, { status: 404 });

  let [lead] = await db
    .select()
    .from(leads)
    .where(and(eq(leads.tenantId, auth.tenant.id), eq(leads.schoolId, row.school.id)));
  // No lead yet is fine for a preview — the id only seeds variant choice.
  if (!lead) lead = { id: row.school.id } as typeof lead;

  const detected = await db
    .select({
      key: signalDefs.key,
      label: signalDefs.label,
      matchedText: signals.matchedText,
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

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, auth.tenant.id));

  const slots = buildSlots({
    school: row.school,
    contact: row.contact,
    lead,
    tenant,
    connection,
    detectedSignals: detected,
    // The real token is minted with the email row; this stands in for it so
    // the body reads correctly in the preview.
    trackingToken: "PREVIEW",
    baseUrl: process.env.APP_BASE_URL ?? "http://localhost:3200",
  });

  const rendered = renderTemplate({
    subjectTemplate: template.subjectTemplate,
    bodyTemplate: template.bodyTemplate,
    requiredSlots: template.requiredSlots,
    slots,
  });

  return NextResponse.json({
    subject: rendered.subject,
    // The composer appends the unsubscribe footer itself when saving, so
    // strip the template's copy rather than showing it twice.
    bodyText: rendered.text.split("\n—\n")[0].trimEnd(),
    ok: rendered.ok,
    missingSlots: rendered.missingSlots,
    // The same signal is often detected on several pages; show the
    // distinct evidence rather than repeating a label.
    signalsUsed: [...new Set(detected.map((d) => d.label))],
  });
});
