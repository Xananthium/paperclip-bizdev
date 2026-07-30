import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { emailConnections } from "@/db/schema";
import { SmtpForm } from "../../_components/SmtpForm";
import { SettingsNav } from "../_components/SettingsNav";

export const dynamic = "force-dynamic";

export default async function EmailSettingsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");

  const connections = await db
    .select()
    .from(emailConnections)
    .where(eq(emailConnections.tenantId, auth.tenant.id));

  return (
    <div>
      <SettingsNav active="/settings/email" />
      <h1 className="mb-2 text-2xl font-semibold">Email connections</h1>
      <p className="mb-6 max-w-xl text-sm text-muted">
        Outreach sends from YOUR account and domain — Gmail/Workspace or
        Microsoft 365/Outlook via OAuth, or any provider (Yahoo, custom
        domain…) via SMTP. Deliverability rides on your domain&apos;s
        reputation.
      </p>

      <div className="mb-8 overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-4 py-2">From</th>
                <th className="px-4 py-2">Provider</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Last poll</th>
              </tr>
            </thead>
            <tbody>
              {connections.map((c) => (
                <tr key={c.id} className="border-t border-edge/60">
                  <td className="px-4 py-2">{c.fromName ? `${c.fromName} <${c.fromEmail}>` : c.fromEmail}</td>
                  <td className="px-4 py-2">{c.provider}</td>
                  <td className="px-4 py-2">
                    <span className={c.status === "active" ? "text-teal" : "text-danger"}>
                      {c.status}
                    </span>
                    {c.lastError && <span className="ml-2 text-xs text-muted/70">{c.lastError.slice(0, 60)}</span>}
                  </td>
                  <td className="px-4 py-2 text-muted">
                    {c.lastPolledAt ? c.lastPolledAt.toLocaleString() : "—"}
                  </td>
                </tr>
              ))}
              {connections.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-muted/70">
                    No connections yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="mb-6 flex flex-wrap gap-2">
        <a
          href="/api/oauth/google/start"
          className="inline-block rounded-md border border-edge bg-surface px-4 py-2 text-sm font-medium hover:bg-raised"
        >
          Connect Gmail / Google Workspace
        </a>
        <a
          href="/api/oauth/microsoft/start"
          className="inline-block rounded-md border border-edge bg-surface px-4 py-2 text-sm font-medium hover:bg-raised"
        >
          Connect Microsoft 365 / Outlook
        </a>
      </div>

      <SmtpForm />
    </div>
  );
}
