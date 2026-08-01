/** Deterministic signal extraction: run each pack signal's keyword/regex
 * patterns over the school's cached pages; store every match as an
 * evidence row (matched text + source URL). */
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { pages, signals } from "@/db/schema";
import { domainOf } from "@/crawler/fetch";
import { enqueueJob, type Job } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { ensureLead, getPack, getPackSignalDefs, getSchool, setLeadStage } from "./shared";

const EVIDENCE_CONTEXT_CHARS = 160;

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

  let detected = 0;
  for (const page of sitePages) {
    if (!page.textContent) continue;
    for (const def of defs) {
      const match = findMatch(page.textContent, def.patterns);
      if (match) {
        // Re-detection on a freshly crawled page means the evidence is
        // STILL there — refresh detectedAt (and the quote) so decay and the
        // REACH staleness flag reflect reality, instead of freezing at
        // first sighting forever. Only a genuinely new (school, def, url)
        // row counts as "detected" and emits activity.
        const [existing] = await db
          .select({ id: signals.id })
          .from(signals)
          .where(
            and(
              eq(signals.schoolId, school.id),
              eq(signals.signalDefId, def.id),
              eq(signals.sourceUrl, page.url),
            ),
          );
        if (existing) {
          await db
            .update(signals)
            .set({ matchedText: match.slice(0, 400), detectedAt: new Date() })
            .where(eq(signals.id, existing.id));
          continue;
        }
        const inserted = await db
          .insert(signals)
          .values({
            schoolId: school.id,
            signalDefId: def.id,
            matchedText: match.slice(0, 400),
            sourceUrl: page.url,
          })
          .onConflictDoNothing()
          .returning({ id: signals.id });
        detected += inserted.length;
        if (inserted.length > 0) {
          await emitActivity(
            job.tenantId,
            "signal_detected",
            `Signal: ${def.label} — “…${match.slice(0, 100)}…”`,
            { schoolId: school.id, meta: { sourceUrl: page.url, signal: def.key } },
          );
        }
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
