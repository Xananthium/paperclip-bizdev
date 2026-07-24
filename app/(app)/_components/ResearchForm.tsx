"use client";

import { useState } from "react";

export function ResearchForm() {
  const [form, setForm] = useState({
    name: "",
    websiteUrl: "",
    type: "high_school" as "high_school" | "college",
    state: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kicked, setKicked] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/schools", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: form.name,
        websiteUrl: form.websiteUrl,
        type: form.type,
        state: form.state || undefined,
      }),
    });
    setBusy(false);
    if (res.ok) {
      setKicked(true);
      setForm({ name: "", websiteUrl: "", type: form.type, state: "" });
      setTimeout(() => setKicked(false), 3000);
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error === "invalid_url" ? "That website URL doesn't look right." : "Couldn't start research.");
    }
  }

  const input = "rounded-md border border-edge px-3 py-2 text-sm";

  return (
    <form
      onSubmit={submit}
      className="glow-primary mb-6 flex flex-col gap-3 rounded-xl border border-edge bg-surface p-4 md:flex-row md:flex-wrap md:items-end"
    >
      <label className="flex flex-col gap-1 text-xs text-muted">
        School name
        <input
          className={`${input} w-full md:w-56`}
          required
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          placeholder="Waynesburg University"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Website
        <input
          className={`${input} w-full md:w-56`}
          required
          value={form.websiteUrl}
          onChange={(e) => setForm({ ...form, websiteUrl: e.target.value })}
          placeholder="waynesburg.edu"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Type
        <select
          className={`${input} w-full md:w-auto`}
          value={form.type}
          onChange={(e) => setForm({ ...form, type: e.target.value as "high_school" | "college" })}
        >
          <option value="high_school">High school</option>
          <option value="college">College</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        State
        <input
          className={`${input} w-full md:w-16`}
          value={form.state}
          onChange={(e) => setForm({ ...form, state: e.target.value.toUpperCase() })}
          placeholder="PA"
          maxLength={2}
        />
      </label>
      <button
        type="submit"
        disabled={busy}
        className="w-full rounded-md bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary-hi disabled:opacity-50 md:w-auto"
      >
        {kicked ? "Research started 🏁" : busy ? "Starting…" : "Research"}
      </button>
      {error && <span className="text-sm text-danger">{error}</span>}
    </form>
  );
}
