"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface ExistingRegistration {
  protectedByUserId: string;
  protectedByName: string | null;
  protectedByEmail: string;
  status: string;
  registeredAt: string;
  protectionExpiresAt: string;
}

/** Registers a school for protection review. Mirrors CreateDealButton.tsx's
 * busy/error/useState pattern. The optional `currentStatus` prop lets a
 * caller that already knows the school has an active registration render
 * that fact directly, without a round trip that would just come back 409. */
export function RegisterAccountButton({
  schoolId,
  schoolName,
  currentStatus,
}: {
  schoolId: string;
  schoolName: string;
  currentStatus?: "pending_review" | "accepted" | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ExistingRegistration | null>(null);

  async function register() {
    setBusy(true);
    setError(null);
    setConflict(null);
    const res = await fetch("/api/crm/registrations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ schoolId }),
    });
    if (res.ok) {
      router.refresh();
      return;
    }
    setBusy(false);
    if (res.status === 409) {
      const data = (await res.json().catch(() => null)) as
        | { error?: string; existing?: ExistingRegistration }
        | null;
      if (data?.existing) {
        setConflict(data.existing);
        return;
      }
    }
    setError(`Couldn't register ${schoolName}.`);
  }

  if (currentStatus === "pending_review" || currentStatus === "accepted") {
    return (
      <span className="text-xs text-muted">
        {schoolName} is already {currentStatus === "pending_review" ? "pending review" : "protected"}.
      </span>
    );
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={register}
        disabled={busy}
        className="rounded-md border border-edge px-3 py-1.5 text-sm text-ink/85 hover:bg-raised disabled:opacity-50"
      >
        {busy ? "Registering…" : "Register account"}
      </button>
      {conflict && (
        <span className="text-xs text-danger">
          Already protected by {conflict.protectedByName ?? conflict.protectedByEmail} until{" "}
          {conflict.status === "accepted"
            ? new Date(conflict.protectionExpiresAt).toLocaleDateString()
            : "decision pending"}
          .
        </span>
      )}
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}
