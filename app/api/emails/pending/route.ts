import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { emails, leads, schools, contacts } from "@/db/schema";
import { withAuth } from "@/auth/api";

export const GET = withAuth(async (_req, auth) => {
  const rows = await db
    .select({
      id: emails.id,
      subject: emails.subject,
      bodyText: emails.bodyText,
      createdAt: emails.createdAt,
      leadId: leads.id,
      score: leads.score,
      schoolName: schools.name,
      contactName: contacts.name,
      contactTitle: contacts.title,
      contactEmail: contacts.email,
    })
    .from(emails)
    .innerJoin(leads, eq(emails.leadId, leads.id))
    .innerJoin(schools, eq(leads.schoolId, schools.id))
    .innerJoin(contacts, eq(emails.contactId, contacts.id))
    .where(
      and(eq(emails.tenantId, auth.tenant.id), eq(emails.status, "pending_approval")),
    )
    .orderBy(desc(leads.score), desc(emails.createdAt));
  return NextResponse.json({ emails: rows });
});
