import { describe, expect, it } from "vitest";
import { parseSseStream } from "@/adapters/ai/openai-compat";

function sse(events: unknown[]): string {
  return events.map((e) => `data: ${JSON.stringify(e)}`).join("\n\n") + "\n\ndata: [DONE]\n";
}

describe("parseSseStream — openai dialect", () => {
  it("accumulates content deltas and final usage", () => {
    const raw = sse([
      { choices: [{ delta: { role: "assistant" } }] },
      { choices: [{ delta: { content: '{"a":' } }] },
      { choices: [{ delta: { content: "1}" } }] },
      { choices: [], usage: { prompt_tokens: 12, completion_tokens: 7 } },
    ]);
    expect(parseSseStream(raw, "custom")).toEqual({
      ok: true,
      text: '{"a":1}',
      usage: { inputTokens: 12, outputTokens: 7 },
    });
  });

  it("falls back to streamed reasoning when content never arrives", () => {
    const raw = sse([
      { choices: [{ delta: { reasoning: "thinking… " } }] },
      { choices: [{ delta: { reasoning: '{"score": 3}' } }] },
    ]);
    const result = parseSseStream(raw, "custom");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.text).toContain('{"score": 3}');
  });

  it("prefers content over reasoning when both stream", () => {
    const raw = sse([
      { choices: [{ delta: { reasoning: "let me think" } }] },
      { choices: [{ delta: { content: "final answer" } }] },
    ]);
    const result = parseSseStream(raw, "custom");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.text).toBe("final answer");
  });

  it("survives a torn frame mid-stream", () => {
    const raw =
      'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: {"choices":[{"del\n\ndata: [DONE]\n';
    const result = parseSseStream(raw, "custom");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.text).toBe("ok");
  });

  it("reports empty and eventless streams distinctly", () => {
    expect(parseSseStream("data: [DONE]\n", "custom")).toMatchObject({ ok: false, reason: "parse_error" });
    expect(
      parseSseStream(sse([{ choices: [{ delta: {} }] }]), "custom"),
    ).toMatchObject({ ok: false, reason: "empty_response" });
  });
});

describe("parseSseStream — anthropic dialect", () => {
  it("accumulates text deltas and merges usage from start + delta events", () => {
    const raw = sse([
      { type: "message_start", message: { usage: { input_tokens: 40, output_tokens: 1 } } },
      { type: "content_block_delta", delta: { type: "text_delta", text: "Hello " } },
      { type: "content_block_delta", delta: { type: "text_delta", text: "world" } },
      { type: "message_delta", usage: { output_tokens: 9 } },
    ]);
    const result = parseSseStream(raw, "anthropic");
    expect(result).toEqual({
      ok: true,
      text: "Hello world",
      usage: { inputTokens: 40, outputTokens: 9 },
    });
  });
});
