import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { emailConnections } from "@/db/schema";
import { OutreachNav } from "../_components/OutreachNav";
import { ComposeForm } from "../_components/ComposeForm";

export const dynamic = "force-dynamic";

export default async function ComposePage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");

  const [connection] = await db
    .select({ fromEmail: emailConnections.fromEmail })
    .from(emailConnections)
    .where(
      and(eq(emailConnections.tenantId, auth.tenant.id), eq(emailConnections.status, "active")),
    );

  const postal = (auth.tenant.branding as { postalAddress?: string }).postalAddress ?? "";

  return (
    <div>
      <OutreachNav active="/outreach/compose" />
      <h1 className="mb-1 text-2xl font-semibold">New email</h1>
      <p className="mb-6 max-w-3xl text-sm text-muted">
        A one-off email to someone already in the system. Unlike a pipeline draft this is written
        by you, so sending it does not need a second approval — but it still passes every safety
        check: suppression list, verbatim-found address, and the daily cap.
      </p>

      {connection ? (
        <p className="mb-6 text-sm text-muted">
          Sending as <span className="text-ink/85">{connection.fromEmail}</span>.
        </p>
      ) : (
        <div className="mb-6 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm">
          <span className="font-medium text-amber">No mailbox connected yet.</span>{" "}
          <span className="text-ink/85">
            You can write and save to Approvals, but nothing can be delivered until a mailbox is
            added in Settings → Email connections.
          </span>
        </div>
      )}

      <ComposeForm postalAddress={postal} />
    </div>
  );
}
