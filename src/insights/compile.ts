/** ReportSpec → parameterized SQL, composed exclusively from code-owned
 * drizzle fragments. The tenant predicate is injected here from the caller's
 * auth context — the spec has no tenant field at all — and every literal a
 * user supplied travels as a bound parameter.
 *
 * Time handling: range ENDPOINTS arrive as UTC instants (computed in
 * time.ts, so timestamptz predicates stay sargable); BUCKETING happens in
 * SQL via date_trunc(grain, ts AT TIME ZONE tz). Fields marked
 * localCalendar (a `date` column, ai_usage's day string) already hold local
 * calendar values and range/bucket on their labels instead. */
import { and, not, or, sql, type SQL } from "drizzle-orm";
import type { ReportSpec } from "./spec";
import type {
  DataSourceDef,
  FieldDef,
  FilterNode,
  MeasureExpr,
  MetricDef,
} from "./types";
import { getField, joinsForFields } from "./registry";
import type { ResolvedPeriod } from "./time";

export interface CompileContext {
  tenantId: string;
  timezone: string;
  /** Resolved query period; null for snapshot/all_time reports. */
  period: ResolvedPeriod | null;
  /** Tenant's draft threshold — folded into qualified_lead_count. */
  minLeadScore?: number;
  /** For Top-N second pass: the winning dimension keys from pass one. */
  topKeys?: string[];
}

export interface CompiledMeasure {
  alias: string;
  metric: MetricDef;
  /** Select-list fragments (one for plain measures, two for ratios). */
  select: SQL[];
  /** Ordering expression producing the measure's comparable value. */
  orderExpr: SQL;
}

export interface CompiledReport {
  query: SQL;
  measures: CompiledMeasure[];
  dimensionAliases: string[];
  /** Present when a Top-N first pass must run before the main query. */
  topKeysQuery?: SQL;
}

const OTHER_BUCKET = "__other__";

function fieldExpr(field: FieldDef): SQL {
  const raw = field.expr;
  if (typeof raw === "function") return raw();
  return sql`${raw}`;
}

/** Escape LIKE wildcards in user-supplied contains() values. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function filterToSql(source: DataSourceDef, node: FilterNode): SQL {
  if (node.op === "and" || node.op === "or") {
    const parts = node.children.map((c) => filterToSql(source, c));
    const joined = node.op === "and" ? and(...parts) : or(...parts);
    return sql`(${joined})`;
  }
  if (node.op === "not") {
    return sql`(${not(filterToSql(source, node.child))})`;
  }
  const leaf = node as Extract<FilterNode, { field: string }>;
  const field = getField(source, leaf.field);
  if (!field) throw new Error(`unknown field "${leaf.field}" (validate first)`);
  const expr = fieldExpr(field);
  const node2 = leaf;
  switch (node2.op) {
    case "eq":
      return sql`${expr} = ${node2.value}`;
    case "neq":
      return sql`${expr} <> ${node2.value}`;
    case "gt":
      return sql`${expr} > ${node2.value}`;
    case "gte":
      return sql`${expr} >= ${node2.value}`;
    case "lt":
      return sql`${expr} < ${node2.value}`;
    case "lte":
      return sql`${expr} <= ${node2.value}`;
    case "contains":
      return sql`${expr} ilike ${"%" + escapeLike(String(node2.value)) + "%"}`;
    case "is_null":
      return sql`${expr} is null`;
    case "not_null":
      return sql`${expr} is not null`;
    case "in":
      // drizzle expands array params into a parenthesized per-element list.
      return sql`${expr} in ${node2.values}`;
    case "not_in":
      return sql`${expr} not in ${node2.values}`;
  }
}

/** Range predicate for a metric's time field. */
function timePredicate(source: DataSourceDef, timeFieldKey: string, period: ResolvedPeriod): SQL {
  const field = getField(source, timeFieldKey);
  if (!field) throw new Error(`unknown time field "${timeFieldKey}"`);
  const expr = fieldExpr(field);
  if (field.localCalendar) {
    return sql`${expr} >= ${period.startDate} and ${expr} <= ${period.endDate}`;
  }
  // ISO strings, not Date objects: raw-fragment params bypass drizzle's
  // column driver mapping, and postgres-js refuses to serialize Dates there.
  return sql`${expr} >= ${period.startUtc.toISOString()} and ${expr} < ${period.endUtc.toISOString()}`;
}

/** Local-calendar bucket label for a time dimension. */
function bucketExpr(field: FieldDef, grain: "day" | "week" | "month" | "quarter", timezone: string): SQL {
  const expr = fieldExpr(field);
  // grain comes from a closed zod enum — safe as a raw literal, and the
  // golden SQL stays readable.
  const g = sql.raw(`'${grain}'`);
  if (field.localCalendar) {
    if (field.type === "text") {
      // YYYY-MM-DD strings (ai_usage.day).
      if (grain === "day") return sql`${expr}`;
      return sql`date_trunc(${g}, (${expr})::date::timestamp)::date::text`;
    }
    return sql`date_trunc(${g}, (${expr})::timestamp)::date::text`;
  }
  return sql`date_trunc(${g}, ${expr} at time zone ${timezone})::date::text`;
}

