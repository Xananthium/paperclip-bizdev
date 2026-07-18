/** Score the lead from detected signals (tenant weight overrides → pack
 * defaults) and store the explainable breakdown. */
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { leads } from "@/db/schema";
import { scoreSchool } from "@/scoring/engine";
import { enqueueJob, type Job } from "@/worker/queue";
import { emitActivity } from "@/activity/emit";
import { ensureLead, getSchool } from "./shared";

export async function scoreLeadStep(job: Job): Promise<void> {
  const schoolId = String(job.payload.schoolId ?? "");
  const school = await getSchool(schoolId);
  const lead = await ensureLead(job.tenantId, school.id);

  const { score, breakdown } = await scoreSchool(job.tenantId, school.id);
  await db
    .update(leads)
    .set({ score, scoreBreakdown: breakdown, updatedAt: new Date() })
    .where(eq(leads.id, lead.id));

  console.log(`[score_lead] ${school.name}: ${score}`);
  await emitActivity(job.tenantId, "lead_scored", `${school.name} scored ${score}/100`, {
    schoolId: school.id,
    leadId: lead.id,
    meta: { score, signals: breakdown.filter((b) => b.weight > 0).map((b) => b.label) },
  });

  await enqueueJob(job.tenantId, "build_summary", { schoolId: school.id }, {
    dedupeKey: `build_summary:${school.id}`,
  });
}
