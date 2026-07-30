/** Open-tracking pixel. Unauthenticated by design; the token is the secret.
 * Open rates are approximate (Gmail proxying / Apple MPP inflate them). */
import { eq, isNull, and, gt, desc } from "drizzle-orm";
import { db } from "@/db/client";
import { emails, emailEvents } from "@/db/schema";
import { emitActivity } from "@/activity/emit";

/** Repeat hits inside this window are the same "open": Gmail's image proxy
 * re-fetches, and one human open can fire several times across devices.
 * Genuine come-back-later opens (window apart) still get their own row. */
export const OPEN_DEDUP_WINDOW_MS = 15 * 60 * 1000;

const PIXEL = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ token: string }> },
) {
  const { token } = await ctx.params;
  try {
    const [email] = await db
      .select()
      .from(emails)
      .where(eq(emails.trackingToken, token));
    if (email && email.status === "sent") {
      if (!email.openedAt) {
        await db
          .update(emails)
          .set({ openedAt: new Date() })
          .where(and(eq(emails.id, email.id), isNull(emails.openedAt)));
        await emitActivity(email.tenantId, "email_opened", `Email opened (approx): "${email.subject}"`, {
          leadId: email.leadId,
        });
      }
      const [recent] = await db
        .select({ id: emailEvents.id })
        .from(emailEvents)
        .where(
          and(
            eq(emailEvents.emailId, email.id),
            eq(emailEvents.type, "open"),
            gt(emailEvents.occurredAt, new Date(Date.now() - OPEN_DEDUP_WINDOW_MS)),
          ),
        )
        .orderBy(desc(emailEvents.occurredAt))
        .limit(1);
      if (!recent) {
        await db.insert(emailEvents).values({ emailId: email.id, type: "open" });
      }
    }
  } catch (err) {
    console.error("[track-open] failed:", err);
  }
  return new Response(PIXEL, {
    headers: {
      "Content-Type": "image/gif",
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
