import { redirect } from "next/navigation";
import { getAuth } from "@/auth/session";
import { getAccountVocab } from "@/packs/vocab";
import { ActivityFeed } from "../_components/ActivityFeed";
import { ResearchForm } from "../_components/ResearchForm";
import { DiscoverForm } from "../_components/DiscoverForm";

export const dynamic = "force-dynamic";

export default async function ActivityPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();

  return (
    <div className="max-w-4xl">
      <h1 className="mb-1 text-2xl font-semibold">Activity</h1>
      <p className="mb-6 text-sm text-muted">
        Watch the research engine work — every crawl, signal, contact and
        decision, as it happens.
      </p>
      <DiscoverForm />
      <ResearchForm vocab={vocab} />
      <ActivityFeed accountNoun={vocab.nounLower} />
    </div>
  );
}
