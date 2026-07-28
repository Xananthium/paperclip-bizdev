import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { contacts, schools } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { enqueueJob } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { isGenericLocalpart } from "@/crawler/contacts";

/** `sourceUrl` is REQUIRED and must be a real URL.
 *
 * A contact added here is stored at `found` confidence — the same level as
 * one our crawler read verbatim off a page — because that is exactly what
 * it is: a human read it off the real site. The price of that trust is that
 * the row records WHERE it came from, so any address in the system can be
 * traced back to a page someone can open. Without that, manual entry would
 * be an unaudited hole straight into the send path. */
const createContactSchema = z.object({
  schoolId: z.string().uuid(),
  email: z.string().email().max(320),
  name: z.string().max(200).optional(),
  title: z.string().max(200).optional(),
  sourceUrl: z.string().url().max(1000),
});

export const POST = withAuth(async (req, auth) => {
  const parsed = createContactSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const body = parsed.data;

  const [school] = await db
    .select({ id: schools.id, name: schools.name })
    .from(schools)
    .where(and(eq(schools.id, body.schoolId), eq(schools.tenantId, auth.tenant.id)));
  if (!school) return NextResponse.json({ error: "not_found" }, { status: 404 });

  // The same generic-inbox rule the crawler applies. A human typing
  // admissions@ is making the mistake the blocklist exists to prevent, so
  // say so rather than storing a contact that can never be sent to.
  const localpart = body.email.split("@")[0].toLowerCase();
  if (isGenericLocalpart(localpart)) {
    return NextResponse.json(
      { error: "generic_inbox", detail: `${localpart}@ is a shared inbox — find a named person.` },
      { status: 422 },
    );
  }

  const [contact] = await db
    .insert(contacts)
    .values({
      tenantId: auth.tenant.id,
      schoolId: school.id,
      name: body.name?.trim() || null,
      title: body.title?.trim() || null,
      email: body.email.trim(),
      emailConfidence: "found",
      sourceUrl: body.sourceUrl,
    })
    .returning();

  await emitActivity(
    auth.tenant.id,
    "contact_verified",
    `${auth.user.email} added ${body.name ?? body.email} at ${school.name} by hand`,
    { schoolId: school.id, meta: { sourceUrl: body.sourceUrl, email: body.email } },
  );

  // Re-score: a school with a contact is a different lead.
  await enqueueJob(auth.tenant.id, "score_lead", { schoolId: school.id }, {
    dedupeKey: `score_lead:${school.id}:manual:${contact.id}`,
  });

  return NextResponse.json({ contact });
});
