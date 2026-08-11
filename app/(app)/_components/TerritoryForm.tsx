"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { US_STATES, MIDWEST_STATES } from "@/territory";

interface Props {
  initialTerritoryStates?: string[];
  canEdit: boolean;
}

export function TerritoryForm({ initialTerritoryStates, canEdit, accountNoun = "school" }: Props & { accountNoun?: string }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(
    new Set((initialTerritoryStates ?? []).map((code) => code.toUpperCase())),
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  function toggleState(code: string) {
    if (!canEdit) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  async function save(territoryStates: string[]) {
    setBusy(true);
    setResult(null);
    const res = await fetch("/api/settings/commission", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ territoryStates }),
    });
    setBusy(false);
    const data = await res.json().catch(() => ({}));
    setResult(res.ok ? "✓ Territory saved" : `✕ ${data.error ?? "Failed"}`);
    if (res.ok) setSelected(new Set(territoryStates.map((code) => code.toUpperCase())));
    router.refresh();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await save(Array.from(selected));
  }

  async function setNational() {
    await save([]);
  }

  async function setMidwest() {
    await save([...MIDWEST_STATES]);
  }

  return (
    <div className="max-w-xl space-y-6">
      <form onSubmit={submit} className="rounded-xl border border-edge bg-surface p-5">
        <h2 className="mb-1 font-medium">Territory</h2>
        <p className="mb-4 text-xs text-muted">
          States this workspace is allowed to sell into. Leave every state
          unchecked for a national territory — every state (and any {accountNoun}
          with no state on file) counts as in-territory.
        </p>

        <div className="mb-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={setNational}
            disabled={!canEdit || busy}
            className="rounded-md border border-edge px-3 py-2 text-sm text-ink/85 hover:bg-raised disabled:opacity-50"
          >
            National (all)
          </button>
          <button
            type="button"
            onClick={setMidwest}
            disabled={!canEdit || busy}
            className="rounded-md border border-edge px-3 py-2 text-sm text-ink/85 hover:bg-raised disabled:opacity-50"
          >
            Midwest
          </button>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
          {US_STATES.map((state) => (
            <label
              key={state.code}
              className="flex min-h-11 items-center gap-2 rounded-md px-2 py-2 text-sm text-ink/85 hover:bg-raised"
            >
              <input
                type="checkbox"
                checked={selected.has(state.code)}
                disabled={!canEdit}
                onChange={() => toggleState(state.code)}
              />
              {state.name}
            </label>
          ))}
        </div>

        <button
          type="submit"
          disabled={!canEdit || busy}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hi disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save"}
        </button>

        {!canEdit && (
          <p className="mt-3 text-xs text-muted">Only the workspace owner can change this.</p>
        )}
        {result && (
          <p className={`mt-3 text-sm ${result.startsWith("✓") ? "text-teal" : "text-danger"}`}>
            {result}
          </p>
        )}
      </form>
    </div>
  );
}
