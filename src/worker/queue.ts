/** Postgres-backed job queue. No Redis: claims use FOR UPDATE SKIP LOCKED,
 * retries via exponential backoff on run_after, stale locks reaped. */
import { hostname } from "node:os";
import { and, eq, isNotNull, lt, sql as dsql } from "drizzle-orm";
import { db, sql } from "@/db/client";
import { jobs, type JobType } from "@/db/schema";

export type Job = typeof jobs.$inferSelect;

const STALE_LOCK_MS = 1000 * 60 * 15;

export const workerId = `${hostname()}#${process.pid}`;

export async function enqueueJob(
  tenantId: string,
  type: JobType,
  payload: Record<string, unknown>,
  opts: { dedupeKey?: string; runAfter?: Date; maxAttempts?: number } = {},
): Promise<void> {
  await db
    .insert(jobs)
    .values({
      tenantId,
      type,
      payload,
      dedupeKey: opts.dedupeKey,
      runAfter: opts.runAfter ?? new Date(),
      maxAttempts: opts.maxAttempts ?? 3,
    })
    .onConflictDoNothing();
}

/** Claim the next runnable job (atomic via SKIP LOCKED). Null when idle. */
export async function claimJob(): Promise<Job | null> {
  const rows = await sql<Job[]>`
    UPDATE jobs SET status = 'running', locked_at = now(), locked_by = ${workerId},
      attempts = attempts + 1
    WHERE id = (
      SELECT id FROM jobs
      WHERE status = 'pending' AND run_after <= now()
      ORDER BY run_after
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, tenant_id AS "tenantId", type, payload, status, attempts,
      max_attempts AS "maxAttempts", run_after AS "runAfter",
      locked_at AS "lockedAt", locked_by AS "lockedBy",
      last_error AS "lastError", dedupe_key AS "dedupeKey",
      created_at AS "createdAt"
  `;
  return rows[0] ?? null;
}

export async function completeJob(jobId: string): Promise<void> {
  await db
    .update(jobs)
    .set({ status: "done", lockedAt: null, lockedBy: null })
    .where(eq(jobs.id, jobId));
}

export async function failJob(job: Job, err: unknown): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  if (job.attempts >= job.maxAttempts) {
    await db
      .update(jobs)
      .set({ status: "failed", lastError: message, lockedAt: null, lockedBy: null })
      .where(eq(jobs.id, job.id));
    return;
  }
  const backoffMs = Math.min(60 * 60_000, 60_000 * 2 ** (job.attempts - 1));
  await db
    .update(jobs)
    .set({
      status: "pending",
      lastError: message,
      lockedAt: null,
      lockedBy: null,
      runAfter: new Date(Date.now() + backoffMs),
    })
    .where(eq(jobs.id, job.id));
}

/** Requeue jobs whose worker died mid-run. */
export async function reapStaleJobs(): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_LOCK_MS);
  const rows = await db
    .update(jobs)
    .set({ status: "pending", lockedAt: null, lockedBy: null })
    .where(
      and(eq(jobs.status, "running"), isNotNull(jobs.lockedAt), lt(jobs.lockedAt, cutoff)),
    )
    .returning({ id: jobs.id });
  return rows.length;
}

export async function queueDepth(): Promise<number> {
  const [row] = await db
    .select({ count: dsql<number>`count(*)::int` })
    .from(jobs)
    .where(eq(jobs.status, "pending"));
  return row?.count ?? 0;
}
