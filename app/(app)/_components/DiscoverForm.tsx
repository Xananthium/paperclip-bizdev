"use client";

import { useState } from "react";

const STATES = ["AL","AK","AZ","AR","CA","CO","CT","DE","FL","GA","HI","ID","IL","IN","IA","KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM","NY","NC","ND","OH","OK","OR","PA","RI","SC","SD","TN","TX","UT","VT","VA","WA","WV","WI","WY","DC"];

/** The autonomous mode: pick a state, the platform finds the colleges and
 * researches them itself. */
export function DiscoverForm() {
  const [state, setState] = useState("PA");
  const [limit, setLimit] = useState(25);
  const [busy, setBusy] = useState(false);
  const [kicked, setKicked] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await fetch("/api/discover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state, limit }),
    });
    setBusy(false);
    if (res.ok) {
      setKicked(true);
      setTimeout(() => setKicked(false), 4000);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="glow-teal mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-edge bg-surface p-4"
    >
      <div className="mr-2">
        <div className="text-sm font-semibold">Discover schools</div>
        <div className="text-xs text-muted">
          Finds colleges from the federal directory and researches them for you
        </div>
      </div>
      <label className="flex flex-col gap-1 text-xs text-muted">
        State
        <select
          value={state}
          onChange={(e) => setState(e.target.value)}
          className="rounded-md border border-edge px-3 py-2 text-sm"
        >
          {STATES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Max this run
        <input
          type="number"
          min={1}
          max={100}
          value={limit}
          onChange={(e) => setLimit(Number(e.target.value))}
          className="w-20 rounded-md border border-edge px-3 py-2 text-sm"
        />
      </label>
      <button
        type="submit"
        disabled={busy}
        className="rounded-md bg-teal px-5 py-2 text-sm font-semibold text-black hover:bg-teal/80 disabled:opacity-50"
      >
        {kicked ? "Discovering 🛰" : busy ? "Starting…" : "Discover & research"}
      </button>
    </form>
  );
}
