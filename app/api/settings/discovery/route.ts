import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { jobs, tenants } from "@/db/schema";
import { withOwner } from "@/auth/api";
import { enqueueJob } from "@/worker/queue";
import {
  enqueueDailyDiscovery,
  nextDailyRun,
  resolveTimeZone,
} from "@/pipeline/steps/daily-discovery";

const patchSchema = z.object({
  enabled: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
  timezone: z.string().max(60).optional(),
});

/** Reject a timezone Intl cannot resolve at the door rather than letting it
 * fall back silently at run time — a typo saved here would move the sweep
 * to the wrong hour and nothing would ever say so. */
function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

async function clearPendingRuns(tenantId: string): Promise<void> {
  await db
    .delete(jobs)
    .where(
      and(eq(jobs.tenantId, tenantId), eq(jobs.type, "daily_discovery"), eq(jobs.status, "pending")),
    );
}

/** Update the discovery schedule.
 *
 * Enabling and disabling are not just a stored boolean — they act on the
 * queue, because the chain IS the schedule. Disabling deletes the pending
 * link (so "next run" honestly reads as none, and the handler's own guard
 * is a second line of defence); enabling bootstraps a fresh link the way
 * scripts/dev/start-daily-discovery.ts does. */
export const PATCH = withOwner(async (req, auth) => {
  if (auth.role !== "owner") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const { enabled, limit, timezone } = parsed.data;
  if (timezone !== undefined && timezone !== "" && !validTimeZone(timezone)) {
    return NextResponse.json({ error: "unknown_timezone" }, { status: 400 });
  }

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, auth.tenant.id));
  // Only a real zone CHANGE re-slots. The form posts the whole object on
  // every save, so comparing here is what stops an unrelated edit (the
  // per-run limit, say) from silently deleting and re-queueing the chain.
  const zoneChanged = Boolean(timezone) && timezone !== tenant.settings.timezone;
  const settings = {
    ...tenant.settings,
    ...(enabled !== undefined ? { dailyDiscoveryEnabled: enabled } : {}),
    ...(limit !== undefined ? { dailyDiscoveryLimit: limit } : {}),
    ...(timezone ? { timezone } : {}),
  };

  await db.update(tenants).set({ settings }).where(eq(tenants.id, auth.tenant.id));

  const timeZone = resolveTimeZone(settings.timezone);
  let nextRun: string | null = null;

  const wasEnabled = tenant.settings.dailyDiscoveryEnabled !== false;
  const nowEnabled = settings.dailyDiscoveryEnabled !== false;
  const [pending] = nowEnabled
    ? await db
        .select({ id: jobs.id })
        .from(jobs)
        .where(
          and(
            eq(jobs.tenantId, auth.tenant.id),
            eq(jobs.type, "daily_discovery"),
            eq(jobs.status, "pending"),
          ),
        )
        .limit(1)
    : [];

  if (enabled === false) {
    await clearPendingRuns(auth.tenant.id);
  } else if (nowEnabled && (!wasEnabled || zoneChanged || !pending)) {
    // Three reasons to re-slot, and only these three — the form posts every
    // field on every save, so an unconditional re-slot would churn the
    // queue whenever someone nudged the per-run limit.
    //
    //   just switched on  — there is no link yet, make one
    //   zone changed      — the pending row holds an absolute instant
    //                       computed under the OLD zone, so leaving it would
    //                       keep firing at the old wall-clock hour forever
    //   nothing pending   — the chain broke at some point; saving repairs it
    await clearPendingRuns(auth.tenant.id);
    const slot = nextDailyRun(new Date(), timeZone);
    await enqueueDailyDiscovery(
      auth.tenant.id,
      slot,
      timeZone,
      settings.dailyDiscoveryLimit ? { limit: settings.dailyDiscoveryLimit } : {},
    );
    nextRun = slot.toISOString();
  }

  return NextResponse.json({ ok: true, nextRun, timeZone });
});

/** Run now: enqueue an immediate sweep.
 *
 * Deliberately NOT keyed by the day's dedupe key — that key belongs to the
 * scheduled slot, and reusing it would make "Run now" a silent no-op on any
 * day the scheduled run is still pending, which is exactly the day someone
 * clicks it. */
export const POST = withOwner(async (_req, auth) => {
  if (auth.role !== "owner") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, auth.tenant.id));
  if (tenant.settings.dailyDiscoveryEnabled === false) {
    return NextResponse.json({ error: "discovery_disabled" }, { status: 409 });
  }

  const now = new Date();
  await enqueueJob(
    auth.tenant.id,
    "daily_discovery",
    {
      // The handler reads `slot` to compute its successor. Passing now()
      // means this manual run also re-anchors the chain onto the next
      // 06:00, which is the same thing a scheduled run would do.
      slot: now.toISOString(),
      ...(tenant.settings.dailyDiscoveryLimit
        ? { limit: tenant.settings.dailyDiscoveryLimit }
        : {}),
    },
    {
      dedupeKey: `daily-discovery:${auth.tenant.id}:manual:${now.getTime()}`,
      runAfter: now,
      maxAttempts: 2,
    },
  );
  return NextResponse.json({ ok: true, queuedAt: now.toISOString() });
});
