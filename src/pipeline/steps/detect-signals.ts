/** Deterministic signal extraction: run each pack signal's keyword/regex
 * patterns over the school's cached pages; store every match as an
 * evidence row (matched text + source URL).
 *
 * Patterns historically ran against visible body text only. Signals may now
 * opt in (patterns.scope) to additional per-page corpora — link hrefs,
 * serialized JSON-LD, head/transport facts, the title — because the most
 * reliable evidence (builder fingerprints, marketplace links, http-only
 * serving) never appears in visible text. Scope absent = text only, so packs
 * that never opt in behave exactly as before. */
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { pages, signals, type SignalPatterns, type SignalMatchScope } from "@/db/schema";
import { domainOf } from "@/crawler/fetch";
import { enqueueJob, type Job } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { ensureLead, getPack, getPackSignalDefs, getSchool, setLeadStage } from "./shared";

const EVIDENCE_CONTEXT_CHARS = 160;
const MAX_JSONLD_CORPUS_CHARS = 400_000;
/** Below this many crawled pages, "we found no X" proves nothing. */
const ABSENCE_MIN_PAGES = 3;
const SLOW_FETCH_MS = 3000;

function findMatch(
  text: string,
  patterns: { keywords?: string[]; regexes?: string[] },
): string | null {
  const lower = text.toLowerCase();
  for (const keyword of patterns.keywords ?? []) {
    const idx = lower.indexOf(keyword.toLowerCase());
    if (idx >= 0) {
      const start = Math.max(0, idx - 40);
      return text.slice(start, idx + keyword.length + EVIDENCE_CONTEXT_CHARS).trim();
    }
  }
  for (const source of patterns.regexes ?? []) {
    try {
      const re = new RegExp(source, "i");
      const m = re.exec(text);
      if (m && m.index !== undefined) {
        const start = Math.max(0, m.index - 40);
        return text.slice(start, m.index + m[0].length + EVIDENCE_CONTEXT_CHARS).trim();
      }
    } catch {
      // bad regex in pack data — skip it
    }
  }
  return null;
}

/** Expand `{{PAST_YEARS:n}}` into an alternation of years 2010..(now − n),
 * so stale-content patterns age correctly instead of hardcoding a year list
 * that silently rots every January. Token absent = string returned as-is. */
export function expandYearTokens(source: string, now: Date = new Date()): string {
  return source.replace(/\{\{PAST_YEARS:(\d+)\}\}/g, (_all, nStr: string) => {
    const maxYear = now.getFullYear() - parseInt(nStr, 10);
    if (maxYear < 2010) return "(?!x)x"; // never matches
    const years: string[] = [];
    for (let y = 2010; y <= maxYear; y++) years.push(String(y));
    return `(?:${years.join("|")})`;
  });
}

type PageRow = typeof pages.$inferSelect;

/** One matchable string per scope. Pure — unit-tested without a DB. */
export function buildCorpora(page: PageRow): Record<SignalMatchScope, string> {
  const meta = page.meta ?? {};
  const factLines: string[] = [];
  if (meta.generator) factLines.push(`generator=${meta.generator}`);
  for (const h of meta.assetHosts ?? []) factLines.push(`assethost=${h}`);
  for (const h of meta.iframeHosts ?? []) factLines.push(`iframehost=${h}`);
  if (meta.server) factLines.push(`server=${meta.server}`);
  if (meta.poweredBy) factLines.push(`powered_by=${meta.poweredBy}`);
  if (meta.finalUrl) factLines.push(`final_url=${meta.finalUrl}`);
  if (typeof meta.fetchMs === "number") {
    factLines.push(`fetch_ms_bucket=${meta.fetchMs > SLOW_FETCH_MS ? "slow" : "ok"}`);
  }
  for (const t of meta.metaTags ?? []) factLines.push(`meta:${t.name}=${t.content}`);
  return {
    text: page.textContent ?? "",
    links: (page.links ?? []).map((l) => `${l.url} ${l.label}`).join("\n"),
    jsonld: page.jsonLd?.length
      ? JSON.stringify(page.jsonLd).slice(0, MAX_JSONLD_CORPUS_CHARS)
      : "",
    meta: factLines.join("\n"),
    title: page.title ?? "",
  };
}

/** Run a signal's patterns over its declared scopes (default: text only —
 * the historical behavior). First scope with a hit wins. Pure. */
