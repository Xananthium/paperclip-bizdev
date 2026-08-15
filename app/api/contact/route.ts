/** Public inbound project/contact form (blueprint §9.1). Deliberately
 * OPT-IN: the endpoint is live only when CONTACT_FORM_TENANT_SLUG names the
 * tenant that owns inbound leads (a single-tenant bundle sets it to its
 * TENANT_SLUG). Unset — the live multi-tenant deployment today — every
 * request 404s and nothing changes.
 *
 * On submit: validate + rate-limit + honeypot → dedupe by site domain, then
 * by submitter email → create/refresh account + contact + lead → record the
 * visitor's own statements as REPORTED CLAIMS (a note, never a crawler
 * fact) → enqueue the research crawl with a one-business-day target → immutable
 * audit. The submitter gets a transactional receipt body and is NEVER
 * enrolled in promotional sequences — outbound to them requires the normal
 * human-approved path with separate consent. */
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { schools, contacts, notes, tenants, leads } from "@/db/schema";
import { ensureLead } from "@/pipeline/steps/shared";
import { enqueueJob } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { emitAudit } from "@/audit/emit";

const bodySchema = z.object({
  name: z.string().min(2).max(120),
  business: z.string().min(2).max(200),
  email: z.string().email().max(200),
  currentUrl: z.string().max(500).optional(),
  platform: z.string().max(120).nullable().optional(),
  goals: z.string().max(2000).nullable().optional(),
  phone: z.string().max(40).optional(),
  sourcePage: z.string().max(300).optional(),
  referrer: z.string().max(500).nullable().optional(),
  utm: z.record(z.string(), z.string().max(200)).nullable().optional(),
  externalId: z.string().max(120).optional(),
  /** Honeypot — humans never see it; bots fill it. */
  website: z.string().max(200).optional(),
});

/** In-process IP limiter (same tradeoffs as the login limiter: resets on
 * restart, per-process). Generous — shared IPs are normal. */
const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_WINDOW = 10;
const hits = new Map<string, { count: number; windowStart: number }>();

function rateLimited(ip: string, now = Date.now()): boolean {
  const entry = hits.get(ip);
  if (!entry || now - entry.windowStart > WINDOW_MS) {
    hits.set(ip, { count: 1, windowStart: now });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_PER_WINDOW;
}

function normalizeUrl(raw: string): string | null {
  const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    return new URL(withProto).toString();
  } catch {
    return null;
  }
}

function domainOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

function isInternalSmokeSubmission(
  submitterEmail: string,
  input: z.infer<typeof bodySchema>,
): boolean {
  const [localpart, domain] = submitterEmail.split("@", 2);
  if (domain !== "digitaldisconnections.com") return false;
  if (/^(reed|wren|sherry|mercer|paulina|cass|jamal|jc)\+/.test(localpart)) {
    return true;
  }
  const text = [input.name, input.business, input.platform, input.goals, input.sourcePage]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return /\b(internal smoke|smoke test|dis-\d+|dis\d+)\b/.test(text);
}

const RECEIPT = {
  ok: true,
  message:
    "Thanks — we got your project inquiry. A human will review it and follow up within one business day. This confirmation is the only email trigger; you have not been added to any marketing list.",
};

