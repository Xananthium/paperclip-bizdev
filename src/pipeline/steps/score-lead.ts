/** Score the lead via the explainable priority model (@/scoring/engine) and
 * persist the resulting score + breakdown. */
import { scoreSchool } from "@/scoring/engine";
import { persistScore } from "@/scoring/persist";
import { enqueueJob, type Job } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { ensureLead, getSchool } from "./shared";

export async function scoreLeadStep(job: Job): Promise<void> {
  const schoolId = String(job.payload.schoolId ?? "");
  const school = await getSchool(schoolId);
  const lead = await ensureLead(job.tenantId, school.id);

  const explanation = await scoreSchool(job.tenantId, school.id);
  await persistScore(job.tenantId, lead.id, explanation);

  console.log(`[score_lead] ${school.name}: ${explanation.score} (${explanation.tier})`);
  await emitActivity(
    job.tenantId,
    "lead_scored",
    `${school.name} scored ${explanation.score}/100 (${explanation.tier})`,
    {
      schoolId: school.id,
      leadId: lead.id,
      meta: { score: explanation.score, signals: explanation.top_positive_reasons },
    },
  );

  const runTag = typeof job.payload.runTag === "string" && job.payload.runTag ? job.payload.runTag : null;
  await enqueueJob(job.tenantId, "build_summary", { schoolId: school.id, ...(runTag ? { runTag } : {}) }, {
    dedupeKey: `build_summary:${school.id}${runTag ? `:${runTag}` : ""}`,
  });
}
