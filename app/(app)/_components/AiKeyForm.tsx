"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface Props {
  configured: boolean;
  status: string | null;
  lastError: string | null;
  initial: {
    provider: "openai" | "anthropic" | "custom";
    baseUrl: string;
    model: string;
    spendCapUsd: number;
  };
  canEdit: boolean;
}

export function AiKeyForm({ configured, status, lastError, initial, canEdit }: Props) {
  const router = useRouter();
  const [form, setForm] = useState({ ...initial, apiKey: "" });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    const res = await fetch("/api/settings/ai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: form.provider,
        apiKey: form.apiKey,
        baseUrl: form.baseUrl || undefined,
        model: form.model || undefined,
        spendCapUsd: form.spendCapUsd,
      }),
    });
    setBusy(false);
    const data = await res.json().catch(() => ({}));
    setResult(data.ok ? `✓ ${data.detail ?? "Key accepted"}` : `✕ ${data.error ?? "Failed"}`);
    // The key is never echoed back, and it is cleared here so it does not
    // sit in a form field for the rest of the session.
    setForm({ ...form, apiKey: "" });
    router.refresh();
  }

  async function remove() {
    setBusy(true);
    await fetch("/api/settings/ai", { method: "DELETE" });
    setBusy(false);
    setResult("✓ Key removed — everything keeps working.");
    router.refresh();
  }

  const input = "mt-1 w-full rounded-md border border-edge px-3 py-2 text-sm";
  const field = "mb-4 block text-sm font-medium";

  return (
    <div className="max-w-xl space-y-6">
      <form onSubmit={submit} className="rounded-xl border border-edge bg-surface p-5">
        <h2 className="mb-1 font-medium">Bring your own key</h2>
        <p className="mb-4 text-xs text-muted">
          Your key, your provider account, your bill. Paperclip stores it
          encrypted (AES-256-GCM) and never shows it again — not to your
          browser, not to us.
          {configured && <span className="ml-1 text-teal">Currently connected.</span>}
          {status === "error" && (
            <span className="ml-1 text-danger">
              Last check failed{lastError ? `: ${lastError}` : ""}.
            </span>
          )}
        </p>

        <label className={field}>
          Provider
          <select
            className={input}
            value={form.provider}
            disabled={!canEdit}
            onChange={(e) =>
              setForm({ ...form, provider: e.target.value as Props["initial"]["provider"] })
            }
          >
            <option value="openai">OpenAI</option>
            <option value="anthropic">Anthropic</option>
            <option value="custom">Other (OpenAI-compatible)</option>
          </select>
        </label>

        {form.provider === "custom" && (
          <label className={field}>
            Base URL
            <input
              className={input}
              value={form.baseUrl}
              disabled={!canEdit}
              onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
              placeholder="https://your-host/v1"
            />
          </label>
        )}

        <label className={field}>
          API key
          <input
            className={input}
            type="password"
            required
            value={form.apiKey}
            disabled={!canEdit}
            onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
            placeholder={configured ? "•••••••• — paste a new key to replace" : "sk-…"}
          />
        </label>

        <label className={field}>
          Model (optional)
          <input
            className={input}
            value={form.model}
            disabled={!canEdit}
            onChange={(e) => setForm({ ...form, model: e.target.value })}
            placeholder="leave blank for the provider default"
          />
        </label>

        <label className={field}>
          Monthly spend cap (USD)
          <input
            type="number"
            min={1}
            className={input}
            value={form.spendCapUsd}
            disabled={!canEdit}
            onChange={(e) => setForm({ ...form, spendCapUsd: Number(e.target.value) })}
          />
        </label>

        {/* Stated exactly as built. Claiming a cap that does not stop
            anything would be worse than having no cap field at all: the
            customer would stop watching their provider dashboard. */}
        <div className="mb-4 rounded-md border border-amber/60 bg-amber/10 p-3 text-xs text-amber">
          <strong>This cap is saved, not yet enforced.</strong> Nothing in
          Paperclip calls your key today — the LLM adapter is not wired up — so
          there is no spend for it to stop and no usage meter behind it. When
          the adapter lands, enforcement belongs at that call site. Until then,
          treat your provider&apos;s own billing limits as the real ceiling.
        </div>

        <div className="flex gap-2">
          <button
            type="submit"
            disabled={!canEdit || busy}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hi disabled:opacity-50"
          >
            {busy ? "Checking…" : configured ? "Replace & test key" : "Save & test key"}
          </button>
          {configured && (
            <button
              type="button"
              onClick={remove}
              disabled={!canEdit || busy}
              className="rounded-md border border-edge px-4 py-2 text-sm font-medium text-muted hover:text-danger disabled:opacity-50"
            >
              Remove key
            </button>
          )}
        </div>

        {!canEdit && (
          <p className="mt-3 text-xs text-muted">Only the workspace owner can change this.</p>
        )}
        {result && (
          <p className={`mt-3 text-sm ${result.startsWith("✓") ? "text-teal" : "text-danger"}`}>
            {result}
          </p>
        )}
      </form>

      <section className="rounded-xl border border-edge bg-surface p-5">
        <h2 className="mb-2 font-medium">What a key adds</h2>
        <ul className="space-y-3 text-sm text-muted">
          <li>
            <span className="font-medium text-ink">
              School names out of prose-shaped sources.
            </span>{" "}
            Some rosters are announcements and articles rather than tables. The
            deterministic parsers skip those; a language model can read them.
          </li>
          <li>
            <span className="font-medium text-ink">Better outreach drafting.</span>{" "}
            Drafts already get written from the crawled signals. A model makes
            them read less like a template — you still approve every send.
          </li>
        </ul>
        <p className="mt-4 text-xs text-muted">
          Neither of these gates anything. Without a key, prose sources are
          simply not read and drafts use the built-in templates.
        </p>

        <h3 className="mt-5 mb-2 text-sm font-medium">What it costs</h3>
        <p className="text-xs leading-relaxed text-muted">
          Both jobs are short-prompt, short-output work — roughly a page of text
          in and a paragraph out, a few thousand tokens per call. Extraction runs
          once per prose source per sweep (a handful of calls a day); drafting
          runs once per lead you choose to draft. On mainstream models that puts
          normal use in the low single-digit dollars per month, and heavy use in
          the tens. Rates change often, so check your provider&apos;s current
          pricing page — the bill is theirs to you, not ours.
        </p>
      </section>
    </div>
  );
}
