import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { emails } from "@/db/schema";
import { withAuth } from "@/auth/api";

export const POST = withAuth(async (_req, auth, params) => {
  const [updated] = await db
    .update(emails)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(emails.id, params.id),
        eq(emails.tenantId, auth.tenant.id),
        inArray(emails.status, ["draft", "pending_approval", "approved"]),
      ),
    )
    .returning();
  if (!updated) {
    return NextResponse.json({ error: "not_cancellable" }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
});
