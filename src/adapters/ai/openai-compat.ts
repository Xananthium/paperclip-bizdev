/**
 * Text-generation adapter for any OpenAI-compatible chat endpoint (OpenAI
 * itself, Groq, Gemini's compat endpoint, Ollama, …) plus Anthropic's
 * Messages API. Built per-tenant from the decrypted `ai_provider`
 * integration — see ./tenant.ts for loading and budget enforcement.
 *
 * Same trust posture as the Needle adapter: the provider is untrusted
 * external input. Never throws — every failure degrades to
 * { ok: false, reason } so callers can fall back to the deterministic
 * template path and log why.
 */
import type { AiIntegrationConfig } from "@/db/schema";
import { assertPublicUrl } from "@/lib/net-guard";
import type { AIAdapter, GenerateReason, GenerateResult } from "./types";

/** Free-tier providers can queue under load, and a local reasoning model
 * (GLM on this Mac: ~20 tok/s, thinks before it answers) legitimately takes
 * minutes. Drafting runs on the worker, off any request path, so a generous
 * timeout costs nothing — a hosted free tier (Groq) answers in seconds
 * regardless. */
const REQUEST_TIMEOUT_MS = 600_000;
/** Cap on RAW SSE bytes, not answer size: every streamed token arrives
 * wrapped in its own ~250-byte JSON frame, so a 4k-token reasoning answer is
 * ~1MB of frames. 16MB still bounds a runaway stream (the deadline bounds
 * its duration), while never truncating a legitimate draft. */
const MAX_RESPONSE_BYTES = 16_777_216;
const DEFAULT_MAX_TOKENS = 1024;

/** A REACH draft is two back-to-back calls (draft + judge) of up to 4k
 * tokens each — enough to trip Groq's free-tier tokens-per-minute meter,
 * which answers 429 with a Retry-After of a few seconds. That burst is the
 * common case, transient 5xxs the rare one; both deserve a short wait, not
 * an instant fallback to the template path. Retries happen inside the one
 * budgeted call, so the tenant meter still counts a single request. */
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504, 529]);
const MAX_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = [2_000, 10_000];
/** Groq's TPM window resets within a minute; a Retry-After beyond this is a
 * quota outage, not a burst — fall back instead of hanging the button. */
const MAX_RETRY_WAIT_MS = 60_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function retryDelayMs(response: Response, attempt: number): number {
  const header = response.headers.get("retry-after");
  if (header) {
    const secs = Number(header);
    if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, MAX_RETRY_WAIT_MS);
    const at = Date.parse(header); // the other legal form is an HTTP-date
    if (!Number.isNaN(at)) return Math.min(Math.max(at - Date.now(), 0), MAX_RETRY_WAIT_MS);
  }
  return RETRY_BACKOFF_MS[Math.min(attempt, RETRY_BACKOFF_MS.length - 1)];
}

const DEFAULT_BASE: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
};

function classifyFetchError(err: unknown): GenerateReason {
  if (err instanceof Error && err.name === "TimeoutError") return "timeout";
  return "unreachable";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

interface ProviderRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function buildRequest(
  config: AiIntegrationConfig,
  input: { system?: string; prompt: string; maxTokens?: number; temperature?: number },
): ProviderRequest | null {
  const base = (config.baseUrl || DEFAULT_BASE[config.provider] || "").replace(/\/$/, "");
  if (!base) return null;
  const maxTokens = input.maxTokens ?? DEFAULT_MAX_TOKENS;

  // Both dialects are requested as STREAMS. Not for UX — a slow local model
  // can think for >5 minutes before answering, and Node's fetch (undici)
  // aborts any request whose response HEADERS haven't arrived within 300s,
  // ignoring our own signal. A streaming response sends headers immediately,
  // so only our overall deadline applies.
  if (config.provider === "anthropic") {
    return {
      url: `${base}/messages`,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: {
        model: config.model ?? "claude-haiku-4-5-20251001",
        max_tokens: maxTokens,
        stream: true,
        ...(input.system ? { system: input.system } : {}),
        ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
        messages: [{ role: "user", content: input.prompt }],
      },
    };
  }

  // openai + openrouter + custom share the chat-completions shape.
  if (!config.model && config.provider === "custom") return null;
  const defaultModel = config.provider === "openrouter" ? "openrouter/auto" : "gpt-4o-mini";
  return {
    url: `${base}/chat/completions`,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: {
      model: config.model ?? defaultModel,
      max_tokens: maxTokens,
      stream: true,
      // OpenAI/Groq only send token counts on streams when asked; providers
      // that don't know this option (Ollama) ignore it harmlessly.
      stream_options: { include_usage: true },
      ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
      messages: [
        ...(input.system ? [{ role: "system", content: input.system }] : []),
        { role: "user", content: input.prompt },
      ],
    },
  };
}

/** Accumulate an SSE stream (`data: {json}` lines) from either dialect into
 * final text + usage. Exported for tests. */
export function parseSseStream(
  raw: string,
  provider: AiIntegrationConfig["provider"],
): GenerateResult {
  let content = "";
  let reasoning = "";
  let usage: { inputTokens: number; outputTokens: number } | undefined;
  let sawEvent = false;

  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    let data: unknown;
    try {
      data = JSON.parse(payload);
    } catch {
      continue; // a torn line mid-stream shouldn't kill the whole draft
    }
    if (!isPlainObject(data)) continue;
    sawEvent = true;

    if (provider === "anthropic") {
      if (data.type === "content_block_delta" && isPlainObject(data.delta)) {
        if (typeof data.delta.text === "string") content += data.delta.text;
      } else if (
        (data.type === "message_delta" || data.type === "message_start") &&
        isPlainObject(data.usage)
      ) {
        usage = {
          inputTokens: Math.max(usage?.inputTokens ?? 0, asCount(data.usage.input_tokens)),
          outputTokens: Math.max(usage?.outputTokens ?? 0, asCount(data.usage.output_tokens)),
        };
      } else if (isPlainObject(data.message) && isPlainObject(data.message.usage)) {
        usage = {
          inputTokens: asCount(data.message.usage.input_tokens),
          outputTokens: asCount(data.message.usage.output_tokens),
        };
      }
      continue;
    }

    const choices = Array.isArray(data.choices) ? data.choices : [];
    const first = choices[0];
    const delta = isPlainObject(first) && isPlainObject(first.delta) ? first.delta : null;
    if (delta) {
      if (typeof delta.content === "string") content += delta.content;
      // Reasoning models served through OpenAI-compat endpoints (Ollama's
      // GLM, R1-style free-tier models) stream thinking separately — and
      // sometimes strand the final answer there with `content` empty.
      if (typeof delta.reasoning === "string") reasoning += delta.reasoning;
      if (typeof delta.reasoning_content === "string") reasoning += delta.reasoning_content;
    }
    if (isPlainObject(data.usage)) {
      usage = {
        inputTokens: asCount(data.usage.prompt_tokens),
        outputTokens: asCount(data.usage.completion_tokens),
      };
    }
  }

  if (!sawEvent) return { ok: false, reason: "parse_error", detail: "no SSE events" };
  const text = content.trim() ? content : reasoning;
  if (!text.trim()) return { ok: false, reason: "empty_response" };
  return { ok: true, text, usage };
}

