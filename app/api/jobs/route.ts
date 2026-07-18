import { NextResponse } from "next/server";
import { and, desc, eq, sql as dsql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { jobs } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { enqueueJob } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";

export const GET = withAuth(async (_req, auth) => {
  const counts = await db
    .select({ status: jobs.status, type: jobs.type, count: dsql<number>`count(*)::int` })
    .from(jobs)
    .where(eq(jobs.tenantId, auth.tenant.id))
    .groupBy(jobs.status, jobs.type);
  const recentFailures = await db
    .select({ id: jobs.id, type: jobs.type, lastError: jobs.lastError, createdAt: jobs.createdAt })
    .from(jobs)
    .where(and(eq(jobs.tenantId, auth.tenant.id), eq(jobs.status, "failed")))
    .orderBy(desc(jobs.createdAt))
    .limit(20);
  return NextResponse.json({ counts, recentFailures });
});

const postSchema = z.object({ action: z.literal("run_pipeline") });

/** Kick the pipeline: fan out crawls for all pending schools. */
export const POST = withAuth(async (req, auth) => {
  const parsed = postSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  await enqueueJob(auth.tenant.id, "discover_schools", {}, {
    dedupeKey: `discover_schools:${auth.tenant.id}:${Date.now()}`,
  });
  await emitActivity(auth.tenant.id, "pipeline_kicked", "Pipeline started — researching all pending schools");
  return NextResponse.json({ ok: true });
});
