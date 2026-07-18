"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function ApproveButtons({ emailId }: { emailId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [agentNote, setAgentNote] = useState<string | null>(null);

  async function act(action: "approve" | "cancel") {
    setBusy(true);
    await fetch(`/api/emails/${emailId}/${action}`, { method: "POST" });
    setBusy(false);
    router.refresh();
  }

  async function askAgents() {
    setBusy(true);
    setAgentNote(null);
    const res = await fetch(`/api/emails/${emailId}/agent-review`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    setAgentNote(
      res.ok
        ? `Sent to your agents (ticket ${data.ticket ?? "filed"}) — they'll suggest improvements.`
        : "Agents not connected — see Settings → Integrations.",
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        onClick={() => act("approve")}
        disabled={busy}
        className="rounded-md bg-teal px-3 py-1.5 text-sm font-medium text-white hover:bg-teal/80 disabled:opacity-50"
      >
        Approve &amp; send
      </button>
      <button
        onClick={askAgents}
        disabled={busy}
        className="rounded-md border border-magenta/40 px-3 py-1.5 text-sm text-magenta hover:bg-magenta/10 disabled:opacity-50"
      >
        ✦ Ask agents to review
      </button>
      <button
        onClick={() => act("cancel")}
        disabled={busy}
        className="rounded-md border border-edge px-3 py-1.5 text-sm text-ink/70 hover:bg-raised disabled:opacity-50"
      >
        Cancel
      </button>
      {agentNote && <span className="text-xs text-muted">{agentNote}</span>}
    </div>
  );
}
