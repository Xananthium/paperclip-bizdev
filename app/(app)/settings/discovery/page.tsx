import { redirect } from "next/navigation";
import { getAuth } from "@/auth/session";
import { getAccountVocab } from "@/packs/vocab";
import {
  pendingDiscoveryRun,
  readDiscoverySnapshot,
  type FeedSourceSnapshot,
  type SourceHealth,
} from "@/discovery/feed-health";
import { resolveTimeZone } from "@/pipeline/steps/daily-discovery";
import { getPack } from "@/pipeline/steps/shared";
import { normalizeDefaultState, resolveTenantTerritory } from "@/territory";
import { SettingsNav } from "../_components/SettingsNav";
import { DiscoveryScheduleForm } from "../../_components/DiscoveryScheduleForm";

export const dynamic = "force-dynamic";

/* ------------------------------------------------------------------ *
 * Health presentation
 *
 * The single most important thing on this page is that a BROKEN source is
 * impossible to mistake for a working one, and that a DEGRADED source is
 * impossible to mistake for either a broken one or a healthy one.
 *
 * The failure being designed against is a customer whose discovery quietly
 * returns zero while the page looks fine. So `broken` gets the loudest
 * treatment the design system has — red border, red fill, red text, a
 * "BROKEN" pill and a page-level banner — while `degraded` gets amber and
 * the words "known-incomplete", because NACE is permanently capped at 100
 * of 183 records by design and screaming about it every day would train
 * people to ignore the colour that matters.
 * ------------------------------------------------------------------ */

const HEALTH_STYLE: Record<
  SourceHealth,
  { label: string; icon: string; card: string; pill: string; text: string }
> = {
  broken: {
    label: "BROKEN",
    icon: "✕",
    card: "border-danger bg-danger/10",
    pill: "bg-danger text-white",
    text: "text-danger",
  },
  degraded: {
    label: "KNOWN-INCOMPLETE",
    icon: "▲",
    card: "border-amber/60 bg-amber/10",
    pill: "bg-amber text-black",
    text: "text-amber",
  },
  ok: {
    label: "OK",
    icon: "✓",
    card: "border-edge bg-surface",
    pill: "bg-teal text-black",
    text: "text-teal",
  },
  "empty-expected": {
    label: "EMPTY (EXPECTED)",
    icon: "○",
    card: "border-edge bg-surface",
    pill: "bg-edge text-muted",
    text: "text-muted",
  },
  "never-run": {
    label: "NEVER RUN",
    icon: "–",
    card: "border-edge border-dashed bg-transparent",
    pill: "bg-edge text-muted",
    text: "text-muted",
  },
};

/** Render in the TENANT's timezone, not the server process's — a UTC
 * container otherwise reports a 6:04 AM ET run as "10:04 AM". */
function when(iso: string | null, timeZone: string): string {
  if (!iso) return "never";
  return new Date(iso).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
}