function measureCondition(
  source: DataSourceDef,
  measure: MeasureExpr,
  extraTime: SQL | null,
): SQL | null {
  const parts: SQL[] = [];
  if (measure.where) parts.push(filterToSql(source, measure.where));
  if (extraTime) parts.push(extraTime);
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0] : sql`(${and(...parts)})`;
}

function aggregateSql(
  source: DataSourceDef,
  metric: MetricDef,
  measure: MeasureExpr,
  extraTime: SQL | null,
): SQL {
  const cond = measureCondition(source, measure, extraTime);
  // FILTER is part of the aggregate call; the cast wraps the whole thing.
  const filter = cond ? sql` filter (where ${cond})` : sql``;
  void metric;
  if (measure.kind === "count") {
    // Plain count is ALWAYS a row count. Entity-grain dedup is spelled
    // count_distinct in the catalog — explicit, never inferred, so a reader
    // of a metric definition sees exactly what is counted.
    return sql`(count(*)${filter})::int`;
  }
  if (measure.kind === "count_distinct") {
    const field = getField(source, measure.field!);
    if (!field) throw new Error(`missing field ${measure.field}`);
    return sql`(count(distinct ${fieldExpr(field)})${filter})::int`;
  }
  const field = getField(source, measure.field!);
  if (!field) throw new Error(`missing field ${measure.field}`);
  if (measure.kind === "sum") {
    return sql`coalesce((sum(${fieldExpr(field)})${filter})::double precision, 0)`;
  }
  return sql`(avg(${fieldExpr(field)})${filter})::double precision`;
}

/** Tenant-configurable metrics: qualified_lead_count folds in the draft
 * threshold at compile time so "qualified" means the same thing here as in
 * the pipeline. */
function effectiveMetric(metric: MetricDef, ctx: CompileContext): MetricDef {
  if (metric.key === "qualified_lead_count" && ctx.minLeadScore && ctx.minLeadScore > 0) {
    const scoreCond: FilterNode = { op: "gte", field: "score", value: ctx.minLeadScore };
    const base = metric.numerator.where;
    return {
      ...metric,
      numerator: {
        ...metric.numerator,
        where: base ? { op: "and", children: [base, scoreCond] } : scoreCond,
      },
    };
  }
  return metric;
}

