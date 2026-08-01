import { afterEach, describe, expect, it, vi } from "vitest";
import { createTextAdapter } from "@/adapters/ai/openai-compat";
import type { AiIntegrationConfig } from "@/db/schema";

const config: AiIntegrationConfig = {
  provider: "custom",
  apiKey: "test-key",
  baseUrl: "https://api.groq.com/openai/v1",
  model: "llama-3.3-70b-versatile",
};

function sseOk(text: string): Response {
  const raw = `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n`;
  return new Response(raw, { status: 200 });
}

function status(code: number, retryAfterSecs = 0): Response {
  return new Response("rate limited", {
    status: code,
    headers: { "retry-after": String(retryAfterSecs) },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("createTextAdapter — transient-status retry", () => {
  it("retries a 429 burst and returns the eventual draft", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(status(429))
      .mockResolvedValueOnce(sseOk("second time lucky"));
    vi.stubGlobal("fetch", fetchMock);

    const result = await createTextAdapter(config).generateText!({ prompt: "draft it" });
    expect(result).toMatchObject({ ok: true, text: "second time lucky" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after three attempts and reports the status", async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(status(429)));
    vi.stubGlobal("fetch", fetchMock);

    const result = await createTextAdapter(config).generateText!({ prompt: "draft it" });
    expect(result).toEqual({ ok: false, reason: "bad_status", detail: "HTTP 429" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not retry a non-transient status", async () => {
    const fetchMock = vi.fn().mockResolvedValue(status(401));
    vi.stubGlobal("fetch", fetchMock);

    const result = await createTextAdapter(config).generateText!({ prompt: "draft it" });
    expect(result).toEqual({ ok: false, reason: "bad_status", detail: "HTTP 401" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
