import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db/client";
import { schools } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { enqueueJob } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";

const bodySchema = z.object({
  name: z.string().min(2).max(200),
  websiteUrl: z.string().min(4).max(500),
  type: z.enum(["high_school", "college"]),
  city: z.string().max(100).optional(),
  state: z.string().max(40).optional(),
});

function normalizeUrl(raw: string): string | null {
  const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    return new URL(withProto).toString();
  } catch {
    return null;
  }
}

/** "Research a school" — add + immediately start the pipeline for it. */
export const POST = withAuth(async (req, auth) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const websiteUrl = normalizeUrl(parsed.data.websiteUrl);
  if (!websiteUrl) {
    return NextResponse.json({ error: "invalid_url" }, { status: 400 });
  }

  const [school] = await db
    .insert(schools)
    .values({
      tenantId: auth.tenant.id,
      name: parsed.data.name,
      type: parsed.data.type,
      city: parsed.data.city,
      state: parsed.data.state,
      websiteUrl,
      source: "manual",
    })
    .returning();

  await enqueueJob(auth.tenant.id, "crawl_site", { schoolId: school.id }, {
    dedupeKey: `crawl_site:${school.id}`,
  });
  await emitActivity(auth.tenant.id, "pipeline_kicked", `Research started: ${school.name}`, {
    schoolId: school.id,
  });

  return NextResponse.json({ ok: true, schoolId: school.id });
});
