import { NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/auth/api";
import { enqueueJob } from "@/worker/queue";

const bodySchema = z.object({
  state: z.string().length(2).regex(/^[A-Za-z]{2}$/),
  limit: z.number().int().min(1).max(100).default(25),
});

/** Autonomous discovery: find colleges in a state from the federal
 * directory and research them — no lists, no manual entry. */
export const POST = withAuth(async (req, auth) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const state = parsed.data.state.toUpperCase();
  await enqueueJob(
    auth.tenant.id,
    "discover_schools",
    { state, limit: parsed.data.limit },
    { dedupeKey: `discover:${auth.tenant.id}:${state}:${Date.now()}` },
  );
  return NextResponse.json({ ok: true });
});
