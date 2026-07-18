import { NextResponse } from "next/server";
import { and, desc, eq, gt } from "drizzle-orm";
import { db } from "@/db/client";
import { activityEvents, schools } from "@/db/schema";
import { withAuth } from "@/auth/api";

/** Live feed. Without ?after: newest 100 (descending). With ?after=<id>:
 * only events newer than that id, ascending — the client appends them. */
export const GET = withAuth(async (req, auth) => {
  const url = new URL(req.url);
  const after = url.searchParams.get("after");
  const schoolId = url.searchParams.get("schoolId");

  const conditions = [eq(activityEvents.tenantId, auth.tenant.id)];
  if (schoolId) conditions.push(eq(activityEvents.schoolId, schoolId));

  if (after) {
    const [anchor] = await db
      .select({ createdAt: activityEvents.createdAt })
      .from(activityEvents)
      .where(and(eq(activityEvents.id, after), eq(activityEvents.tenantId, auth.tenant.id)));
    if (anchor) conditions.push(gt(activityEvents.createdAt, anchor.createdAt));
  }

  const rows = await db
    .select({
      id: activityEvents.id,
      type: activityEvents.type,
      message: activityEvents.message,
      meta: activityEvents.meta,
      schoolId: activityEvents.schoolId,
      leadId: activityEvents.leadId,
      schoolName: schools.name,
      createdAt: activityEvents.createdAt,
    })
    .from(activityEvents)
    .leftJoin(schools, eq(activityEvents.schoolId, schools.id))
    .where(and(...conditions))
    .orderBy(desc(activityEvents.createdAt))
    .limit(100);

  // Always return ascending so the client can append in order.
  return NextResponse.json({ events: rows.reverse() });
});
