import { redirect } from "next/navigation";
import { asc, eq, sql as dsql } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { personas, contacts } from "@/db/schema";
import { getAccountVocab } from "@/packs/vocab";
import { PersonaCard, NewPersonaButton } from "../_components/PersonaForm";

export const dynamic = "force-dynamic";

/** Group chips cycle through the design system's accent tones so distinct
 * groupings read as distinct without the engine knowing their names —
 * grouping labels are pack/operator vocabulary, not engine vocabulary. */
const CHIP_CLASSES = [
  "bg-teal/20 text-teal",
  "bg-primary-hi/20 text-primary-hi",
  "bg-amber/20 text-amber",
] as const;
const UNGROUPED_CHIP = "bg-raised text-muted";

export default async function PersonasPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const vocab = await getAccountVocab();

  const [rows, matchCounts] = await Promise.all([
    db
      .select()
      .from(personas)
      .where(eq(personas.tenantId, auth.tenant.id))
      .orderBy(asc(personas.grouping), asc(personas.tier), asc(personas.name)),
    db
      .select({ personaId: contacts.personaId, n: dsql<number>`count(*)::int` })
      .from(contacts)
      .where(eq(contacts.tenantId, auth.tenant.id))
      .groupBy(contacts.personaId),
  ]);
  const countByPersona = new Map(matchCounts.map((m) => [m.personaId, m.n]));

  // Group by the data's own grouping labels, in first-seen order; ungrouped
  // cards last.
  const groupNames = [...new Set(rows.map((r) => r.grouping).filter((g): g is string => !!g))];
  const groups = [
    ...groupNames.map((name, i) => ({
      name,
      chip: CHIP_CLASSES[i % CHIP_CLASSES.length],
      items: rows.filter((r) => r.grouping === name),
    })),
    { name: null, chip: UNGROUPED_CHIP, items: rows.filter((r) => !r.grouping) },
  ].filter((g) => g.items.length > 0);

  const canEdit = auth.role === "owner";

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Personas</h1>
        {canEdit && <NewPersonaButton />}
      </div>
      <p className="mb-6 max-w-3xl text-sm text-muted">
        Who you are actually talking to — the buyer personas behind your
        outreach. Contacts at every {vocab.nounLower} are matched to a persona
        automatically from their job title (you can override any of them on
        the lead page), so the whole pipeline speaks to the right person.
      </p>

      {groups.map((group) => (
        <div key={group.name ?? "__other"} className="mb-8">
          <div className="mb-3 flex items-center gap-2">
            <h2 className="text-lg font-medium">{group.name ?? "Other"}</h2>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${group.chip}`}>
              {group.items.length} persona{group.items.length === 1 ? "" : "s"}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {group.items.map((p) => (
              <PersonaCard
                key={p.id}
                persona={{
                  id: p.id,
                  key: p.key,
                  name: p.name,
                  roleTitle: p.roleTitle,
                  laneKey: p.laneKey,
                  tier: p.tier,
                  grouping: p.grouping,
                  goals: p.goals,
                  challenges: p.challenges,
                  howWeHelp: p.howWeHelp,
                  profile: p.profile,
                  titleKeywords: p.titleKeywords,
                }}
                matchedContacts={countByPersona.get(p.id) ?? 0}
                chipClassName={group.chip}
                canEdit={canEdit}
              />
            ))}
          </div>
        </div>
      ))}

      {rows.length === 0 && (
        <p className="rounded-xl border border-dashed border-edge p-8 text-center text-muted/70">
          No personas yet. {canEdit ? "Create your first one, or re-run the seed to load the pack's defaults." : ""}
        </p>
      )}
    </div>
  );
}
