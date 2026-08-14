import { NextResponse } from "next/server";
import { withAuth } from "@/auth/api";
import { requireInsights, serializeCatalog } from "@/insights/gate";

/** The whole catalog in one call — data sources, fields, metrics with
 * versions and passive/alertable flags. What the builder UI renders. */
export const GET = withAuth(async (_req, auth) => {
  const gate = requireInsights(auth);
  if (gate) return gate;
  return NextResponse.json(serializeCatalog());
});
