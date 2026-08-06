/** "Ask agents to review" — files a ticket into the tenant's connected
 * Paperclip agent org with the draft content. Agents advise; the human
 * approval gate is untouched. */
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { emails, leads, schools } from "@/db/schema";
import { withOwner } from "@/auth/api";
import { fileAgentTicket } from "@/lib/paperclip-agents";

export const POST = withOwner(async (_req, auth, params) => {
  const [row] = await db
    .select({
      id: emails.id,
      subject: emails.subject,
      bodyText: emails.bodyText,
      status: emails.status,
      schoolName: schools.name,
      leadId: leads.id,
      score: leads.score,
    })
    .from(emails)
    .innerJoin(leads, eq(emails.leadId, leads.id))
    .innerJoin(schools, eq(leads.schoolId, schools.id))
    .where(and(eq(emails.id, params.id), eq(emails.tenantId, auth.tenant.id)));
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const result = await fileAgentTicket(auth.tenant.id, {
    title: `Review outreach draft: ${row.schoolName}`,
    description: `## Draft review request (from the BizDev platform)

A user asked for an agent review of this outreach draft before approving it.
Do NOT send anything — sending stays behind the human approval gate. Reply on
this ticket with suggested improvements (subject line, personalization, tone).

**School:** ${row.schoolName} (lead score ${row.score})
**Status:** ${row.status}

**Subject:** ${row.subject}

**Body:**

\`\`\`
${row.bodyText.slice(0, 3000)}
\`\`\``,
    priority: "medium",
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 502 });
  }
  return NextResponse.json({ ok: true, ticket: result.identifier });
});
