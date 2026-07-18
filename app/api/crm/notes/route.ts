import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { leads, notes } from "@/db/schema";
import { withAuth } from "@/auth/api";

const bodySchema = z.object({
  leadId: z.string().uuid(),
  body: z.string().min(1).max(10_000),
});

export const POST = withAuth(async (req, auth) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const [lead] = await db
    .select({ id: leads.id })
    .from(leads)
    .where(and(eq(leads.id, parsed.data.leadId), eq(leads.tenantId, auth.tenant.id)));
  if (!lead) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const [note] = await db
    .insert(notes)
    .values({
      tenantId: auth.tenant.id,
      leadId: lead.id,
      userId: auth.user.id,
      body: parsed.data.body,
    })
    .returning();
  return NextResponse.json({ note });
});
