"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

/** ⌘K assistant. Needle (the 26M on-device router) picks the action; hard
 * validation server-side; anything unclear falls back to lead search. */
export function CommandBar({ researchExample }: { researchExample: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
        setStatus(null);
      }
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 30);
  }, [open]);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setBusy(true);
    setStatus("Routing…");
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
      });
      const data = (await res.json()) as {
        action: { tool: string; args: Record<string, unknown> };
        viaAI: boolean;
      };
      const { tool, args } = data.action;
      setStatus(null);

      if (tool === "show_pending_approvals") {
        router.push("/approvals");
      } else if (tool === "show_activity") {
        router.push("/activity");
      } else if (tool === "start_research" && typeof args.url === "string" && args.url) {
        await fetch("/api/schools", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            // No type: the server defaults it from the active pack.
            name: (args.name as string) || (args.url as string),
            websiteUrl: args.url,
          }),
        });
        router.push("/activity");
      } else if (tool === "filter_leads") {
        const params = new URLSearchParams();
        if (typeof args.state === "string" && args.state) params.set("state", args.state);
        if (typeof args.stage === "string" && args.stage) params.set("stage", args.stage);
        if (typeof args.min_score === "number") params.set("min_score", String(args.min_score));
        router.push(`/leads?${params}`);
      } else {
        const q = typeof args.query === "string" && args.query ? args.query : query;
        router.push(`/leads?q=${encodeURIComponent(q)}`);
      }
      setOpen(false);
      setQuery("");
    } catch {
      setStatus("Assistant unavailable — try the nav instead.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="fixed bottom-5 right-5 z-40 rounded-full border border-edge bg-surface px-4 py-2 text-sm text-muted shadow-lg hover:text-ink"
        title="Assistant (⌘K)"
      >
        ✦ Ask <span className="ml-1 rounded bg-raised px-1.5 py-0.5 font-mono text-[10px]">⌘K</span>
      </button>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-[18vh]" onClick={() => setOpen(false)}>
      <div
        className="glow-primary w-full max-w-xl rounded-2xl border border-edge bg-surface p-2 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <form onSubmit={run}>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Try: "leads in PA over 50" · "research ${researchExample}" · "show approvals"`}
            className="w-full rounded-xl border-0 bg-transparent px-4 py-3 text-base outline-none"
            disabled={busy}
          />
        </form>
        <div className={`px-4 pb-2 text-xs text-muted ${busy ? "speedline rounded-b-xl" : ""}`}>
          {status ?? "Your assistant routes this to the right screen or action. Enter to go."}
        </div>
      </div>
    </div>
  );
}
