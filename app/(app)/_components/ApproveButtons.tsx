"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function ApproveButtons({ emailId }: { emailId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function act(action: "approve" | "cancel") {
    setBusy(true);
    await fetch(`/api/emails/${emailId}/${action}`, { method: "POST" });
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="flex gap-2">
      <button
        onClick={() => act("approve")}
        disabled={busy}
        className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-500 disabled:opacity-50"
      >
        Approve &amp; send
      </button>
      <button
        onClick={() => act("cancel")}
        disabled={busy}
        className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm text-zinc-600 hover:bg-zinc-50 disabled:opacity-50"
      >
        Cancel
      </button>
    </div>
  );
}