export function createTextAdapter(config: AiIntegrationConfig): AIAdapter {
  return {
    id: `text:${config.provider}`,
    capabilities: { toolRouting: false, textGeneration: true },
    async routeTools() {
      return { calls: [], reason: "not_configured" as const };
    },
    async generateText(input): Promise<GenerateResult> {
      const request = buildRequest(config, input);
      if (!request) return { ok: false, reason: "not_configured", detail: "missing base URL or model" };

      // Call-time SSRF guard (once, before the retry loop): the base URL is
      // tenant-configured and the save-time check is TOCTOU-vulnerable — a
      // hostname can be re-pointed after saving. Self-hosters running a
      // local Ollama/GLM endpoint set ALLOW_PRIVATE_EGRESS=1 (documented in
      // Settings → AI).
      try {
        await assertPublicUrl(request.url);
      } catch (err) {
        return {
          ok: false,
          reason: "unreachable",
          detail: err instanceof Error ? err.message : String(err),
        };
      }

      try {
        let response: Response;
        for (let attempt = 0; ; attempt++) {
          try {
            response = await fetch(request.url, {
              method: "POST",
              headers: request.headers,
              body: JSON.stringify(request.body),
              cache: "no-store",
              signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            });
          } catch (err) {
            return { ok: false, reason: classifyFetchError(err) };
          }
          if (response.ok) break;
          if (attempt >= MAX_ATTEMPTS - 1 || !RETRYABLE_STATUS.has(response.status)) {
            return { ok: false, reason: "bad_status", detail: `HTTP ${response.status}` };
          }
          void response.body?.cancel().catch(() => {});
          await sleep(retryDelayMs(response, attempt));
        }

        // Read the SSE body incrementally with a size cap; the same abort
        // signal covers the whole stream, so the deadline is end-to-end.
        let raw = "";
        try {
          const decoder = new TextDecoder();
          for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
            raw += decoder.decode(chunk, { stream: true });
            if (raw.length > MAX_RESPONSE_BYTES) {
              return { ok: false, reason: "parse_error", detail: "oversized response" };
            }
          }
          raw += decoder.decode();
        } catch (err) {
          return { ok: false, reason: classifyFetchError(err) };
        }

        // Some servers answer a stream:true request with plain JSON (older
        // proxies). Fall back to non-stream parsing when no SSE frame exists.
        if (!raw.includes("data:")) {
          try {
            const data = JSON.parse(raw) as Record<string, unknown>;
            const message =
              Array.isArray(data.choices) && isPlainObject(data.choices[0])
                ? (data.choices[0] as Record<string, unknown>).message
                : null;
            const text = isPlainObject(message) && typeof message.content === "string" ? message.content : "";
            if (!text.trim()) return { ok: false, reason: "empty_response" };
            return { ok: true, text };
          } catch {
            return { ok: false, reason: "parse_error" };
          }
        }

        return parseSseStream(raw, config.provider);
      } catch {
        return { ok: false, reason: "unreachable" };
      }
    },
  };
}