export async function POST(req: Request) {
  const slug = process.env.CONTACT_FORM_TENANT_SLUG;
  if (!slug) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (rateLimited(ip)) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const input = parsed.data;

  // Honeypot: pretend success, record nothing.
  if (input.website?.trim()) return NextResponse.json(RECEIPT);

  const [tenant] = await db.select().from(tenants).where(eq(tenants.slug, slug));
  if (!tenant) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const siteUrl = input.currentUrl ? normalizeUrl(input.currentUrl) : null;
  const siteDomain = siteUrl ? domainOf(siteUrl) : null;
  const submitterEmail = input.email.toLowerCase();
  const bridgeExternalId =
    input.externalId?.trim() || req.headers.get("x-discnxt-lead-id")?.trim() || null;
  const internalSmoke = isInternalSmokeSubmission(submitterEmail, input);

  // --- dedupe: by site domain first, then by submitter email ---
  let school =
    !internalSmoke && siteDomain != null
      ? (
          await db
            .select()
            .from(schools)
            .where(eq(schools.tenantId, tenant.id))
        ).find((s) => s.websiteUrl && domainOf(s.websiteUrl) === siteDomain)
      : undefined;
  if (!school && !internalSmoke) {
    const [byContact] = await db
      .select({ schoolId: contacts.schoolId })
      .from(contacts)
      .where(and(eq(contacts.tenantId, tenant.id), eq(contacts.email, submitterEmail)));
    if (byContact) {
      [school] = await db.select().from(schools).where(eq(schools.id, byContact.schoolId));
    }
  }

  if (!school) {
    [school] = await db
      .insert(schools)
      .values({
        tenantId: tenant.id,
        name:
          internalSmoke && bridgeExternalId
            ? `${input.business} internal smoke ${bridgeExternalId.slice(0, 8)}`
            : input.business,
        type: "company",
        websiteUrl: internalSmoke ? null : siteUrl,
        source: "manual",
        disqualifiedAt: internalSmoke ? new Date() : null,
        disqualifiedReason: internalSmoke ? "other" : null,
        disqualifiedNote: internalSmoke
          ? `Internal DiscNXT form smoke from ${submitterEmail}${
              bridgeExternalId ? `; Contabo lead ${bridgeExternalId}` : ""
            }`
          : null,
      })
      .returning();
  } else if (!school.websiteUrl && siteUrl) {
    await db.update(schools).set({ websiteUrl: siteUrl }).where(eq(schools.id, school.id));
  }

  // Submitter contact — "found" (they gave it to us themselves).
  const [existingContact] = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.tenantId, tenant.id), eq(contacts.email, submitterEmail)));
  if (!existingContact) {
    await db.insert(contacts).values({
      tenantId: tenant.id,
      schoolId: school.id,
      name: input.name,
      email: submitterEmail,
      emailConfidence: "found",
      phone: input.phone,
      sourceUrl: input.sourcePage,
    });
    // Inbound submitters get a buyer persona too (fills NULL only) — the
    // form rarely captures a title, but when it does the chip is free.
    const { assignPersonasWhereEmpty } = await import("@/personas/assign");
    await assignPersonasWhereEmpty(tenant.id, school.id);
  }

  const lead = await ensureLead(tenant.id, school.id);
  if (internalSmoke) {
    await db
      .update(leads)
      .set({ stage: "lost", eligible: false, updatedAt: new Date() })
      .where(eq(leads.id, lead.id));
  }

  // The visitor's statements are REPORTED CLAIMS with provenance — never
  // upgraded to crawler facts. The crawl below verifies independently.
  const claims: string[] = [];
  if (input.platform) claims.push(`platform: "${input.platform}"`);
  if (input.goals) claims.push(`goals: "${input.goals}"`);
  if (bridgeExternalId) claims.push(`externalId: "${bridgeExternalId}"`);
  if (internalSmoke) claims.push(`internalSmoke: "true"`);
  await db.insert(notes).values({
    tenantId: tenant.id,
    leadId: lead.id,
    body: `Inbound project inquiry from ${input.name} <${submitterEmail}> (reported_claim — visitor-stated, unverified)${claims.length ? `: ${claims.join("; ")}` : ""}${input.referrer ? ` [referrer: ${input.referrer}]` : ""}${input.utm ? ` [utm: ${JSON.stringify(input.utm)}]` : ""}`,
  });

  // Research crawl now; the inquiry follow-up is a human deliverable with a
  // one-business-day target surfaced in the activity feed.
  if (!internalSmoke && (school.websiteUrl || siteUrl)) {
    await enqueueJob(tenant.id, "crawl_site", { schoolId: school.id }, {
      dedupeKey: `crawl_site:${school.id}:inbound:${new Date().toISOString().slice(0, 10)}`,
    });
  }
  await emitActivity(
    tenant.id,
    "inbound_received",
    internalSmoke
      ? `Internal DiscNXT smoke received and excluded from worklists — ${input.business}`
      : `Project inquiry received from ${input.business} — due within one business day (inbound form)`,
    {
      schoolId: school.id,
      leadId: lead.id,
      meta: {
        source: "contact_form",
        due: internalSmoke ? null : "one_business_day",
        externalId: bridgeExternalId,
        internalSmoke,
      },
    },
  );
  await emitAudit({
    tenantId: tenant.id,
    eventType: "inbound.contact.submitted",
    entityType: "lead",
    entityId: lead.id,
    payload: {
      business: input.business,
      email: submitterEmail,
      siteDomain,
      platformClaim: input.platform ?? null,
      sourcePage: input.sourcePage ?? null,
      externalId: bridgeExternalId,
      internalSmoke,
      consent: "transactional_receipt_only",
    },
  });

  // Never promo-enroll — by construction: this path enqueues only the
  // research crawl; no draft/sequence job exists here, and consent to be
  // contacted about THIS request is never treated as marketing consent.
  return NextResponse.json(RECEIPT);
}
