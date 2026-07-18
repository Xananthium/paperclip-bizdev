/** After a send: set the lead's next-action date so the CRM surfaces it for
 * follow-up. (Automated multi-step sequences are Phase 2.) */
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { leads } from "@/db/schema";
import type { Job } from "@/worker/queue";

const FOLLOW_UP_DAYS = 4;

export async function trackFollowupStep(job: Job): Promise<void> {
  const leadId = String(job.payload.leadId ?? "");
  if (!leadId) return;
  await db
    .update(leads)
    .set({
      nextActionAt: new Date(Date.now() + FOLLOW_UP_DAYS * 24 * 60 * 60 * 1000),
      updatedAt: new Date(),
    })
    .where(eq(leads.id, leadId));
}
