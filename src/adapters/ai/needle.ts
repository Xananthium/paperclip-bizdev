/**
 * Adapter for the self-hosted Needle tool-router (cactus-compute/needle) —
 * a 26M-parameter model for single-shot tool ROUTING. Not conversational,
 * no text generation, no API key.
 *
 * Ported from the hardened client in ultimate/src/lib/needle.ts: treats the
 * service as untrusted external input — never throws, every failure mode
 * degrades to { calls: [], reason } so callers can distinguish "Needle found
 * nothing" (ok) from "Needle couldn't be consulted" (everything else).
 */
import type { AIAdapter, RouteReason, RouteResult, ToolCall, ToolSpec } from "./types";

const ROUTE_PATH = "/route";
/** Measured ~4.8s round-trip on this Mac (CPU JAX, 4-tool schema); the
 * worker consults Needle off the request path so a generous margin is free. */
const REQUEST_TIMEOUT_MS = 12000;
/** Response body cap enforced before JSON parsing (legit responses are <1KB). */
const MAX_RESPONSE_BYTES = 65536;
/** Truncate anomalous many-call responses rather than rejecting them. */
const MAX_TOOL_CALLS = 4;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toToolCall(value: unknown): ToolCall | null {
  if (!isPlainObject(value)) return null;
  const { name, arguments: args } = value;
  if (typeof name !== "string" || name.length === 0) return null;
  if (!isPlainObject(args)) return null;
  return { name, arguments: args };
}

function classifyFetchError(err: unknown): RouteReason {
  if (err instanceof Error && err.name === "TimeoutError") return "timeout";
  return "unreachable";
}

async function routeTools(query: string, tools: ToolSpec[]): Promise<RouteResult> {
  const baseUrl = process.env.NEEDLE_SERVICE_URL;
  if (!baseUrl) return { calls: [], reason: "not_configured" };

  try {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${ROUTE_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, tools }),
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      return { calls: [], reason: classifyFetchError(err) };
    }

    if (!response.ok) return { calls: [], reason: "bad_status" };

    const contentLength = response.headers.get("content-length");
    if (contentLength !== null && Number(contentLength) > MAX_RESPONSE_BYTES) {
      return { calls: [], reason: "oversized" };
    }
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > MAX_RESPONSE_BYTES) {
      return { calls: [], reason: "oversized" };
    }

    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { calls: [], reason: "parse_error" };
    }
    if (!Array.isArray(data)) return { calls: [], reason: "parse_error" };

    const calls: ToolCall[] = [];
    for (const item of data) {
      const call = toToolCall(item);
      if (call) calls.push(call);
    }
    return { calls: calls.slice(0, MAX_TOOL_CALLS), reason: "ok" };
  } catch {
    return { calls: [], reason: "unreachable" };
  }
}

export const needleAdapter: AIAdapter = {
  id: "needle",
  capabilities: { toolRouting: true, textGeneration: false },
  routeTools,
};
