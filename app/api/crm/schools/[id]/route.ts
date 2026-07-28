import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { schools } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { enqueueJob } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { isVendorRoot } from "@/crawler/athletics";
import { isSafeOutboundUrl } from "@/lib/outbound-url";

const patchSchoolSchema = z.object({
  /** The athletics department's site. Setting it immediately re-runs
   * enrichment, because for a school whose own domain refuses us this is
   * usually the only route to a contact. */
  athleticsUrl: z.string().url().max(500).nullable(),
});

export const PATCH = withAuth(async (req, auth, params) => {
  const parsed = patchSchoolSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const { athleticsUrl } = parsed.data;

  if (athleticsUrl) {
    // A pasted URL is user input that the worker will fetch server-side, so
    // it passes the same guards as anything else we crawl.
    if (!isSafeOutboundUrl(athleticsUrl)) {
      return NextResponse.json({ error: "unsafe_url" }, { status: 422 });
    }
    if (isVendorRoot(new URL(athleticsUrl).hostname)) {
      return NextResponse.json(
        {
          error: "vendor_root",
          detail:
            "That is a shared athletics platform used by many schools — use this school's own athletics site.",
        },
        { status: 422 },
      );
    }
  }

  const [school] = await db
    .update(schools)
    .set({ athleticsUrl })
    .where(and(eq(schools.id, params.id), eq(schools.tenantId, auth.tenant.id)))
    .returning();

  if (!school) return NextResponse.json({ error: "not_found" }, { status: 404 });

  if (athleticsUrl) {
    // Fresh runId so the attempts already logged for this school do not
    // make the tactic look "already tried" and skip it.
    const runId = `manual-${Date.now()}`;
    await enqueueJob(
      auth.tenant.id,
      "discover_contacts",
      { schoolId: school.id, runId, round: 0 },
      { dedupeKey: `discover_contacts:${school.id}:${runId}:0` },
    );
    await emitActivity(
      auth.tenant.id,
      "enrichment_attempted",
      `${auth.user.email} set the athletics site for ${school.name} — re-running contact discovery`,
      { schoolId: school.id, meta: { athleticsUrl } },
    );
  }

  return NextResponse.json({ school });
});
