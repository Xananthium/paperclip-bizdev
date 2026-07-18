/** The AI consultation point. The pipeline is fully deterministic without
 * AI; where a decision genuinely varies with data, we ask the tenant's
 * routing adapter (default: Needle) to pick a tool. The answer is validated
 * hard (offered-tool allowlist + zod args); anything less falls back to the
 * deterministic default. Every consultation is logged to needle_decisions
 * so the AI layer's value is measurable. */
import type { z } from "zod";
import { db } from "@/db/client";
import { needleDecisions } from "@/db/schema";
import { getRoutingAdapter } from "@/adapters/ai/registry";
import { emitActivity } from "@/activity/emit";
import type { ToolSpec } from "@/adapters/ai/types";

export interface Decision<TName extends string> {
  tool: TName;
  args: Record<string, unknown>;
  viaAI: boolean;
}

export async function decideTool<TName extends string>(input: {
  jobId?: string;
  tenantId: string;
  /** For the activity feed. */
  schoolId?: string;
  routingAdapterId: string | undefined;
  stateSummary: string;
  specs: ToolSpec[];
  schemas: Record<TName, z.ZodType>;
  /** Tools allowed this round (subset of specs, e.g. not-yet-tried ones). */
  allowed: TName[];
  fallback: TName;
}): Promise<Decision<TName>> {
  const adapter = getRoutingAdapter(input.routingAdapterId);
  const offeredSpecs = input.specs.filter((s) =>
    (input.allowed as string[]).includes(s.name),
  );

  const result = await adapter.routeTools(input.stateSummary, offeredSpecs);

  let chosen: Decision<TName> | null = null;
  for (const call of result.calls) {
    if (!(input.allowed as string[]).includes(call.name)) continue;
    const schema = input.schemas[call.name as TName];
    const parsed = schema.safeParse(call.arguments);
    if (!parsed.success) continue;
    chosen = {
      tool: call.name as TName,
      args: parsed.data as Record<string, unknown>,
      viaAI: true,
    };
    break;
  }

  await db.insert(needleDecisions).values({
    jobId: input.jobId,
    tenantId: input.tenantId,
    adapterId: adapter.id,
    stateSummary: input.stateSummary,
    toolsOffered: offeredSpecs.map((s) => s.name),
    callsReturned: result.calls,
    reason: result.reason,
    accepted: chosen !== null,
    fallbackTool: chosen ? null : input.fallback,
  });

  const decision = chosen ?? { tool: input.fallback, args: {}, viaAI: false };
  await emitActivity(
    input.tenantId,
    "needle_decision",
    decision.viaAI
      ? `Needle chose: ${decision.tool.replace(/_/g, " ")}`
      : `Fallback route: ${decision.tool.replace(/_/g, " ")} (Needle: ${result.reason})`,
    { schoolId: input.schoolId, meta: { viaAI: decision.viaAI, reason: result.reason } },
  );
  return decision;
}
