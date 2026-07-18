import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { leads, schools, contacts, signals, signalDefs, emails, notes } from "@/db/schema";
import { withAuth } from "@/auth/api";

const patchSchema = z.object({
  stage: z
    .enum(["new", "crawled", "qualified", "contacts_found", "drafted", "approved", "sent", "replied", "won", "lost"])
    .optional(),
});

export const GET = withAuth(async (_req, auth, params) => {
  const [lead] = await db
    .select()
    .from(leads)
    .where(and(eq(leads.id, params.id), eq(leads.tenantId, auth.tenant.id)));
  if (!lead) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const [school] = await db.select().from(schools).where(eq(schools.id, lead.schoolId));
  const contactRows = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.schoolId, lead.schoolId), eq(contacts.tenantId, auth.tenant.id)));
  const signalRows = await db
    .select({
      key: signalDefs.key,
      label: signalDefs.label,
      matchedText: signals.matchedText,
      sourceUrl: signals.sourceUrl,
      detectedAt: signals.detectedAt,
    })
    .from(signals)
    .innerJoin(signalDefs, eq(signals.signalDefId, signalDefs.id))
    .where(eq(signals.schoolId, lead.schoolId));
  const emailRows = await db
    .select()
    .from(emails)
    .where(eq(emails.leadId, lead.id))
    .orderBy(desc(emails.createdAt));
  const noteRows = await db
    .select()
    .from(notes)
    .where(eq(notes.leadId, lead.id))
    .orderBy(desc(notes.createdAt));

  return NextResponse.json({
    lead,
    school,
    contacts: contactRows,
    signals: signalRows,
    emails: emailRows,
    notes: noteRows,
  });
});

export const PATCH = withAuth(async (req, auth, params) => {
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const [updated] = await db
    .update(leads)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(and(eq(leads.id, params.id), eq(leads.tenantId, auth.tenant.id)))
    .returning();
  if (!updated) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ lead: updated });
});
