/** Pluggable AI layer. Paperclip owns workflow, data, and business logic;
 * an AIAdapter only routes tool calls (and, optionally later, drafts text).
 * Adding a provider = one new file + one registerAIAdapter call. */

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema for the tool's arguments. */
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export type RouteReason =
  | "ok"
  | "not_configured"
  | "timeout"
  | "unreachable"
  | "bad_status"
  | "oversized"
  | "parse_error";

export interface RouteResult {
  calls: ToolCall[];
  reason: RouteReason;
}

export type GenerateReason =
  | "not_configured"
  | "timeout"
  | "unreachable"
  | "bad_status"
  | "empty_response"
  | "parse_error"
  | "budget_exhausted";

export type GenerateResult =
  | {
      ok: true;
      text: string;
      /** Provider-reported token counts when available — feeds ai_usage. */
      usage?: { inputTokens: number; outputTokens: number };
    }
  | { ok: false; reason: GenerateReason; detail?: string };

export interface AIAdapter {
  readonly id: string;
  readonly capabilities: {
    toolRouting: boolean;
    textGeneration: boolean;
  };
  /** Never throws — degrades to { calls: [], reason } on any failure. */
  routeTools(query: string, tools: ToolSpec[]): Promise<RouteResult>;
  /** Optional: only adapters with capabilities.textGeneration implement this.
   * Never throws — degrades to { ok: false, reason } on any failure. */
  generateText?(input: {
    system?: string;
    prompt: string;
    maxTokens?: number;
    temperature?: number;
  }): Promise<GenerateResult>;
}
