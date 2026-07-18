"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function RunPipelineButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function run() {
    setBusy(true);
    const res = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "run_pipeline" }),
    });
    setBusy(false);
    if (res.ok) {
      setDone(true);
      setTimeout(() => {
        setDone(false);
        router.refresh();
      }, 2500);
    }
  }

  return (
    <button
      onClick={run}
      disabled={busy}
      className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
    >
      {done ? "Pipeline queued ✓" : busy ? "Queuing…" : "Run pipeline"}
    </button>
  );
}
