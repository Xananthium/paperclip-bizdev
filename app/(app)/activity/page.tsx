import { redirect } from "next/navigation";
import { getAuth } from "@/auth/session";
import { getAccountVocab } from "@/packs/vocab";
import { parseTerritoryCode, resolveTenantTerritory } from "@/territory";
import { ActivityFeed } from "../_components/ActivityFeed";
import { ResearchForm } from "../_components/ResearchForm";
import { DiscoverForm } from "../_components/DiscoverForm";

export const dynamic = "force-dynamic";

export default async function ActivityPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();

  // Constrain the manual hunt to the tenant's territory: US subdivisions
  // become dropdown entries; a whole-US ("US") entry or no territory at all
  // leaves the full state list.
  const territory = resolveTenantTerritory(auth.tenant.settings);
  const wholeUs = territory.length === 0 || territory.includes("US");
  const allowedStates = wholeUs
    ? undefined
    : territory
        .map((code) => parseTerritoryCode(code))
        .filter((p) => p?.kind === "subdivision" && p.country === "US")
        .map((p) => p!.subdivision!);

  return (
    <div className="max-w-4xl">
      <h1 className="mb-1 text-2xl font-semibold">Activity</h1>
      <p className="mb-6 text-sm text-muted">
        Watch the research engine work — every crawl, signal, contact and
        decision, as it happens.
      </p>
      {vocab.education && (
        <DiscoverForm vocab={vocab} allowedStates={allowedStates} />
      )}
      <ResearchForm vocab={vocab} />
      <ActivityFeed accountNoun={vocab.nounLower} />
    </div>
  );
}
