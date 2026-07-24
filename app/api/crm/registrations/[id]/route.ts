import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { protectedAccounts } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { emitActivity } from "@/activity/emit";

const patchRegistrationSchema = z.object({
  decision: z.enum(["accept", "reject"]),
  rejectReason: z.string().max(2000).optional(),
});

/** Owner decides a pending registration: accept or reject. Owner-gated —
 * mirrors app/api/settings/discovery/route.ts's forbidden-check verbatim.
 * A registration can only be decided once: any status other than
 * `pending_review` (already accepted/rejected/expired, or deemed-accepted
 * by the nightly sweep) returns 409 rather than silently overwriting a
 * prior decision. */
export const PATCH = withAuth(async (req, auth, params) => {
  if (auth.role !== "owner") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const parsed = patchRegistrationSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const { decision, rejectReason } = parsed.data;

  const [current] = await db
    .select()
    .from(protectedAccounts)
    .where(and(eq(protectedAccounts.id, params.id), eq(protectedAccounts.tenantId, auth.tenant.id)));
  if (!current) return NextResponse.json({ error: "not_found" }, { status: 404 });

  if (current.status !== "pending_review") {
    return NextResponse.json({ error: "not_pending" }, { status: 409 });
  }

  const now = new Date();

  if (decision === "accept") {
    const [updated] = await db
      .update(protectedAccounts)
      .set({ status: "accepted", decidedAt: now, decidedByUserId: auth.user.id, updatedAt: now })
      .where(and(eq(protectedAccounts.id, params.id), eq(protectedAccounts.tenantId, auth.tenant.id)))
      .returning();
    if (!updated) return NextResponse.json({ error: "not_found" }, { status: 404 });

    await emitActivity(auth.tenant.id, "protection_accepted", "Registration accepted.", {
      schoolId: updated.schoolId,
      meta: { registrationId: updated.id },
    });

    return NextResponse.json({ registration: updated });
  }

  const [updated] = await db
    .update(protectedAccounts)
    .set({
      status: "rejected",
      decidedAt: now,
      decidedByUserId: auth.user.id,
      rejectReason: rejectReason ?? null,
      updatedAt: now,
    })
    .where(and(eq(protectedAccounts.id, params.id), eq(protectedAccounts.tenantId, auth.tenant.id)))
    .returning();
  if (!updated) return NextResponse.json({ error: "not_found" }, { status: 404 });

  await emitActivity(auth.tenant.id, "protection_rejected", "Registration rejected.", {
    schoolId: updated.schoolId,
    meta: { registrationId: updated.id, rejectReason: updated.rejectReason },
  });

  return NextResponse.json({ registration: updated });
});
