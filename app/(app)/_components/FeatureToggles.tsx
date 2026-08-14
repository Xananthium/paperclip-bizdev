"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function FeatureToggles({
  buyerIntent,
  insights = false,
  canEdit,
  isBeta,
}: {
  buyerIntent: boolean;
  insights?: boolean;
  canEdit: boolean;
  isBeta: boolean;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(buyerIntent);
  const [insightsOn, setInsightsOn] = useState(insights);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(body: Record<string, boolean>, apply: () => void) {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/settings/features", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (res.ok) {
      apply();
      router.refresh();
    } else {
      setError(res.status === 403 ? "Only an owner can change this." : "Couldn't save.");
    }
  }

  const toggle = (next: boolean) => save({ buyerIntent: next }, () => setEnabled(next));
  const toggleInsights = (next: boolean) => save({ insights: next }, () => setInsightsOn(next));

  return (
    <div className="mb-6 max-w-2xl rounded-xl border border-edge bg-surface p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="mb-1 font-medium">
            Buyer intent{" "}
            <span className="ml-1 rounded-full bg-magenta/15 px-2 py-0.5 text-[11px] text-magenta">
              add-on
            </span>
          </h2>
          <p className="text-sm text-muted">
            Demand evidence — who looks like they are entering a buying window, how fresh that
            evidence is, and how much to trust it. Adds intent scoring to the priority model, the
            evidence panel on a lead, and the with/without intent filters on the lead list.
          </p>
        </div>
        <button
          role="switch"
          aria-checked={isBeta ? true : enabled}
          aria-label="Buyer intent"
          // A beta tenant can't switch this off — the entitlement layer would
          // ignore it anyway, so the control must not pretend otherwise.
          disabled={!canEdit || busy || isBeta}
          onClick={() => toggle(!enabled)}
          className={`mt-1 h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
            isBeta || enabled ? "bg-primary" : "bg-raised"
          }`}
        >
          <span
            className={`block h-5 w-5 rounded-full bg-white transition-transform ${
              isBeta || enabled ? "translate-x-[22px]" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      {isBeta && (
        <p className="mt-4 rounded-lg border border-teal/40 bg-teal/10 px-4 py-3 text-sm text-teal">
          Beta program — every capability is included, permanently, and no paywall added later can
          take one away. Metering applies to workspaces onboarded after the beta.
        </p>
      )}

      <p className="mt-4 rounded-lg border border-edge/60 bg-raised/40 px-4 py-3 text-sm text-muted">
        {isBeta || enabled ? (
          <>
            <span className="text-teal">Enabled.</span> Leads rank on fit and demand evidence
            together, and you can filter for leads with or without intent.
          </>
        ) : (
          <>
            <span className="text-ink/85">Off — prospecting ranks on fit only.</span> That is a
            complete product: who matches the offer, with full research, contacts, drafting,
            approvals, deals and commission. What it does not do is claim timing.
          </>
        )}
      </p>

      <div className="mt-6 flex items-start justify-between gap-4 border-t border-edge pt-5">
        <div>
          <h2 className="mb-1 font-medium">
            Insights{" "}
            <span className="ml-1 rounded-full bg-magenta/15 px-2 py-0.5 text-[11px] text-magenta">
              add-on
            </span>
          </h2>
          <p className="text-sm text-muted">
            The reporting area: opinionated dashboards (outreach, research, funnel, deliverability),
            a governed report builder with CSV export, scheduled deliveries, threshold alerts, and
            the metric catalog. Nightly rollups start automatically when enabled.
          </p>
        </div>
        <button
          role="switch"
          aria-checked={isBeta ? true : insightsOn}
          aria-label="Insights"
          disabled={!canEdit || busy || isBeta}
          onClick={() => toggleInsights(!insightsOn)}
          className={`mt-1 h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
            isBeta || insightsOn ? "bg-primary" : "bg-raised"
          }`}
        >
          <span
            className={`block h-5 w-5 rounded-full bg-white transition-transform ${
              isBeta || insightsOn ? "translate-x-[22px]" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      {!canEdit && <p className="mt-3 text-sm text-muted">Only an owner can change this.</p>}
    </div>
  );
}
