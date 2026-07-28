"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

interface TemplateRow {
  id: string;
  key: string;
  variant: number;
  subjectTemplate: string;
  bodyTemplate: string;
  scope: "tenant" | "stock";
}

export function TemplateEditor({ templates }: { templates: TemplateRow[] }) {
  const router = useRouter();
  // Selection is by ROW id, not key: several variants share a key, and
  // selecting by key highlighted (and loaded) all of them at once.
  const [selectedId, setSelectedId] = useState(templates[0]?.id ?? "");
  const [key, setKey] = useState(templates[0]?.key ?? "");
  const [variant, setVariant] = useState(templates[0]?.variant ?? 0);
  const [subject, setSubject] = useState(templates[0]?.subjectTemplate ?? "");
  const [body, setBody] = useState(templates[0]?.bodyTemplate ?? "");
  const [preview, setPreview] = useState<{ subject: string; text: string; ok: boolean; missingSlots: string[]; availableSlots: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  function load(t: TemplateRow) {
    setSelectedId(t.id);
    setKey(t.key);
    setVariant(t.variant);
    setSubject(t.subjectTemplate);
    setBody(t.bodyTemplate);
    setSaved(null);
  }

  useEffect(() => {
    const timer = setTimeout(async () => {
      if (!subject && !body) return;
      const res = await fetch("/api/templates/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subjectTemplate: subject, bodyTemplate: body }),
      });
      if (res.ok) setPreview(await res.json());
    }, 500);
    return () => clearTimeout(timer);
  }, [subject, body]);

  async function save() {
    setBusy(true);
    setSaved(null);
    const res = await fetch("/api/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, variant, subjectTemplate: subject, bodyTemplate: body }),
    });
    setBusy(false);
    if (res.ok) {
      setSaved("Saved — your version now wins over the stock one.");
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      setSaved(
        data.error === "unknown_slots"
          ? `Unknown slots: ${(data.missingSlots ?? []).join(", ")}`
          : "Save failed.",
      );
    }
  }

  const stock = templates.filter((t) => t.scope === "stock");
  const tenant = templates.filter((t) => t.scope === "tenant");

  return (
    <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Your greetings</h3>
        <div className="mb-4 space-y-1">
          {tenant.map((t) => (
            <button key={t.id} onClick={() => load(t)}
              className={`block w-full rounded-md px-3 py-2 text-left text-sm ${selectedId === t.id ? "bg-primary/15 text-primary-hi" : "hover:bg-raised"}`}>
              {t.key} <span className="text-xs text-muted">v{t.variant}</span>{" "}
              <span className="text-xs text-magenta">custom</span>
            </button>
          ))}
          {tenant.length === 0 && <p className="px-3 text-xs text-muted/70">None yet — edit a stock one and save.</p>}
        </div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Stock</h3>
        <div className="space-y-1">
          {stock.map((t) => (
            <button key={t.id} onClick={() => load(t)}
              className={`block w-full rounded-md px-3 py-2 text-left text-sm ${selectedId === t.id ? "bg-primary/15 text-primary-hi" : "hover:bg-raised"}`}>
              {t.key} <span className="text-xs text-muted">v{t.variant}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-3 flex flex-col gap-3 md:flex-row md:items-end">
          <label className="flex flex-col gap-1 text-xs text-muted">
            Key
            <input value={key} onChange={(e) => setKey(e.target.value)}
              className="w-full rounded-md border border-edge px-3 py-2 text-sm font-mono md:w-64" />
          </label>
          <button onClick={save} disabled={busy}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hi disabled:opacity-50">
            {busy ? "Saving…" : "Save as my version"}
          </button>
          {saved && <span className="text-xs text-muted">{saved}</span>}
        </div>
        <label className="mb-3 block text-sm">
          <span className="text-xs text-muted">Subject</span>
          <input value={subject} onChange={(e) => setSubject(e.target.value)}
            className="mt-1 w-full rounded-md border border-edge px-3 py-2 text-sm" />
        </label>
        <label className="mb-3 block text-sm">
          <span className="text-xs text-muted">Body</span>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={12}
            className="mt-1 w-full rounded-md border border-edge px-3 py-2 font-mono text-sm" />
        </label>
        {preview && (
          <div className="rounded-xl border border-edge bg-raised/40 p-4">
            <div className="mb-1 text-xs uppercase tracking-wide text-muted">
              Preview {preview.ok ? "" : `— missing: ${preview.missingSlots.join(", ")}`}
            </div>
            <div className="mb-2 text-sm font-medium">{preview.subject}</div>
            <pre className="whitespace-pre-wrap font-mono text-[13px] text-ink/80">{preview.text}</pre>
            <div className="mt-3 text-xs text-muted/70">
              Slots: {preview.availableSlots.map((s) => `{{${s}}}`).join("  ")}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