export function matchSignal(
  patterns: SignalPatterns,
  corpora: Record<SignalMatchScope, string>,
  now: Date = new Date(),
): { match: string; scope: SignalMatchScope } | null {
  const scopes = patterns.scope?.length ? patterns.scope : (["text"] as SignalMatchScope[]);
  const prepared = {
    keywords: patterns.keywords,
    regexes: patterns.regexes?.map((r) => expandYearTokens(r, now)),
  };
  for (const scope of scopes) {
    const corpus = corpora[scope];
    if (!corpus) continue;
    const match = findMatch(corpus, prepared);
    if (match) return { match, scope };
  }
  return null;
}

export async function detectSignalsStep(job: Job): Promise<void> {
  const schoolId = String(job.payload.schoolId ?? "");
  const school = await getSchool(schoolId);
  if (!school.websiteUrl) return;
  const runTag = typeof job.payload.runTag === "string" && job.payload.runTag ? job.payload.runTag : null;

  const pack = await getPack();
  const defs = await getPackSignalDefs(pack.id);
  const sitePages = await db
    .select()
    .from(pages)
    .where(eq(pages.domain, domainOf(school.websiteUrl)));

  /** Upsert one evidence row; returns 1 when the row is genuinely new.
   * Re-detection on a freshly crawled page means the evidence is STILL
   * there — refresh detectedAt (and the quote) so decay and the REACH
   * staleness flag reflect reality, instead of freezing at first sighting
   * forever. Only a new (school, def, url) row counts and emits activity. */
  async function persistEvidence(
    def: (typeof defs)[number],
    match: string,
    sourceUrl: string,
  ): Promise<number> {
    const [existing] = await db
      .select({ id: signals.id })
      .from(signals)
      .where(
        and(
          eq(signals.schoolId, school.id),
          eq(signals.signalDefId, def.id),
          eq(signals.sourceUrl, sourceUrl),
        ),
      );
    if (existing) {
      await db
        .update(signals)
        .set({ matchedText: match.slice(0, 400), detectedAt: new Date() })
        .where(eq(signals.id, existing.id));
      return 0;
    }
    const inserted = await db
      .insert(signals)
      .values({
        schoolId: school.id,
        signalDefId: def.id,
        matchedText: match.slice(0, 400),
        sourceUrl,
      })
      .onConflictDoNothing()
      .returning({ id: signals.id });
    if (inserted.length > 0) {
      await emitActivity(
        job.tenantId,
        "signal_detected",
        `Signal: ${def.label} — “…${match.slice(0, 100)}…”`,
        { schoolId: school.id, meta: { sourceUrl, signal: def.key } },
      );
    }
    return inserted.length;
  }

  let detected = 0;
  const crawledCorpora: Record<SignalMatchScope, string>[] = [];
  for (const page of sitePages) {
    const corpora = buildCorpora(page);
    if (page.textContent) crawledCorpora.push(corpora);
    if (!page.textContent && !page.links?.length && !page.meta && !page.title) continue;
    for (const def of defs) {
      const hit = matchSignal(def.patterns, corpora);
      if (hit) detected += await persistEvidence(def, hit.match, page.url);
    }
  }

  // Absence pass: a signal may declare that NOT finding something across the
  // whole crawled site is itself evidence (no cart, no known CRM). Only
  // meaningful when enough pages were actually crawled.
  if (crawledCorpora.length >= ABSENCE_MIN_PAGES) {
    for (const def of defs) {
      const absence = def.patterns.absence;
      if (!absence) continue;
      const probe: SignalPatterns = {
        keywords: absence.keywords,
        regexes: absence.regexes,
        scope: absence.scope,
      };
      const found = crawledCorpora.some((corpora) => matchSignal(probe, corpora) !== null);
      if (!found) {
        detected += await persistEvidence(
          def,
          `no match for ${def.label} across ${crawledCorpora.length} crawled pages`,
          school.websiteUrl,
        );
      }
    }
  }

  const lead = await ensureLead(job.tenantId, school.id);
  if (detected > 0) await setLeadStage(lead.id, "qualified");

  console.log(`[detect_signals] ${school.name}: ${detected} new signal rows`);

  await enqueueJob(job.tenantId, "discover_contacts", { schoolId: school.id, ...(runTag ? { runTag } : {}) }, {
    dedupeKey: `discover_contacts:${school.id}${runTag ? `:${runTag}` : ""}`,
  });
}
