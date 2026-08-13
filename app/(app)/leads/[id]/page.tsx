import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { getAccountVocab } from "@/packs/vocab";
import { db } from "@/db/client";
import {   signalVisible, leads, schools, contacts, signals, signalDefs, emails, notes, personas, protectedAccounts, users, eventSponsors, raceEvents } from "@/db/schema";
import { isExplanation } from "@/scoring/breakdown-compat";
import { NoteForm } from "../../_components/NoteForm";
import { StageSelect } from "../../_components/StageSelect";
import { PersonaSelect } from "../../_components/PersonaSelect";
import { ApproveButtons } from "../../_components/ApproveButtons";
import { ActivityFeed } from "../../_components/ActivityFeed";
import { ScoreFeedbackButtons } from "../../_components/ScoreFeedbackButtons";
import { CreateDealButton } from "../../_components/CreateDealButton";
import { RegisterAccountButton } from "../../_components/RegisterAccountButton";
import { InvalidateSignalButton } from "../../_components/InvalidateSignalButton";

export const dynamic = "force-dynamic";

export default async function LeadDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();
  const { id } = await params;

  const [lead] = await db
    .select()
    .from(leads)
    .where(and(eq(leads.id, id), eq(leads.tenantId, auth.tenant.id)));
  if (!lead) notFound();

  const [school] = await db.select().from(schools).where(eq(schools.id, lead.schoolId));
  const [contactRows, signalRows, emailRows, noteRows, activeRegistrationRows, personaRows] = await Promise.all([
    db
      .select()
      .from(contacts)
      .where(and(eq(contacts.schoolId, lead.schoolId), eq(contacts.tenantId, auth.tenant.id))),
    db
      .select({
        id: signals.id,
        label: signalDefs.label,
        matchedText: signals.matchedText,
        sourceUrl: signals.sourceUrl,
        detectedAt: signals.detectedAt,
      })
      .from(signals)
      .innerJoin(signalDefs, eq(signals.signalDefId, signalDefs.id))
      .where(and(eq(signals.schoolId, lead.schoolId), signalVisible())),
    db.select().from(emails).where(eq(emails.leadId, lead.id)).orderBy(desc(emails.createdAt)),
    db.select().from(notes).where(eq(notes.leadId, lead.id)).orderBy(desc(notes.createdAt)),
    db
      .select({
        id: protectedAccounts.id,
        status: protectedAccounts.status,
        reviewDueAt: protectedAccounts.reviewDueAt,
        protectionExpiresAt: protectedAccounts.protectionExpiresAt,
        protectedByName: users.name,
        protectedByEmail: users.email,
      })
      .from(protectedAccounts)
      .innerJoin(users, eq(protectedAccounts.protectedByUserId, users.id))
      .where(
        and(
          eq(protectedAccounts.tenantId, auth.tenant.id),
          eq(protectedAccounts.schoolId, school.id),
          inArray(protectedAccounts.status, ["pending_review", "accepted"]),
        ),
      ),
    db
      .select({ id: personas.id, name: personas.name })
      .from(personas)
      .where(eq(personas.tenantId, auth.tenant.id))
      .orderBy(asc(personas.name)),
  ]);
  const activeRegistration = activeRegistrationRows[0] ?? null;

  // The proof behind the score: one row per signal type, freshest sighting
  // wins (same dedupe rule the engine applies), quote + source + age. Also
  // event sponsorships — they move the demand score invisibly (derived at
  // score time, never a signals row), so they must be shown here explicitly
  // or the breakdown cites evidence the page doesn't display.
  const freshestEvidence = new Map<string, (typeof signalRows)[number]>();
  for (const row of signalRows) {
    const existing = freshestEvidence.get(row.label);
    if (!existing || row.detectedAt > existing.detectedAt) freshestEvidence.set(row.label, row);
  }
  const evidenceList = [...freshestEvidence.values()].sort(
    (a, b) => b.detectedAt.getTime() - a.detectedAt.getTime(),
  );
  const sponsorships = await db
    .select({
      eventId: raceEvents.id,
      eventName: raceEvents.name,
      eventDate: raceEvents.eventDate,
      tier: eventSponsors.tier,
      sourceUrl: eventSponsors.sourceUrl,
    })
    .from(eventSponsors)
    .innerJoin(raceEvents, eq(eventSponsors.eventId, raceEvents.id))
    .where(
      and(eq(eventSponsors.schoolId, lead.schoolId), eq(eventSponsors.tenantId, auth.tenant.id)),
    );

  return (
    <div className="max-w-4xl">
      <div className="mb-6 flex flex-col items-start gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{school.name}</h1>
          <div className="text-sm text-muted">
            {school.type === "high_school" ? "High school" : school.type === "college" ? "College" : "Library"}
            {school.city ? ` · ${school.city}` : ""}
            {school.state ? `, ${school.state}` : ""} ·{" "}
            {school.websiteUrl ? (
              <a href={school.websiteUrl} className="text-primary-hi hover:underline" target="_blank">
                {school.websiteUrl}
              </a>
            ) : (
              "no website"
            )}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <div className="text-3xl font-bold text-primary-hi">{lead.score}</div>
            <div className="text-xs text-muted">lead score</div>
          </div>
          <StageSelect leadId={lead.id} stage={lead.stage} />
          <CreateDealButton schoolId={school.id} leadId={lead.id} schoolName={school.name} />
          {activeRegistration?.status === "pending_review" && (
            <span className="inline-flex items-center rounded-full bg-amber/20 px-3 py-1 text-xs font-semibold text-amber">
              Pending review — decision due {activeRegistration.reviewDueAt.toLocaleDateString()}
            </span>
          )}
          {activeRegistration?.status === "accepted" && (
            <span className="inline-flex items-center rounded-full bg-teal/20 px-3 py-1 text-xs font-semibold text-teal">
              Protected — expires {activeRegistration.protectionExpiresAt.toLocaleDateString()}
            </span>
          )}
          {!activeRegistration && (
            <RegisterAccountButton schoolId={school.id} schoolName={school.name} />
          )}
        </div>
      </div>

      {lead.summary && (
        <p className="mb-6 rounded-lg bg-surface p-4 text-sm text-ink/85 border border-edge">
          {lead.summary}
        </p>
      )}

      <h2 className="mb-2 text-lg font-medium">Score breakdown</h2>
      {isExplanation(lead.scoreBreakdown) ? (
        <div className="mb-6 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <span
              className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
                lead.scoreBreakdown.tier === "P1"
                  ? "bg-teal/20 text-teal"
                  : lead.scoreBreakdown.tier === "P2"
                    ? "bg-primary-hi/20 text-primary-hi"
                    : lead.scoreBreakdown.tier === "P3"
                      ? "bg-amber/20 text-amber"
                      : "bg-raised text-muted"
              }`}
            >
              {lead.scoreBreakdown.tier.toUpperCase()}
            </span>
            {!lead.scoreBreakdown.eligible && (
              <span className="inline-flex items-center rounded-full bg-danger/20 px-3 py-1 text-xs font-semibold text-danger">
                Ineligible
              </span>
            )}
            <span className="text-xs text-muted">
              score_version {lead.scoreBreakdown.score_version}
            </span>
          </div>

          {lead.scoreBreakdown.gates.length > 0 && (
            <div className="rounded-lg border border-danger/40 bg-danger/5 p-3 text-sm text-danger">
              {lead.scoreBreakdown.gates.map((g) => (
                <div key={g.code}>
                  {g.code}: {g.note}
                </div>
              ))}
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-edge bg-surface">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <tbody>
                  {(
                    [
                      ["Fit", lead.scoreBreakdown.component_breakdown.fit],
                      ["Demand", lead.scoreBreakdown.component_breakdown.demand],
                      ["Engagement", lead.scoreBreakdown.component_breakdown.engagement],
                      ["Relationship", lead.scoreBreakdown.component_breakdown.relationship],
                    ] as const
                  ).map(([name, comp]) => (
                    <tr key={name} className="border-t border-edge/60 first:border-t-0 align-top">
                      <td className="px-4 py-2 font-medium">{name}</td>
                      <td className="whitespace-nowrap px-4 py-2 font-semibold text-teal">
                        {comp.total.toFixed(1)} / {comp.max}
                      </td>
                      <td className="px-4 py-2 text-muted">
                        {comp.reasons.length
                          ? comp.reasons.map((r) => `${r.label} (+${r.points})`).join("; ")
                          : "No qualifying evidence."}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t border-edge/60 align-top">
                    <td className="px-4 py-2 font-medium">Risk</td>
                    <td className="whitespace-nowrap px-4 py-2 font-semibold text-danger">
                      -{lead.scoreBreakdown.component_breakdown.risk.total.toFixed(1)}
                    </td>
                    <td className="px-4 py-2 text-muted">
                      {lead.scoreBreakdown.component_breakdown.risk.reasons.length
                        ? lead.scoreBreakdown.component_breakdown.risk.reasons
                            .map((r) => `${r.label} (-${r.points})`)
                            .join("; ")
                        : "No risk deductions."}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {lead.scoreBreakdown.top_positive_reasons.length > 0 && (
            <p className="text-sm">
              <span className="font-medium">Top positives:</span>{" "}
              {lead.scoreBreakdown.top_positive_reasons.join("; ")}
            </p>
          )}
          {lead.scoreBreakdown.top_negative_reasons.length > 0 && (
            <p className="text-sm">
              <span className="font-medium">Top negatives:</span>{" "}
              {lead.scoreBreakdown.top_negative_reasons.join("; ")}
            </p>
          )}
          {lead.scoreBreakdown.missing_data.length > 0 && (
            <p className="text-xs text-muted/70">
              Missing data: {lead.scoreBreakdown.missing_data.join("; ")}
            </p>
          )}
        </div>
      ) : (
        <div className="mb-6 overflow-hidden rounded-xl border border-edge bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <tbody>
                {lead.scoreBreakdown.map((entry, i) => (
                  <tr key={i} className="border-t border-edge/60 first:border-t-0">
                    <td className="px-4 py-2 font-medium">{entry.label}</td>
                    <td className={`px-4 py-2 font-semibold ${entry.weight >= 0 ? "text-teal" : "text-danger"}`}>
                      {entry.weight >= 0 ? `+${entry.weight}` : entry.weight}
                    </td>
                    <td className="px-4 py-2 text-muted">
                      {entry.matchedText ? `“…${entry.matchedText.slice(0, 120)}…”` : ""}
                      {entry.sourceUrl && (
                        <>
                          {" "}
                          <a href={entry.sourceUrl} target="_blank" className="text-primary-hi hover:underline">
                            source
                          </a>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
                {lead.scoreBreakdown.length === 0 && (
                  <tr><td className="px-4 py-4 text-muted/70">Not scored yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <div className="mb-6">
        <ScoreFeedbackButtons leadId={lead.id} />
      </div>

      <h2 className="mb-2 text-lg font-medium">Evidence</h2>
      <div className="mb-6 overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <tbody>
              {evidenceList.map((e) => {
                const ageDays = Math.floor((Date.now() - e.detectedAt.getTime()) / 86_400_000);
                return (
                  <tr key={e.label} className="border-t border-edge/60 first:border-t-0 align-top">
                    <td className="whitespace-nowrap px-4 py-2 font-medium">{e.label}</td>
                    <td className="px-4 py-2 text-muted">“…{e.matchedText.slice(0, 160)}…”</td>
                    <td className="whitespace-nowrap px-4 py-2 text-xs">
                      <span
                        className={
                          ageDays <= 7 ? "text-teal" : ageDays <= 180 ? "text-muted" : "text-amber"
                        }
                        title={e.detectedAt.toLocaleDateString()}
                      >
                        {ageDays === 0 ? "seen today" : `seen ${ageDays}d ago`}
                        {ageDays > 180 ? " — stale" : ""}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-xs">
                      <span className="inline-flex items-center gap-2">
                        {e.sourceUrl && (
                          <a href={e.sourceUrl} target="_blank" className="text-primary-hi hover:underline">
                            source
                          </a>
                        )}
                        <InvalidateSignalButton signalId={e.id} />
                      </span>
                    </td>
                  </tr>
                );
              })}
              {sponsorships.map((s) => (
                <tr key={s.eventId} className="border-t border-edge/60 align-top">
                  <td className="whitespace-nowrap px-4 py-2 font-medium">Event sponsorship</td>
                  <td className="px-4 py-2 text-muted">
                    Sponsors{" "}
                    <Link href={`/events/${s.eventId}`} className="text-primary-hi hover:underline">
                      {s.eventName}
                    </Link>
                    {s.tier ? ` (${s.tier})` : ""}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-xs text-muted">
                    {s.eventDate ? new Date(s.eventDate).toLocaleDateString() : "date TBD"}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-xs">
                    {s.sourceUrl && (
                      <a href={s.sourceUrl} target="_blank" className="text-primary-hi hover:underline">
                        source
                      </a>
                    )}
                  </td>
                </tr>
              ))}
              {evidenceList.length === 0 && sponsorships.length === 0 && (
                <tr>
                  <td className="px-4 py-4 text-muted/70">No evidence on file yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-lg font-medium">Contacts</h2>
        <Link href="/outreach/batch" className="text-xs text-muted hover:underline">
          Email several prospects at once →
        </Link>
      </div>
      <div className="mb-6 overflow-hidden rounded-xl border border-edge bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <tbody>
              {contactRows.map((c) => (
                <tr key={c.id} className="border-t border-edge/60 first:border-t-0">
                  <td className="px-4 py-2 font-medium">{c.name ?? "—"}</td>
                  <td className="px-4 py-2">{c.title ?? "—"}</td>
                  <td className="px-4 py-2">{c.email}</td>
                  <td className="px-4 py-2 text-xs">
                    <span className={c.emailConfidence === "found" ? "text-teal" : "text-amber"}>
                      {c.emailConfidence}
                    </span>
                  </td>
                  <td className="px-4 py-2">
                    <PersonaSelect contactId={c.id} personaId={c.personaId} options={personaRows} />
                  </td>
                  <td className="px-4 py-2 text-right">
                    {/* Straight into the composer with this person already
                        chosen — writing from the account you are looking at
                        is the whole point of putting the button here. */}
                    {c.emailConfidence === "found" && (
                      <Link
                        href={`/outreach/compose?contactId=${c.id}`}
                        className="rounded-md border border-edge px-3 py-1 text-xs text-primary-hi hover:bg-raised"
                      >
                        Write email
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
              {contactRows.length === 0 && (
                <tr><td className="px-4 py-4 text-muted/70">No contacts found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <h2 className="mb-2 text-lg font-medium">Emails</h2>
      <div className="mb-6 space-y-3">
        {emailRows.map((e) => (
          <div key={e.id} className="rounded-xl border border-edge bg-surface p-4">
            <div className="mb-1 flex items-center justify-between">
              <span className="font-medium">{e.subject}</span>
              <span className="text-xs text-muted">
                {e.status}
                {e.sentAt ? ` · sent ${e.sentAt.toLocaleString()}` : ""}
                {e.openedAt ? ` · opened ${e.openedAt.toLocaleString()}` : ""}
                {e.repliedAt ? ` · replied ${e.repliedAt.toLocaleString()}` : ""}
              </span>
            </div>
            <pre className="whitespace-pre-wrap text-sm text-ink/70">{e.bodyText}</pre>
            {e.status === "pending_approval" && (
              <div className="mt-3">
                <ApproveButtons emailId={e.id} />
              </div>
            )}
          </div>
        ))}
        {emailRows.length === 0 && <p className="text-sm text-muted/70">No emails yet.</p>}
      </div>

      <h2 className="mb-2 text-lg font-medium">Research history</h2>
      <div className="mb-6">
        <ActivityFeed schoolId={school.id} compact accountNoun={vocab.nounLower} />
      </div>

      <h2 className="mb-2 text-lg font-medium">Notes</h2>
      <div className="mb-3 space-y-2">
        {noteRows.map((n) => (
          <div key={n.id} className="rounded-lg border border-edge bg-surface p-3 text-sm">
            <div className="text-ink/85">{n.body}</div>
            <div className="mt-1 text-xs text-muted/70">{n.createdAt.toLocaleString()}</div>
          </div>
        ))}
      </div>
      <NoteForm leadId={lead.id} />
    </div>
  );
}
