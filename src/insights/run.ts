/** Execute a validated ReportSpec and build the run envelope. The tenant id
 * comes from the caller's auth context — never from the spec — and every
 * execution runs under a SET LOCAL statement_timeout so a pathological
 * report can't camp on a connection. */
import { sql as rawSql } from "drizzle-orm";
import { db } from "@/db/client";
import { normalizeThreshold } from "@/scoring/threshold";
import type { ReportSpec } from "./spec";
import { validateSpec } from "./validate";
import { compileReport, type CompiledMeasure } from "./compile";
import { chooseRollup, buildRollupQuery } from "./choose-source";
import { buildStageConversion } from "./metrics/templates";
import {
  localDateString,
  resolveRelativePeriod,
  localDateRangeUtc,
  resolveTimeZone,
  shiftPeriod,
  type ResolvedPeriod,
  type RelativePeriod,
} from "./time";
import type { MeasureValue, ReportRow, RunEnvelope, RunWarning } from "./types";

export interface RunOptions {
  tenantId: string;
  /** tenants.settings.timezone (resolved/fallback applied here). */
  tenantTimezone?: string;
  /** tenants.settings.minLeadScoreToDraft (raw; normalized here). */
  minLeadScoreToDraft?: number;
  /** Query budget in ms (preview 5s, run 10s, export 60s). */
  timeoutMs?: number;
  now?: Date;
}

type Row = Record<string, unknown>;

async function execute(query: ReturnType<typeof rawSql>, timeoutMs: number): Promise<Row[]> {
  return db.transaction(async (tx) => {
    await tx.execute(rawSql.raw(`set local statement_timeout = ${Math.floor(timeoutMs)}`));
    const result = await tx.execute(query);
    return result as unknown as Row[];
  });
}

function resolvePeriodFromSpec(
  spec: ReportSpec,
  timezone: string,
  now: Date,
): ResolvedPeriod | null {
  if (spec.time_range.mode === "all_time") return null;
  if (spec.time_range.mode === "relative") {
    return resolveRelativePeriod(spec.time_range.relative_period as RelativePeriod, timezone, now);
  }
  return localDateRangeUtc(spec.time_range.start!, spec.time_range.end!, timezone);
}

function rowToReportRow(row: Row, dimensionAliases: string[], dims: string[], measures: CompiledMeasure[]): ReportRow {
  const dimsOut: Record<string, string | null> = {};
  dimensionAliases.forEach((alias, i) => {
    const v = row[alias];
    dimsOut[dims[i]] = v === null || v === undefined ? null : String(v);
  });
  const measuresOut: Record<string, MeasureValue> = {};
  for (const m of measures) {
    if (m.metric.denominator) {
      const num = Number(row[`${m.alias}__num`] ?? 0);
      const den = Number(row[`${m.alias}__den`] ?? 0);
      measuresOut[m.alias] = {
        value: den === 0 ? null : num / den,
        numerator: num,
        denominator: den,
      };
    } else {
      const v = row[m.alias];
      measuresOut[m.alias] = { value: v === null || v === undefined ? null : Number(v) };
    }
  }
  return { dims: dimsOut, measures: measuresOut };
}

/** Merge comparison rows into current rows. Without a dated dimension the
 * join key is the full dim tuple; with one, rows merge positionally within
 * each categorical group (bucket 3 of this period vs bucket 3 of the prior
 * — the labels themselves necessarily differ). */
function mergeComparison(
  current: ReportRow[],
  prior: ReportRow[],
  dimKeys: string[],
  datedDim: string | null,
): void {
  if (!datedDim) {
    const byKey = new Map(prior.map((r) => [JSON.stringify(r.dims), r.measures]));
    for (const row of current) {
      const match = byKey.get(JSON.stringify(row.dims));
      if (match) row.comparison = match;
    }
    return;
  }
  const catKeys = dimKeys.filter((k) => k !== datedDim);
  const groupKey = (r: ReportRow) => JSON.stringify(catKeys.map((k) => r.dims[k]));
  const priorGroups = new Map<string, ReportRow[]>();
  for (const r of prior) {
    const key = groupKey(r);
    (priorGroups.get(key) ?? priorGroups.set(key, []).get(key)!).push(r);
  }
  const seen = new Map<string, number>();
  for (const row of current) {
    const key = groupKey(row);
    const idx = seen.get(key) ?? 0;
    seen.set(key, idx + 1);
    const match = priorGroups.get(key)?.[idx];
    if (match) row.comparison = match.measures;
  }
}

