import { NextResponse } from "next/server";
import { and, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { emailTemplates } from "@/db/schema";
import { withAuth, withOwner } from "@/auth/api";
import { renderTemplate } from "@/templates/render";
import { SAMPLE_SLOTS } from "@/templates/sample";

export const GET = withAuth(async (_req, auth) => {
  const rows = await db
    .select()
    .from(emailTemplates)
    .where(
      or(eq(emailTemplates.tenantId, auth.tenant.id), isNull(emailTemplates.tenantId)),
    );
  return NextResponse.json({
    templates: rows.map((t) => ({
      ...t,
      scope: t.tenantId ? "tenant" : "stock",
    })),
  });
});

const createSchema = z.object({
  key: z.string().min(2).max(60).regex(/^[a-z0-9_]+$/),
  /** Which wording of this template. Without it, saving an edit to one
   * variant would overwrite whichever tenant row happened to match the key
   * first — silently replacing a wording the user never opened. */
  variant: z.number().int().min(0).max(20).default(0),
  subjectTemplate: z.string().min(3).max(300),
  bodyTemplate: z.string().min(10).max(10_000),
});

/** Create a tenant-scoped template/greeting. Stock (global) rows are
 * read-only — tenant rows with the same key win at draft time. */
export const POST = withOwner(async (req, auth) => {
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_request", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  // Preview-validate before saving: all slots must be fillable from the
  // known slot set (unknown slots would block drafting forever).
  const preview = renderTemplate({
    subjectTemplate: parsed.data.subjectTemplate,
    bodyTemplate: parsed.data.bodyTemplate,
    requiredSlots: [],
    slots: SAMPLE_SLOTS,
  });
  if (!preview.ok) {
    return NextResponse.json(
      { error: "unknown_slots", missingSlots: preview.missingSlots },
      { status: 422 },
    );
  }

  const [existing] = await db
    .select({ id: emailTemplates.id })
    .from(emailTemplates)
    .where(
      and(
        eq(emailTemplates.tenantId, auth.tenant.id),
        eq(emailTemplates.key, parsed.data.key),
        eq(emailTemplates.variant, parsed.data.variant),
      ),
    );

  if (existing) {
    const [updated] = await db
      .update(emailTemplates)
      .set({
        subjectTemplate: parsed.data.subjectTemplate,
        bodyTemplate: parsed.data.bodyTemplate,
      })
      .where(eq(emailTemplates.id, existing.id))
      .returning();
    return NextResponse.json({ template: updated, updated: true });
  }

  const [created] = await db
    .insert(emailTemplates)
    .values({
      tenantId: auth.tenant.id,
      key: parsed.data.key,
      variant: parsed.data.variant,
      subjectTemplate: parsed.data.subjectTemplate,
      bodyTemplate: parsed.data.bodyTemplate,
      requiredSlots: Object.keys(SAMPLE_SLOTS),
    })
    .returning();
  return NextResponse.json({ template: created, updated: false });
});
