/** Activity emitter: one insert per event, never throws — telemetry must
 * never kill the pipeline. */
import { db } from "@/db/client";
import { activityEvents, type ActivityType } from "@/db/schema";

export async function emitActivity(
  tenantId: string,
  type: ActivityType,
  message: string,
  opts: {
    schoolId?: string;
    leadId?: string;
    meta?: Record<string, unknown>;
  } = {},
): Promise<void> {
  try {
    await db.insert(activityEvents).values({
      tenantId,
      type,
      message,
      schoolId: opts.schoolId,
      leadId: opts.leadId,
      meta: opts.meta ?? {},
    });
  } catch (err) {
    console.error("[activity] emit failed:", err);
  }
}
