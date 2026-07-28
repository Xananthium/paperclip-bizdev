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

const DISQUALIFY_VALUES = [
  "closed",
  "no_program",
  "not_a_fit",
  "out_of_territory",
  "do_not_contact",
  "duplicate",
  "other",
] as const;

const patchSchoolSchema = z.union([
  z.object({
    /** The athletics department's site. Setting it immediately re-runs
     * enrichment, because for a school whose own domain refuses us this is
     * usually the only route to a contact. */
    athleticsUrl: z.string().url().max(500).nullable(),
  }),
  z.object({
    /** `null` un-disqualifies — a mistake must be reversible, and reasons
     * like "not a fit" can genuinely change. */
    disqualifiedReason: z.enum(DISQUALIFY_VALUES).nullable(),
    disqualifiedNote: z.string().max(500).optional(),
  }),
]);

export const PATCH = withAuth(async (req, auth, params) => {
  const parsed = patchSchoolSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  // --- disqualify / re-qualify ---
  if ("disqualifiedReason" in parsed.data) {
    const { disqualifiedReason, disqualifiedNote } = parsed.data;
    const [school] = await db
      .update(schools)
      .set(
        disqualifiedReason
          ? {
              disqualifiedAt: new Date(),
              disqualifiedReason,
              disqualifiedNote: disqualifiedNote?.trim() || null,
              disqualifiedByUserId: auth.user.id,
            }
          : {
              disqualifiedAt: null,
              disqualifiedReason: null,
              disqualifiedNote: null,
              disqualifiedByUserId: null,
            },
      )
      .where(and(eq(schools.id, params.id), eq(schools.tenantId, auth.tenant.id)))
      .returning();

    if (!school) return NextResponse.json({ error: "not_found" }, { status: 404 });

    // Disqualifying is a decision about a real organisation, so it is
    // recorded with who made it — the activity feed is the audit trail.
    await emitActivity(
      auth.tenant.id,
      "school_disqualified",
      disqualifiedReason
        ? `${auth.user.email} disqualified ${school.name} — ${disqualifiedReason.replace(/_/g, " ")}${disqualifiedNote ? `: ${disqualifiedNote}` : ""}`
        : `${auth.user.email} put ${school.name} back in play`,
      { schoolId: school.id, meta: { reason: disqualifiedReason, note: disqualifiedNote } },
    );

    return NextResponse.json({ school });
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
