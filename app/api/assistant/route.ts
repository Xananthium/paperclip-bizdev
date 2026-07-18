/** The customer's assistant (⌘K bar): natural language → Needle picks a GUI
 * tool → hard validation → the client executes (navigate/filter). Fallback
 * on anything less: plain lead search. Needle is routing-only. */
import { NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/auth/api";
import { getRoutingAdapter } from "@/adapters/ai/registry";
import type { ToolSpec } from "@/adapters/ai/types";
import { db } from "@/db/client";
import { needleDecisions } from "@/db/schema";

// Terse one-sentence descriptions — the 26M router degrades on long prose.
const ASSISTANT_TOOLS: ToolSpec[] = [
  {
    name: "search_leads",
    description: "Search leads and schools by name or keyword.",
    parameters: { type: "object", properties: { query: { type: "string" } } },
  },
  {
    name: "filter_leads",
    description: "Filter the leads list by state, stage or minimum score.",
    parameters: {
      type: "object",
      properties: {
        state: { type: "string" },
        stage: { type: "string" },
        min_score: { type: "number" },
      },
    },
  },
  {
    name: "start_research",
    description: "Research a new school by name and website url.",
    parameters: {
      type: "object",
      properties: { name: { type: "string" }, url: { type: "string" } },
    },
  },
  {
    name: "show_pending_approvals",
    description: "Show outreach drafts waiting for approval.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "show_activity",
    description: "Show the live activity feed.",
    parameters: { type: "object", properties: {} },
  },
];

const toolSchemas: Record<string, z.ZodType> = {
  search_leads: z.object({ query: z.string().optional() }),
  filter_leads: z.object({
    state: z.string().optional(),
    stage: z.string().optional(),
    min_score: z.coerce.number().optional(),
  }),
  start_research: z.object({ name: z.string().optional(), url: z.string().optional() }),
  show_pending_approvals: z.object({}),
  show_activity: z.object({}),
};

const bodySchema = z.object({ query: z.string().min(1).max(300) });

export const POST = withAuth(async (req, auth) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const query = parsed.data.query.trim();

  const adapter = getRoutingAdapter(auth.tenant.settings.routingAdapter);
  const result = await adapter.routeTools(query, ASSISTANT_TOOLS);

  let action: { tool: string; args: Record<string, unknown> } | null = null;
  for (const call of result.calls) {
    const schema = toolSchemas[call.name];
    if (!schema) continue;
    const args = schema.safeParse(call.arguments);
    if (!args.success) continue;
    action = { tool: call.name, args: args.data as Record<string, unknown> };
    break;
  }

  await db.insert(needleDecisions).values({
    tenantId: auth.tenant.id,
    adapterId: adapter.id,
    stateSummary: `assistant: ${query.slice(0, 200)}`,
    toolsOffered: ASSISTANT_TOOLS.map((t) => t.name),
    callsReturned: result.calls,
    reason: result.reason,
    accepted: action !== null,
    fallbackTool: action ? null : "search_leads",
  });

  // Deterministic fallback: treat the whole query as a lead search.
  return NextResponse.json({
    action: action ?? { tool: "search_leads", args: { query } },
    viaAI: action !== null,
    reason: result.reason,
  });
});
