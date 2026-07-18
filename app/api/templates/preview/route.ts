import { NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/auth/api";
import { renderTemplate } from "@/templates/render";
import { SAMPLE_SLOTS } from "@/templates/sample";

const bodySchema = z.object({
  subjectTemplate: z.string().max(300),
  bodyTemplate: z.string().max(10_000),
});

export const POST = withAuth(async (req) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const rendered = renderTemplate({
    subjectTemplate: parsed.data.subjectTemplate,
    bodyTemplate: parsed.data.bodyTemplate,
    requiredSlots: [],
    slots: SAMPLE_SLOTS,
  });
  return NextResponse.json({
    ok: rendered.ok,
    subject: rendered.subject,
    text: rendered.text,
    missingSlots: rendered.missingSlots,
    availableSlots: Object.keys(SAMPLE_SLOTS),
  });
});