function SourceCard({ source, timeZone }: { source: FeedSourceSnapshot; timeZone: string }) {
  const style = HEALTH_STYLE[source.health];
  const incomplete =
    source.reportedTotal !== null &&
    source.schools !== null &&
    source.reportedTotal > source.schools;
  // `map:US-PA` sources are the OSM hunt — they find businesses, and each is
  // visited on its own day of the territory rotation, so "never run" means
  // "not reached yet", not "catalog entry produced nothing".
  const isMapHunt = source.source.startsWith("map:");

  return (
    <div className={`rounded-xl border p-4 ${style.card}`}>
      <div className="flex items-center justify-between gap-3">
        <span className="font-mono text-sm font-medium">{source.source}</span>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide ${style.pill}`}
        >
          {style.icon} {style.label}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted">
        <span>
          <span className={`font-semibold ${style.text}`}>
            {source.schools ?? "—"}
          </span>{" "}
          {isMapHunt ? "businesses" : "institutions"}
          {incomplete && (
            <span className="text-amber"> of {source.reportedTotal} reported</span>
          )}
        </span>
        <span>{source.rowsSeen ?? "—"} rows seen</span>
        <span>last run {when(source.fetchedAt, timeZone)}</span>
        {source.fromCache && (
          <span className="text-amber">served from cache — live fetch failed</span>
        )}
      </div>

      {source.message && (
        <p className={`mt-3 text-xs leading-relaxed ${style.text}`}>{source.message}</p>
      )}
      {source.health === "never-run" && (
        <p className="mt-3 text-xs text-muted">
          {isMapHunt
            ? "This territory hasn't had its turn yet — the daily sweep hunts one territory entry per day."
            : "This source is in the engine's catalog but produced nothing in the last recorded sweep. Run discovery to populate it."}
        </p>
      )}
    </div>
  );
}

export default async function DiscoverySettingsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();

  // Pack-aware catalog: an OSM-hunting pack's sources are its territory
  // codes (`map:US-PA`, …) hunted a few per day — NOT the collegiate league
  // feeds. Rendering the feed catalog for a business tenant would show
  // sources it will never read and hide the hunt it actually runs.
  const pack = await getPack();
  const hints = (pack.config ?? {}) as {
    discoveryHints?: { osmCategories?: string[]; defaultStates?: string[] };
  };
  const osmCategories = hints.discoveryHints?.osmCategories ?? [];
  const isMapHunt = osmCategories.length > 0;
  const resolvedTerritory = resolveTenantTerritory(auth.tenant.settings);
  const territory = resolvedTerritory.length
    ? resolvedTerritory
    : (hints.discoveryHints?.defaultStates ?? []).map(normalizeDefaultState);

  const [snapshot, pending] = await Promise.all([
    readDiscoverySnapshot(
      auth.tenant.id,
      isMapHunt
        ? { expected: territory.map((code: string) => `map:${code}`), mergePerSource: true }
        : {},
    ),
    pendingDiscoveryRun(auth.tenant.id),
  ]);

  const timeZone = resolveTimeZone(auth.tenant.settings.timezone);
  const enabled = auth.tenant.settings.dailyDiscoveryEnabled !== false;
  const broken = snapshot.sources.filter((s) => s.health === "broken");
  const degraded = snapshot.sources.filter((s) => s.health === "degraded");

  return (
    <div>
      <SettingsNav active="/settings/discovery" />
      <h1 className="mb-1 text-2xl font-semibold">Discovery</h1>
      {isMapHunt ? (
        <>
          <p className="mb-2 max-w-2xl text-sm text-muted">
            Prospects are found by hunting public map data for independent
            businesses and offices across your territory, a few areas per
            day. Every hunt reports its own health — a hunt that fails is
            never allowed to look like a quiet day.
          </p>
          <p className="mb-6 max-w-2xl text-xs text-muted">
            Hunting for:{" "}
            <span className="font-mono">{osmCategories.join(", ")}</span>
          </p>
        </>
      ) : (
      <p className="mb-6 max-w-2xl text-sm text-muted">
        Prospects are found by reading your target sources&apos; own listings on
        a schedule. These are third-party endpoints with no guarantees, so
        every source reports its own health — and a source that breaks is
        never allowed to look like a quiet day.
      </p>
      )}

      {/* The loud one. A broken reader returning zero is indistinguishable
          from a genuinely quiet sweep in the totals, so it gets its own
          banner above everything else on the page. */}
      {broken.length > 0 && (
        <div className="mb-6 rounded-xl border-2 border-danger bg-danger/10 p-4">
          <p className="text-sm font-bold text-danger">
            ✕ {broken.length} discovery source
            {broken.length === 1 ? " is" : "s are"} BROKEN
          </p>
          <p className="mt-1 text-xs text-danger">
            {broken.map((s) => s.source).join(", ")} returned nothing usable on the
            last run. Zero results from these sources means{" "}
            <strong>we do not know</strong>, not &ldquo;nothing new&rdquo; — new
            {vocab.education ? " schools" : ` ${vocab.nounLower}s`} are being missed until this is fixed.
          </p>
        </div>
      )}

      {snapshot.lastFailure && (
        <div className="mb-6 rounded-xl border-2 border-danger bg-danger/10 p-4">
          <p className="text-sm font-bold text-danger">✕ The last sweep failed outright</p>
          <p className="mt-1 text-xs text-danger">
            {when(snapshot.lastFailure.at, timeZone)} — {snapshot.lastFailure.error}. The
            per-source results below are from the last run that completed
            ({when(snapshot.ranAt, timeZone)}) and may be stale.
          </p>
        </div>
      )}

      {degraded.length > 0 && broken.length === 0 && (
        <div className="mb-6 rounded-xl border border-amber/60 bg-amber/10 p-4">
          <p className="text-sm font-semibold text-amber">
            ▲ {degraded.length} source
            {degraded.length === 1 ? " is" : "s are"} known-incomplete
          </p>
          <p className="mt-1 text-xs text-amber">
            Working, but knowingly not returning everything. Counts from these
            sources are a floor, not a total. This is not an error.
          </p>
        </div>
      )}

      <section className="mb-8">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-lg font-medium">Source health</h2>
          <span className="text-xs text-muted">
            {snapshot.ranAt
              ? `from the run at ${when(snapshot.ranAt, timeZone)} — not re-fetched on load`
              : "no run recorded yet"}
          </span>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {snapshot.sources.map((s) => (
            <SourceCard key={s.source} source={s} timeZone={timeZone} />
          ))}
        </div>
      </section>

      {snapshot.ranAt && (
        <section className="mb-8 rounded-xl border border-edge bg-surface p-4">
          <h2 className="mb-2 text-sm font-medium">What the last run did</h2>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted">
            <span>
              <span className="font-semibold text-teal">{snapshot.counts.inserted ?? "—"}</span> new
              {vocab.education ? " schools" : ` ${vocab.nounLower}s`}
            </span>
            <span>{snapshot.counts.alreadyKnown ?? "—"} already known</span>
            <span>{snapshot.counts.evaluated ?? "—"} newly judged</span>
            <span>{snapshot.counts.rejected ?? "—"} rejected</span>
            <span>{snapshot.counts.skipped ?? "—"} previously judged</span>
          </div>
        </section>
      )}

      <DiscoveryScheduleForm
        initial={{
          enabled,
          limit: auth.tenant.settings.dailyDiscoveryLimit ?? 100,
          timezone: timeZone,
          timezoneIsDefault: !auth.tenant.settings.timezone,
        }}
        nextRun={pending?.toISOString() ?? null}
        canEdit={auth.role === "owner"}
        accountNounPlural={vocab.education ? "schools" : `${vocab.nounLower}s`}
      />
    </div>
  );
}
