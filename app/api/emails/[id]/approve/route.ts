/** Human approval gate: pending_approval → approved, then (and only then)
 * a send_email job is enqueued. */
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { emails, leads } from "@/db/schema";
import { withOwner } from "@/auth/api";
import { enqueueJob } from "@/worker/queue";

export const POST = withOwner(async (_req, auth, params) => {
  const [email] = await db
    .select()
    .from(emails)
    .where(and(eq(emails.id, params.id), eq(emails.tenantId, auth.tenant.id)));
  if (!email) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (email.status !== "pending_approval") {
    return NextResponse.json(
      { error: `cannot approve from status ${email.status}` },
      { status: 409 },
    );
  }

  await db.update(emails).set({ status: "approved" }).where(eq(emails.id, email.id));
  await db
    .update(leads)
    .set({ stage: "approved", updatedAt: new Date() })
    .where(eq(leads.id, email.leadId));
  await enqueueJob(auth.tenant.id, "send_email", { emailId: email.id }, {
    dedupeKey: `send_email:${email.id}`,
  });
  return NextResponse.json({ ok: true });
});