export function compileReport(
  spec: ReportSpec,
  resolved: {
    source: DataSourceDef;
    metrics: MetricDef[];
    dimensionFields: { field: FieldDef; dateGrain?: "day" | "week" | "month" | "quarter" }[];
  },
  ctx: CompileContext,
): CompiledReport {
  const { source } = resolved;
  const metrics = resolved.metrics.map((m) => effectiveMetric(m, ctx));

  if (metrics.some((m) => m.kind === "template")) {
    throw new Error("template metrics compile via metrics/templates.ts (arrives with rollups)");
  }

  /* ---- time predicates ------------------------------------------------ */
  const timeFieldOf = (m: MetricDef) => spec.time_range.field ?? m.timeField;
  const nonSnapshot = metrics.filter((m) => m.timeBasis !== "snapshot");
  const timeFields = new Set(nonSnapshot.map((m) => timeFieldOf(m)).filter(Boolean) as string[]);
  const sharedTimeField = timeFields.size === 1 ? [...timeFields][0] : null;

  const globalPredicates: SQL[] = [source.tenantPredicate(ctx.tenantId)];
  const base = source.baseWhere?.();
  if (base) globalPredicates.push(base);
  if (ctx.period && sharedTimeField && nonSnapshot.length === metrics.length) {
    // Every metric ranges on the same field — sargable global predicate.
    globalPredicates.push(timePredicate(source, sharedTimeField, ctx.period));
  }
  const perMeasureTime = (m: MetricDef): SQL | null => {
    if (!ctx.period || m.timeBasis === "snapshot") return null;
    if (sharedTimeField && nonSnapshot.length === metrics.length) return null; // already global
    const tf = timeFieldOf(m);
    return tf ? timePredicate(source, tf, ctx.period) : null;
  };
  if (spec.filters) globalPredicates.push(filterToSql(source, spec.filters));

  /* ---- dimensions ----------------------------------------------------- */
  const dimSelects: SQL[] = [];
  const dimExprs: SQL[] = [];
  const dimensionAliases: string[] = [];
  resolved.dimensionFields.forEach((d, i) => {
    const alias = `d${i}`;
    let expr: SQL;
    if (d.dateGrain) {
      expr = bucketExpr(d.field, d.dateGrain, ctx.timezone);
    } else if (ctx.topKeys && ctx.topKeys.length > 0) {
      // Top-N second pass: losers collapse into the Other bucket. Ratios in
      // the Other row stay correct because they recompute from summed
      // num/den inside the grouped aggregate — never averaged rates.
      const raw = fieldExpr(d.field);
      expr = sql`case when ${raw}::text in ${ctx.topKeys} then ${raw}::text else ${OTHER_BUCKET} end`;
    } else {
      expr = sql`${fieldExpr(d.field)}::text`;
    }
    dimExprs.push(expr);
    dimSelects.push(sql`${expr} as ${sql.raw(`"${alias}"`)}`);
    dimensionAliases.push(alias);
  });

  /* ---- measures ------------------------------------------------------- */
  const measures: CompiledMeasure[] = metrics.map((metric, i) => {
    const alias = spec.measures[i].alias ?? spec.measures[i].metric;
    const extraTime = perMeasureTime(metric);
    const numAgg = aggregateSql(source, metric, metric.numerator, extraTime);
    if (metric.denominator) {
      const denAgg = aggregateSql(source, metric, metric.denominator, extraTime);
      return {
        alias,
        metric,
        select: [
          sql`${numAgg} as ${sql.raw(`"${alias}__num"`)}`,
          sql`${denAgg} as ${sql.raw(`"${alias}__den"`)}`,
        ],
        orderExpr: sql`(${numAgg})::double precision / nullif((${denAgg}), 0)`,
      };
    }
    return {
      alias,
      metric,
      select: [sql`${numAgg} as ${sql.raw(`"${alias}"`)}`],
      orderExpr: numAgg,
    };
  });

  /* ---- joins ---------------------------------------------------------- */
  const referencedFields = collectFieldKeys(spec, resolved, metrics);
  const joinAliases = joinsForFields(source, referencedFields);
  const joinClauses = (source.joins ?? [])
    .filter((j) => joinAliases.includes(j.alias))
    .map((j) => sql` left join ${j.table} on ${j.on}`);

  /* ---- assembly ------------------------------------------------------- */
  const selectList = sql.join([...dimSelects, ...measures.flatMap((m) => m.select)], sql`, `);
  const where = and(...globalPredicates)!;

  let query = sql`select ${selectList} from ${source.fact}`;
  for (const j of joinClauses) query = query.append(j);
  query = query.append(sql` where ${where}`);
  if (dimExprs.length) {
    query = query.append(sql` group by ${sql.join(dimExprs, sql`, `)}`);
  }

  /* ordering: explicit sort > dated dim asc > first measure desc */
  const orderParts: SQL[] = [];
  for (const s of spec.sort ?? []) {
    const dimIdx = spec.dimensions.findIndex((d) => d.field === s.by);
    const measure = measures.find((m) => m.alias === s.by);
    const dir = s.dir === "asc" ? sql` asc` : sql` desc`;
    if (dimIdx >= 0) orderParts.push(sql`${dimExprs[dimIdx]}${dir}`);
    else if (measure) orderParts.push(sql`${measure.orderExpr}${dir} nulls last`);
  }
  if (!orderParts.length) {
    const datedIdx = resolved.dimensionFields.findIndex((d) => d.dateGrain);
    if (datedIdx >= 0) orderParts.push(sql`${dimExprs[datedIdx]} asc`);
    else if (dimExprs.length && measures.length) orderParts.push(sql`${measures[0].orderExpr} desc nulls last`);
  }
  if (orderParts.length) query = query.append(sql` order by ${sql.join(orderParts, sql`, `)}`);

  // +1 row so the runner can detect truncation honestly.
  query = query.append(sql` limit ${spec.row_limit + 1}`);

  /* ---- Top-N first pass ------------------------------------------------ */
  let topKeysQuery: SQL | undefined;
  if ((spec.top_n !== undefined || spec.include_other_bucket) && !ctx.topKeys) {
    const catIdx = resolved.dimensionFields.findIndex((d) => !d.dateGrain);
    const catExpr = sql`${fieldExpr(resolved.dimensionFields[catIdx].field)}::text`;
    const rank = measures[0].orderExpr;
    let tq = sql`select ${catExpr} as "key" from ${source.fact}`;
    for (const j of joinClauses) tq = tq.append(j);
    tq = tq
      .append(sql` where ${where}`)
      .append(sql` group by ${catExpr}`)
      .append(sql` order by ${rank} desc nulls last`)
      .append(sql` limit ${spec.top_n ?? 10}`);
    topKeysQuery = tq;
  }

  return { query, measures, dimensionAliases, topKeysQuery };
}

function collectFieldKeys(
  spec: ReportSpec,
  resolved: { dimensionFields: { field: FieldDef }[] },
  metrics: MetricDef[],
): string[] {
  const keys = new Set<string>();
  for (const d of resolved.dimensionFields) keys.add(d.field.key);
  const fromFilter = (node: FilterNode | undefined) => {
    if (!node) return;
    if (node.op === "and" || node.op === "or") node.children.forEach(fromFilter);
    else if (node.op === "not") fromFilter(node.child);
    else keys.add((node as Extract<FilterNode, { field: string }>).field);
  };
  fromFilter(spec.filters);
  for (const m of metrics) {
    fromFilter(m.numerator.where);
    if (m.numerator.field) keys.add(m.numerator.field);
    fromFilter(m.denominator?.where);
    if (m.denominator?.field) keys.add(m.denominator.field);
    const tf = spec.time_range.field ?? m.timeField;
    if (tf) keys.add(tf);
  }
  return [...keys];
}