export async function runReport(spec: ReportSpec, opts: RunOptions): Promise<RunEnvelope> {
  const validation = validateSpec(spec);
  if (!validation.ok || !validation.resolved) {
    throw Object.assign(new Error("invalid report spec"), { validation });
  }
  const { source, metrics, dimensionFields } = validation.resolved;
  const now = opts.now ?? new Date();
  const timezone = resolveTimeZone(spec.time_range.timezone ?? opts.tenantTimezone);
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const warnings: RunWarning[] = [...validation.warnings];

  const snapshotOnly = metrics.every((m) => m.timeBasis === "snapshot");
  const period = snapshotOnly ? null : resolvePeriodFromSpec(spec, timezone, now);

  const ctx = {
    tenantId: opts.tenantId,
    timezone,
    period,
    minLeadScore: normalizeThreshold(opts.minLeadScoreToDraft),
    now,
  };

  /* Three execution paths, one row shape: template metrics build their own
   * CTE, rollup-eligible specs sum the daily tables, everything else runs
   * the generic compiler. All emit the same aliases (d0…, alias/__num/__den)
   * so downstream processing is identical. */
  const isTemplate = metrics.some((m) => m.kind === "template");
  let useRollup =
    !isTemplate &&
    chooseRollup(spec, metrics, {
      todayLocal: localDateString(now, timezone),
      periodEndDate: period?.endDate,
    });
  if (useRollup && period) {
    // Coverage check: the rollup must actually reach the period's end —
    // an empty or lagging rollup falls back to live rather than silently
    // showing zeros.
    const [freshness] = await execute(
      rawSql`select max(day) as max_day from insights_email_daily where tenant_id = ${opts.tenantId}`,
      5_000,
    );
    const maxDay = (freshness?.max_day as string | null) ?? null;
    if (!maxDay || maxDay < period.endDate) useRollup = false;
  }
  let sourceLabel = "live";
  let compiled: { dimensionAliases: string[]; measures: CompiledMeasure[]; query: ReturnType<typeof rawSql> };
  let comparisonCompiled: typeof compiled | null = null;
  const comparisonPeriod =
    spec.comparison !== "none" && period ? shiftPeriod(period, spec.comparison, timezone) : null;

  if (isTemplate) {
    if (!period) throw Object.assign(new Error("template metrics need a period"), {
      validation: { errors: ["stage_conversion needs a date range (not all_time)"] },
    });
    // Template metrics always render as ratios (__num/__den).
    const templateMeasures: CompiledMeasure[] = [
      {
        alias: spec.measures[0].alias ?? spec.measures[0].metric,
        metric: { ...metrics[0], denominator: metrics[0].denominator ?? { kind: "count" } },
        select: [],
        orderExpr: rawSql``,
      },
    ];
    const main = buildStageConversion(spec, { tenantId: opts.tenantId, timezone, period });
    compiled = { ...main, measures: templateMeasures, query: main.query };
    if (comparisonPeriod) {
      const prior = buildStageConversion(spec, { tenantId: opts.tenantId, timezone, period: comparisonPeriod });
      comparisonCompiled = { ...prior, measures: templateMeasures, query: prior.query };
    }
    sourceLabel = "template:stage_conversion";
  } else if (useRollup && period) {
    const rollupMeasures: CompiledMeasure[] = metrics.map((m, i) => ({
      alias: spec.measures[i].alias ?? spec.measures[i].metric,
      metric: m,
      select: [],
      orderExpr: rawSql``,
    }));
    const main = buildRollupQuery(spec, metrics, { tenantId: opts.tenantId, period });
    compiled = { ...main, measures: rollupMeasures, query: main.query };
    if (comparisonPeriod) {
      const prior = buildRollupQuery(spec, metrics, { tenantId: opts.tenantId, period: comparisonPeriod });
      comparisonCompiled = { ...prior, measures: rollupMeasures, query: prior.query };
    }
    sourceLabel = "rollup:insights_email_daily";
  } else {
    /* Top-N first pass. */
    let topKeys: string[] | undefined;
    const firstPass = compileReport(spec, validation.resolved, ctx);
    if (firstPass.topKeysQuery) {
      const keyRows = await execute(firstPass.topKeysQuery, timeoutMs);
      topKeys = keyRows.map((r) => String(r.key)).filter((k) => k !== "null");
    }
    compiled = topKeys ? compileReport(spec, validation.resolved, { ...ctx, topKeys }) : firstPass;
    comparisonCompiled = comparisonPeriod
      ? compileReport(spec, validation.resolved, { ...ctx, period: comparisonPeriod, topKeys })
      : null;
  }

  const [mainRows, priorRows] = await Promise.all([
    execute(compiled.query, timeoutMs),
    comparisonCompiled ? execute(comparisonCompiled.query, timeoutMs) : Promise.resolve<Row[]>([]),
  ]);

  const dimKeys = spec.dimensions.map((d) => d.field);
  const truncated = mainRows.length > spec.row_limit;
  const rows = mainRows
    .slice(0, spec.row_limit)
    .map((r) => rowToReportRow(r, compiled.dimensionAliases, dimKeys, compiled.measures));
  if (truncated) {
    warnings.push({
      code: "truncated",
      message: `Only the first ${spec.row_limit} rows are shown — narrow the report or raise row_limit.`,
    });
  }
  if (comparisonCompiled) {
    const prior = priorRows.map((r) =>
      rowToReportRow(r, comparisonCompiled!.dimensionAliases, dimKeys, comparisonCompiled!.measures),
    );
    const datedDim = spec.dimensions.find((d) => d.date_grain)?.field ?? null;
    mergeComparison(rows, prior, dimKeys, datedDim);
  }

  /* Cohort maturity honesty. */
  if (period) {
    for (const m of compiled.measures) {
      const days = m.metric.maturityDays;
      if (m.metric.timeBasis === "cohort" && days && days > 0) {
        const matureBefore = new Date(now.getTime() - days * 86_400_000);
        if (period.endUtc > matureBefore) {
          warnings.push({
            code: "cohort_immature",
            metric: m.metric.key,
            message: `${m.metric.label}: the newest sends are less than ${days} days old — this rate will still move.`,
          });
        }
        if (comparisonPeriod && comparisonPeriod.endUtc <= matureBefore && period.endUtc > matureBefore) {
          warnings.push({
            code: "comparison_maturity_mismatch",
            metric: m.metric.key,
            message: `${m.metric.label}: comparing an immature current window against a settled prior one understates the current period.`,
          });
        }
      }
    }
  }

  return {
    schema_version: 1,
    as_of: now.toISOString(),
    timezone,
    range: period ? { start: period.startDate, end: period.endDate } : null,
    comparison_range: comparisonPeriod
      ? { start: comparisonPeriod.startDate, end: comparisonPeriod.endDate }
      : null,
    source: sourceLabel,
    metric_versions: Object.fromEntries(metrics.map((m) => [m.key, m.version])),
    columns: [
      ...spec.dimensions.map((d) => ({
        key: d.field,
        kind: "dimension" as const,
        label: source.fields[d.field]?.label ?? d.field,
      })),
      ...compiled.measures.map((m) => ({
        key: m.alias,
        kind: "measure" as const,
        label: m.metric.label,
        format: m.metric.format,
      })),
    ],
    rows,
    row_count: rows.length,
    truncated,
    warnings,
  };
}

/** Today's local date for freshness stamps. */
export function asOfLocal(timezone: string, now: Date = new Date()): string {
  return localDateString(now, timezone);
}
