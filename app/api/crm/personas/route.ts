import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { personas } from "@/db/schema";
import { withAuth, withOwner } from "@/auth/api";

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

const personaFields = {
  name: z.string().min(2).max(120),
  roleTitle: z.string().max(200).optional(),
  laneKey: z.string().max(80).optional(),
  tier: z.enum(["primary", "secondary"]).optional(),
  /** Free-text section header — pack/operator vocabulary, not an enum. */
  grouping: z.string().max(60).nullable().optional(),
  goals: z.string().max(2000).optional(),
  challenges: z.string().max(2000).optional(),
  howWeHelp: z.string().max(2000).optional(),
  profile: profileSchema.nullable().optional(),
  titleKeywords: z.array(z.string().min(2).max(60)).max(20).optional(),
};

const createSchema = z.object({
  key: z.string().regex(/^[a-z0-9_]+$/).min(2).max(60),
  ...personaFields,
});

export const GET = withAuth(async (_req, auth) => {
  const rows = await db
    .select()
    .from(personas)
    .where(eq(personas.tenantId, auth.tenant.id))
    .orderBy(asc(personas.grouping), asc(personas.tier), asc(personas.name));
  return NextResponse.json({ personas: rows });
});

export const POST = withOwner(async (req, auth) => {
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_request", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  // Uniqueness is the (tenantId, key) index — onConflictDoNothing below
  // turns a duplicate into a clean 422 instead of a 500.
  const [created] = await db
    .insert(personas)
    .values({
      tenantId: auth.tenant.id,
      key: parsed.data.key,
      name: parsed.data.name,
      roleTitle: parsed.data.roleTitle ?? null,
      laneKey: parsed.data.laneKey ?? null,
      tier: parsed.data.tier ?? "primary",
      grouping: parsed.data.grouping ?? null,
      goals: parsed.data.goals ?? null,
      challenges: parsed.data.challenges ?? null,
      howWeHelp: parsed.data.howWeHelp ?? null,
      profile: parsed.data.profile ?? null,
      titleKeywords: (parsed.data.titleKeywords ?? []).map((k) => k.toLowerCase().trim()),
    })
    .onConflictDoNothing()
    .returning();
  if (!created) {
    return NextResponse.json(
      { error: "duplicate_key", detail: "A persona with that key already exists." },
      { status: 422 },
    );
  }
  return NextResponse.json({ persona: created });
});
