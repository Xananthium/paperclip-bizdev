import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { raceEvents, eventSponsors, schools } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { linkSponsorsToEvent } from "@/discovery/sponsors";
import { enqueueJob } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";

const sponsorSchema = z.object({
  sponsors: z
    .array(
      z.object({
        name: z.string().min(2).max(120),
        url: z.string().url().max(500).nullable().optional(),
        via: z.enum(["jsonld", "section", "text", "manual"]).optional(),
      }),
    )
    .min(1)
    .max(100),
});

/** The event's sponsors, with the account each one became. */
export const GET = withAuth(async (_req, auth, params) => {
  const rows = await db
    .select({
      id: eventSponsors.id,
      schoolId: eventSponsors.schoolId,
      name: schools.name,
      websiteUrl: schools.websiteUrl,
      crawlStatus: schools.crawlStatus,
      tier: eventSponsors.tier,
      via: eventSponsors.via,
      sourceUrl: eventSponsors.sourceUrl,
      createdAt: eventSponsors.createdAt,
    })
    .from(eventSponsors)
    .innerJoin(schools, eq(eventSponsors.schoolId, schools.id))
    .where(
      and(eq(eventSponsors.eventId, params.id), eq(eventSponsors.tenantId, auth.tenant.id)),
    )
    .orderBy(desc(eventSponsors.createdAt));

  return NextResponse.json({ sponsors: rows });
});

/** Attach sponsors to an event: each becomes a `company` account, linked
 * back to the event with the page it was read from, and — when it has a
 * site of its own — put straight into the crawl queue so its people can be
 * found. */
export const POST = withAuth(async (req, auth, params) => {
  const parsed = sponsorSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const [event] = await db
    .select({ id: raceEvents.id, name: raceEvents.name, state: raceEvents.state })
    .from(raceEvents)
    .where(and(eq(raceEvents.id, params.id), eq(raceEvents.tenantId, auth.tenant.id)));
  if (!event) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const results = await linkSponsorsToEvent(
    auth.tenant.id,
    event.id,
    parsed.data.sponsors.map((s) => ({
      name: s.name,
      url: s.url ?? null,
      via: s.via ?? "manual",
    })),
    { state: event.state },
  );

  // Only accounts created just now are queued. Re-reading an event page is
  // the normal way to pick up new sponsors, and it must not re-crawl the
  // twenty companies already on file.
  let queued = 0;
  for (const r of results) {
    if (!r.crawlUrl) continue;
    await enqueueJob(auth.tenant.id, "crawl_site", { schoolId: r.schoolId }, {
      dedupeKey: `crawl_site:${r.schoolId}`,
    });
    queued += 1;
  }

  // Every sponsor (matched or created, with or without a website) gets an
  // immediate rescore so the event-sponsorship demand hit lands now — the
  // crawl chain only rescores accounts with a site, and name-only sponsors
  // would otherwise wait for the nightly event_rescore sweep. Event id in
  // the dedupe key: done jobs persist and jobs_dedupe_ux is global-forever,
  // so "first link of this sponsor to this event" scores once; later date
  // edits and event passage are the sweep's job.
  for (const r of results) {
    await enqueueJob(auth.tenant.id, "score_lead", { schoolId: r.schoolId }, {
      dedupeKey: `score_lead:${r.schoolId}:sponsor:${event.id}`,
    });
  }

  const created = results.filter((r) => r.created).length;
  if (results.length > 0) {
    await emitActivity(
      auth.tenant.id,
      "pipeline_kicked",
      `${results.length} sponsor(s) attached to ${event.name}` +
        (created ? `, ${created} new account(s)` : ""),
    );
  }

  return NextResponse.json({
    ok: true,
    attached: results.length,
    created,
    queued,
    // Named so the operator can be told what will NOT happen: a sponsor
    // with no site of its own cannot be researched.
    withoutSite: results.filter((r) => r.created && !r.crawlUrl).map((r) => r.name),
  });
});
