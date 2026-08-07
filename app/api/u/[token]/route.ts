/** One-click unsubscribe. GET shows a tiny confirmation page and records
 * the suppression; POST (RFC 8058 List-Unsubscribe-Post) records silently. */
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { emails, contacts } from "@/db/schema";
import { emitActivity } from "@/activity/emit";
import { suppressAndCancel } from "@/email/suppress";

async function suppress(token: string): Promise<boolean> {
  const [email] = await db
    .select()
    .from(emails)
    .where(eq(emails.trackingToken, token));
  if (!email) return false;
  const [contact] = await db
    .select()
    .from(contacts)
    .where(eq(contacts.id, email.contactId));
  if (!contact?.email) return false;
  // Immediate semantics: records the suppression AND cancels every
  // not-yet-sent email to this address, audited.
  const cancelled = await suppressAndCancel({
    tenantId: email.tenantId,
    email: contact.email,
    reason: "unsubscribe",
    source: "unsubscribe_link",
  });
  await emitActivity(email.tenantId, "unsubscribed", `Unsubscribed: ${contact.email}`, {
    leadId: email.leadId,
    meta: cancelled > 0 ? { cancelledPending: cancelled } : {},
  });
  return true;
}

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ token: string }> },
) {
  const { token } = await ctx.params;
  const ok = await suppress(token).catch(() => false);
  const message = ok
    ? "You've been unsubscribed. You won't hear from us again."
    : "This unsubscribe link is invalid or already used.";
  return new Response(
    `<!doctype html><html><body style="font-family:sans-serif;max-width:32rem;margin:4rem auto"><h2>${message}</h2></body></html>`,
    { headers: { "Content-Type": "text/html" } },
  );
}

export async function POST(
  _req: Request,
  ctx: { params: Promise<{ token: string }> },
) {
  const { token } = await ctx.params;
  await suppress(token).catch(() => {});
  return new Response(null, { status: 204 });
}
