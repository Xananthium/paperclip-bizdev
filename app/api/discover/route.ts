import { NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/auth/api";
import { enqueueJob } from "@/worker/queue";
import { resolveTenantTerritory } from "@/territory";

const bodySchema = z.object({
  state: z.string().length(2).regex(/^[A-Za-z]{2}$/),
  limit: z.number().int().min(1).max(100).default(25),
});

/** Autonomous discovery: hunt a state for prospects and research them — no
 * lists, no manual entry. Education packs search the federal college
 * directory; map-hunting packs search public OSM data. */
export const POST = withAuth(async (req, auth) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const state = parsed.data.state.toUpperCase();
  // A tenant with a configured territory only hunts inside it — an
  // unconstrained dropdown once let a stray click hunt Illinois for a
  // Pennsylvania-only tenant. No territory configured = anywhere (legacy).
  const territory = resolveTenantTerritory(auth.tenant.settings);
  if (
    territory.length > 0 &&
    !territory.includes("US") &&
    !territory.includes(`US-${state}`)
  ) {
    return NextResponse.json(
      { error: "territory_not_configured", territory },
      { status: 422 },
    );
  }
  await enqueueJob(
    auth.tenant.id,
    "discover_schools",
    { state, limit: parsed.data.limit },
    { dedupeKey: `discover:${auth.tenant.id}:${state}:${Date.now()}` },
  );
  return NextResponse.json({ ok: true });
});
