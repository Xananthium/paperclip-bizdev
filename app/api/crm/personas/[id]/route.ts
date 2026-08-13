import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { personas, contacts } from "@/db/schema";
import { withOwner } from "@/auth/api";

const profileSchema = z
  .object({
    ageRange: z.string().max(60).optional(),
    education: z.string().max(120).optional(),
    industry: z.string().max(120).optional(),
    socialNetworks: z.array(z.string().max(60)).max(20).optional(),
    preferredChannels: z.array(z.string().max(60)).max(20).optional(),
    measuredBy: z.array(z.string().max(200)).max(20).optional(),
    responsibilities: z.array(z.string().max(200)).max(20).optional(),
    goals: z.array(z.string().max(200)).max(20).optional(),
    reportsTo: z.string().max(120).optional(),
    challenges: z.array(z.string().max(200)).max(20).optional(),
    toolsNeeded: z.array(z.string().max(120)).max(20).optional(),
    infoSources: z.array(z.string().max(200)).max(20).optional(),
    quote: z.string().max(400).optional(),
    jobsToBeDone: z.array(z.string().max(300)).max(20).optional(),
    purchaseTriggers: z.array(z.string().max(200)).max(20).optional(),
    objections: z.array(z.string().max(400)).max(20).optional(),
    positioning: z.string().max(400).optional(),
    messagingHeadline: z.string().max(200).optional(),
    bestCta: z.string().max(200).optional(),
    successExperience: z.string().max(500).optional(),
  })
  .strict();

const patchSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  roleTitle: z.string().max(200).nullable().optional(),
  laneKey: z.string().max(80).nullable().optional(),
  tier: z.enum(["primary", "secondary"]).optional(),
  grouping: z.string().max(60).nullable().optional(),
  goals: z.string().max(2000).nullable().optional(),
  challenges: z.string().max(2000).nullable().optional(),
  howWeHelp: z.string().max(2000).nullable().optional(),
  profile: profileSchema.nullable().optional(),
  titleKeywords: z.array(z.string().min(2).max(60)).max(20).optional(),
});

export const PATCH = withOwner(async (req, auth, params) => {
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_request", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed.data)) {
    if (v !== undefined) patch[k] = k === "titleKeywords" && Array.isArray(v)
      ? v.map((s) => String(s).toLowerCase().trim())
      : v;
  }
  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "empty_patch" }, { status: 400 });
  }
  const [updated] = await db
    .update(personas)
    .set(patch)
    .where(and(eq(personas.id, params.id), eq(personas.tenantId, auth.tenant.id)))
    .returning();
  if (!updated) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ persona: updated });
});

export const DELETE = withOwner(async (_req, auth, params) => {
  const [existing] = await db
    .select({ id: personas.id })
    .from(personas)
    .where(and(eq(personas.id, params.id), eq(personas.tenantId, auth.tenant.id)));
  if (!existing) return NextResponse.json({ error: "not_found" }, { status: 404 });

  // Contacts pointing at this persona go back to "unassigned" (and thereby
  // re-open auto-match) — never dangle a deleted reference.
  await db
    .update(contacts)
    .set({ personaId: null })
    .where(and(eq(contacts.tenantId, auth.tenant.id), eq(contacts.personaId, existing.id)));
  await db.delete(personas).where(eq(personas.id, existing.id));
  return NextResponse.json({ ok: true });
});
