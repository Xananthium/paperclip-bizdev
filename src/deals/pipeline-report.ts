/** Shared open-pipeline reporting logic — the single source of truth used
 * by BOTH `app/api/crm/reports/pipeline/route.ts` and the pipeline summary
 * section of `app/(app)/commission/page.tsx`. */
import { and, eq, notInArray } from "drizzle-orm";
import { db } from "@/db/client";
import { deals, schools } from "@/db/schema";
import { DEAL_STAGES, type DealStage } from "./transitions";
import { isInTerritory } from "@/territory";

const CLOSED_STAGES = ["closed_won", "closed_lost"] as const;
const OPEN_STAGES: readonly DealStage[] = DEAL_STAGES.filter(
  (stage) => !(CLOSED_STAGES as readonly string[]).includes(stage),
);

export interface PipelineStageRow {
  stage: string;
  inTerritoryCents: number;
  outOfTerritoryCents: number;
  totalCents: number;
  inTerritoryCount: number;
  outOfTerritoryCount: number;
}

export interface PipelineReport {
  stages: PipelineStageRow[];
  totals: { inTerritoryCents: number; outOfTerritoryCents: number; totalCents: number };
  territoryStates: string[] | null;
}

/** Builds an open-pipeline (non-closed-stage) value report, broken down by
 * stage and by territory status.
 *
 * `territoryFilter`:
 * - `"all"`  — every open deal is included; each stage row shows the split
 *   between in-territory and out-of-territory value.
 * - `"in"`   — out-of-territory deals are dropped BEFORE the per-stage
 *   breakdown is built, so stage totals reflect only in-territory pipeline
 *   (each stage's `outOfTerritoryCents`/`outOfTerritoryCount` will be 0).
 * - `"out"`  — the inverse: only out-of-territory deals are kept.
 */
export async function buildPipelineReport(
  tenantId: string,
  territoryStates: string[] | undefined,
  territoryFilter: "in" | "out" | "all",
  repId?: string,
): Promise<PipelineReport> {
  const conditions = [
    eq(deals.tenantId, tenantId),
    notInArray(deals.stage, [...CLOSED_STAGES]),
  ];
  if (repId) conditions.push(eq(deals.ownerUserId, repId));

  const rawRows = await db
    .select({
      stage: deals.stage,
      dealValueCents: deals.dealValueCents,
      state: schools.state,
    })
    .from(deals)
    .innerJoin(schools, eq(deals.schoolId, schools.id))
    .where(and(...conditions));

  const classifiedRows = rawRows.map((row) => ({
    ...row,
    inTerritory: isInTerritory(row.state, territoryStates),
  }));

  const filteredRows =
    territoryFilter === "all"
      ? classifiedRows
      : classifiedRows.filter((row) =>
          territoryFilter === "in" ? row.inTerritory : !row.inTerritory,
        );

  const stages: PipelineStageRow[] = OPEN_STAGES.map((stage) => {
    const stageRows = filteredRows.filter((row) => row.stage === stage);
    const inTerritoryRows = stageRows.filter((row) => row.inTerritory);
    const outOfTerritoryRows = stageRows.filter((row) => !row.inTerritory);
    const inTerritoryCents = inTerritoryRows.reduce((sum, row) => sum + row.dealValueCents, 0);
    const outOfTerritoryCents = outOfTerritoryRows.reduce(
      (sum, row) => sum + row.dealValueCents,
      0,
    );

    return {
      stage,
      inTerritoryCents,
      outOfTerritoryCents,
      totalCents: inTerritoryCents + outOfTerritoryCents,
      inTerritoryCount: inTerritoryRows.length,
      outOfTerritoryCount: outOfTerritoryRows.length,
    };
  });

  const totals = stages.reduce(
    (acc, stageRow) => ({
      inTerritoryCents: acc.inTerritoryCents + stageRow.inTerritoryCents,
      outOfTerritoryCents: acc.outOfTerritoryCents + stageRow.outOfTerritoryCents,
      totalCents: acc.totalCents + stageRow.totalCents,
    }),
    { inTerritoryCents: 0, outOfTerritoryCents: 0, totalCents: 0 },
  );

  return {
    stages,
    totals,
    territoryStates: territoryStates?.length ? territoryStates : null,
  };
}
