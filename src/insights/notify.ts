/** Link-only notification emails for schedules and alerts. Deliberately
 * NOT an attachment path: the CSV lives behind the authenticated download
 * route, the email only announces it. Respects the SENDING_ENABLED kill
 * switch and requires an active connection — when either is missing the
 * notification is the activity-feed event alone, which every recipient can
 * already see in-app. */
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { emailConnections } from "@/db/schema";
import { isSendingEnabled } from "@/env";
import { requireEmailProvider } from "@/adapters/email/registry";

export async function sendInsightsNotice(
  tenantId: string,
  recipients: string[],
  subject: string,
  text: string,
): Promise<"sent" | "sending_disabled" | "no_connection" | "failed"> {
  if (!isSendingEnabled()) return "sending_disabled";
  if (!recipients.length) return "no_connection";
  const [connection] = await db
    .select()
    .from(emailConnections)
    .where(and(eq(emailConnections.tenantId, tenantId), eq(emailConnections.status, "active")))
    .limit(1);
  if (!connection) return "no_connection";
  try {
    const provider = requireEmailProvider(connection.provider);
    for (const to of recipients) {
      await provider.send(connection, {
        to,
        subject,
        text,
        html: `<p>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`,
      });
    }
    return "sent";
  } catch (err) {
    console.error("[insights_notify] send failed:", err);
    return "failed";
  }
}
