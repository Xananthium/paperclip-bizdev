/** Seller feedback on a lead's score — human-in-the-loop signal that feeds
 * the risk component (poor_fit_manual_feedback) on the next scoring run.
 * Recording feedback re-enqueues score_lead so the lead reflects it without
 * waiting for the next natural rescore trigger. */
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { leads, scoreFeedback } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { enqueueJob } from "@/worker/queue";

const feedbackSchema = z.object({
  verdict: z.enum(["useful", "wrong_account", "wrong_timing", "bad_evidence", "duplicate"]),
  note: z.string().max(2000).optional(),
});

export const POST = withAuth(async (req, auth, params) => {
  const parsed = feedbackSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_request", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const [lead] = await db
    .select()
    .from(leads)
    .where(and(eq(leads.id, params.id), eq(leads.tenantId, auth.tenant.id)));
  if (!lead) return NextResponse.json({ error: "not_found" }, { status: 404 });

  await db.insert(scoreFeedback).values({
    tenantId: auth.tenant.id,
    leadId: lead.id,
    userId: auth.user.id,
    verdict: parsed.data.verdict,
    note: parsed.data.note,
  });

  // Re-score with this feedback factored in. MUST use a dedupe key that is
  // unique per event: the original score_lead job for this school already
  // ran and completed under `score_lead:${schoolId}`, and jobs.dedupeKey
  // has a GLOBAL unique index (not scoped to status) with inserts using
  // onConflictDoNothing() — reusing that same key here would silently
  // no-op against the already-done row and the rescore would never happen.
  await enqueueJob(
    auth.tenant.id,
    "score_lead",
    { schoolId: lead.schoolId },
    { dedupeKey: `score_lead:${lead.schoolId}:feedback:${Date.now()}` },
  );

  return NextResponse.json({ ok: true });
});
