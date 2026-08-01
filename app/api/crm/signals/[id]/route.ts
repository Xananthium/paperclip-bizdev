import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { schools, signals } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { emitActivity } from "@/activity/emit";
import { enqueueJob } from "@/worker/queue";

/** Invalidate one piece of evidence — the seller saying "this quote is
 * wrong / doesn't mean what the machine thinks". The row is kept (deleting
 * it would let re-detection resurrect the same match through the unique
 * index); every scoring/REACH query filters on invalidatedAt IS NULL. A
 * rescore is enqueued so the score reflects the veto immediately.
 *
 * signals has no tenantId — ownership is proven through the school row. */
export const PATCH = withAuth(async (_req, auth, params) => {
  const [row] = await db
    .select({ signalId: signals.id, schoolId: schools.id, schoolName: schools.name })
    .from(signals)
    .innerJoin(schools, eq(signals.schoolId, schools.id))
    .where(and(eq(signals.id, params.id), eq(schools.tenantId, auth.tenant.id)));
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });

  await db
    .update(signals)
    .set({ invalidatedAt: new Date() })
    .where(eq(signals.id, row.signalId));

  await emitActivity(
    auth.tenant.id,
    "signal_invalidated",
    `${auth.user.email} marked evidence wrong on ${row.schoolName}`,
    { schoolId: row.schoolId, meta: { signalId: row.signalId } },
  );
  await enqueueJob(auth.tenant.id, "score_lead", { schoolId: row.schoolId }, {
    dedupeKey: `score_lead:${row.schoolId}:invalidate:${row.signalId}`,
  });

  return NextResponse.json({ ok: true });
});
