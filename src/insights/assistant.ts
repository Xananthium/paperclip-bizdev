/** AI-assisted report creation: natural language → a DRAFT ReportSpec.
 *
 * Safety shape (blueprint §15): the model can only emit a ReportSpec, which
 * then passes the SAME zod + semantic validation as a hand-built one — it
 * cannot invent fields, metrics, or SQL, cannot weaken tenant scope (specs
 * carry no tenant), and nothing runs or saves without the user previewing
 * and explicitly saving in the builder. No provider configured → a clear
 * "not available" answer, never a degraded guess. */
import type { TenantSettings } from "@/db/schema";
import { generateForTenant } from "@/adapters/ai/tenant";
import { serializeCatalog } from "./gate";
import { parseReportSpec, type ReportSpec } from "./spec";
import { validateSpec } from "./validate";
import type { RunWarning } from "./types";

export interface AssistantResult {
  ok: boolean;
  spec?: ReportSpec;
  /** The model's one-line reading of the question, shown to the user. */
  interpretation?: string;
  errors?: string[];
  warnings?: RunWarning[];
  reason?: "not_configured" | "budget_exhausted" | "provider_error" | "invalid_output";
}

function catalogPrompt(): string {
  const catalog = serializeCatalog();
  const sources = catalog.dataSources
    .map(
      (s) =>
        `- ${s.key}: dims [${s.fields.filter((f) => f.dimension && !f.timeDimension).map((f) => f.key).join(", ")}], time fields [${s.fields.filter((f) => f.timeDimension).map((f) => f.key).join(", ")}]`,
    )
    .join("\n");
  const metrics = catalog.metrics
    .map((m) => `- ${m.key} (source ${m.source}${m.certified ? ", certified" : ""}${m.passive ? ", PASSIVE — avoid" : ""}): ${m.description.slice(0, 110)}`)
    .join("\n");
  return `DATA SOURCES:\n${sources}\n\nMETRICS:\n${metrics}`;
}

const SYSTEM = `You translate business questions into a ReportSpec JSON for a CRM reporting engine.
Rules — violating any makes the output useless:
1. Use ONLY metric keys and field keys from the catalog below. NEVER invent one.
2. All metrics in one spec must share one data_source.
3. Prefer certified metrics; never use PASSIVE metrics unless explicitly asked about opens.
4. Snapshot metrics (lead/pipeline counts) use {"mode":"all_time"} and no date dimensions.
5. When the question is ambiguous, pick the safest common reading and state it in "interpretation".
6. Output STRICT JSON, nothing else: {"interpretation": "...", "spec": {ReportSpec}}.
ReportSpec shape: {"schema_version":1,"data_source":str,"measures":[{"metric":str}],"dimensions":[{"field":str,"date_grain":"day|week|month|quarter"?}],"time_range":{"mode":"relative","relative_period":"last_7d|last_14d|last_30d|last_90d|last_full_week|last_full_month|mtd|qtd|ytd"}|{"mode":"all_time"},"comparison":"none|previous_period|previous_year","filters":{"op":"and","children":[{"op":"eq|neq|contains|gt|gte|lt|lte|is_null|not_null","field":str,"value":any}]}?,"row_limit":100}`;

export async function draftSpecFromQuestion(
  tenant: { id: string; settings: TenantSettings },
  question: string,
): Promise<AssistantResult> {
  const generated = await generateForTenant(tenant, {
    system: SYSTEM,
    prompt: `${catalogPrompt()}\n\nQUESTION: ${question.slice(0, 500)}\n\nJSON:`,
    maxTokens: 900,
    temperature: 0,
  });
  if (!generated.ok) {
    return {
      ok: false,
      reason: generated.reason === "not_configured" || generated.reason === "budget_exhausted" ? generated.reason : "provider_error",
      errors: [
        generated.reason === "not_configured"
          ? "No AI provider is connected for this workspace (Settings → AI)."
          : generated.reason === "budget_exhausted"
            ? "Today's AI request budget is used up."
            : "The AI provider returned an error — try again.",
      ],
    };
  }

  let parsedJson: { interpretation?: string; spec?: unknown };
  try {
    const text = generated.text.trim().replace(/^```(?:json)?/, "").replace(/```$/, "").trim();
    parsedJson = JSON.parse(text);
  } catch {
    return { ok: false, reason: "invalid_output", errors: ["The model didn't return valid JSON — try rephrasing."] };
  }

  const specParsed = parseReportSpec(parsedJson.spec);
  if (!specParsed.ok) {
    return { ok: false, reason: "invalid_output", errors: specParsed.issues };
  }
  const validation = validateSpec(specParsed.spec);
  if (!validation.ok) {
    // The model referenced something that doesn't exist — refuse rather
    // than "fix" it silently.
    return { ok: false, reason: "invalid_output", errors: validation.errors };
  }
  return {
    ok: true,
    spec: specParsed.spec,
    interpretation: typeof parsedJson.interpretation === "string" ? parsedJson.interpretation.slice(0, 300) : undefined,
    warnings: validation.warnings,
  };
}
