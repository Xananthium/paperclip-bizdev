"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function IntegrationsForm({ configured }: { configured: boolean }) {
  const router = useRouter();
  const [form, setForm] = useState({
    baseUrl: "http://127.0.0.1:3100",
    apiKey: "",
    companyId: "",
  });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    const res = await fetch("/api/integrations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "paperclip_agents",
        baseUrl: form.baseUrl,
        apiKey: form.apiKey,
        companyId: form.companyId || undefined,
      }),
    });
    setBusy(false);
    const data = await res.json().catch(() => ({}));
    setResult(data.ok ? `✓ ${data.detail ?? "Connected"}` : `✕ ${data.error ?? "Failed"}`);
    router.refresh();
  }

  const input = "mt-1 w-full rounded-md border border-edge px-3 py-2 text-sm";

  return (
    <form onSubmit={submit} className="max-w-md rounded-xl border border-edge bg-surface p-5">
      <h3 className="mb-1 font-medium">Paperclip Agents</h3>
      <p className="mb-4 text-xs text-muted">
        Connect your agent team. They review drafts and tune your playbook —
        they never send email; the approval gate stays with you.
        {configured && <span className="ml-1 text-teal">Currently connected.</span>}
      </p>
      <label className="mb-3 block text-sm font-medium">
        Control plane URL
        <input className={input} required value={form.baseUrl}
          onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
      </label>
      <label className="mb-3 block text-sm font-medium">
        API key
        <input className={input} type="password" value={form.apiKey}
          onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
          placeholder="leave blank for local loopback auth" />
      </label>
      <label className="mb-4 block text-sm font-medium">
        Company ID (optional)
        <input className={input} value={form.companyId}
          onChange={(e) => setForm({ ...form, companyId: e.target.value })}
          placeholder="defaults to first org" />
      </label>
      <button type="submit" disabled={busy}
        className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hi disabled:opacity-50">
        {busy ? "Testing…" : "Save & test connection"}
      </button>
      {result && <p className={`mt-3 text-sm ${result.startsWith("✓") ? "text-teal" : "text-danger"}`}>{result}</p>}
    </form>
  );
}
