/** Dashboard layout validation shared by the dashboards routes. */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { reportDefinitions, type DashboardLayout } from "@/db/schema";

/** Every widget's report must belong to this tenant — a dashboard can never
 * smuggle in another tenant's report id. Returns a problem description or
 * null when clean. */
export async function verifyWidgetReports(
  tenantId: string,
  layout: DashboardLayout,
): Promise<string | null> {
  const ids = [...new Set(layout.widgets.map((w) => w.reportId))];
  if (!ids.length) return null;
  const rows = await db
    .select({ id: reportDefinitions.id })
    .from(reportDefinitions)
    .where(and(eq(reportDefinitions.tenantId, tenantId), inArray(reportDefinitions.id, ids)));
  const found = new Set(rows.map((r) => r.id));
  const missing = ids.filter((id) => !found.has(id));
  return missing.length ? `unknown report(s): ${missing.join(", ")}` : null;
}
