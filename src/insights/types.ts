/** Insights semantic layer — shared types.
 *
 * The whole reporting system rests on one structural guarantee: user input
 * can only ever SELECT catalog keys and supply literal filter VALUES. Every
 * piece of SQL — columns, joins, tenant predicates, measure expressions —
 * is code-owned and registered here. There is no path from a ReportSpec to
 * arbitrary SQL, which is what makes the layer safe to expose to
 * customers. */
import type { SQL, Column } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

/* ------------------------------------------------------------------ *
 * Filters (shared by user specs and code-authored measure conditions)
 * ------------------------------------------------------------------ */

export type FilterLeafOp =
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contains"
  | "is_null"
  | "not_null";

export type FilterScalar = string | number | boolean;

export type FilterNode =
  | { op: "and" | "or"; children: FilterNode[] }
  | { op: "not"; child: FilterNode }
  | { op: FilterLeafOp; field: string; value?: FilterScalar }
  | { op: "in" | "not_in"; field: string; values: FilterScalar[] };

/* ------------------------------------------------------------------ *
 * Field / data-source catalog
 * ------------------------------------------------------------------ */

export type FieldType = "text" | "number" | "timestamp" | "boolean" | "enum";

export interface FieldDef {
  key: string;
  label: string;
  /** Code-owned column or SQL fragment. A thunk is re-evaluated per compile
   * so time-relative expressions (evidence freshness) stay current. */
  expr: Column | SQL | (() => SQL);
  /** Which declared join the field lives on (undefined = the base fact). */
  join?: string;
  type: FieldType;
  enumValues?: readonly string[];
  /** Groupable in reports. High-cardinality/PII fields are not. */
  dimension: boolean;
  filterable: boolean;
  /** Eligible for date_grain bucketing and time ranges. */
  timeDimension?: boolean;
  /** The column already holds a LOCAL calendar value (a `date` column or a
   * YYYY-MM-DD string) — range and bucket on its labels, no tz conversion. */
  localCalendar?: boolean;
}

export interface JoinDef {
  alias: string;
  table: PgTable;
  /** Equality on a foreign key — declared in code, never composed by users.
   * The only legal cardinality is many-to-one, which is what makes fan-out
   * (double-counted measures) structurally impossible. */
  on: SQL;
  /** Join that must exist before this one (e.g. school via lead). */
  via?: string;
}

export type MetricGrain = "account" | "contact" | "message" | "deal" | "lead";

export interface DataSourceDef {
  key: string;
  label: string;
  fact: PgTable;
  /** ALWAYS ANDed into every query. For facts without their own tenant_id
   * (email_events, signals) this predicate lives on a tenant-carrying join,
   * which is why it's a per-source declaration and not a convention. */
  tenantPredicate: (tenantId: string) => SQL;
  /** Joins that must always be applied (the tenant-carrying ones). */
  requiredJoins?: string[];
  joins?: JoinDef[];
  /** Source-wide honesty predicate (e.g. signalVisible for signals). */
  baseWhere?: () => SQL | undefined;
  /** Per-grain entity key (field key) used for count_distinct when a
   * metric's grain differs from the fact's row grain. */
  entityKeys: Partial<Record<MetricGrain, string>>;
  fields: Record<string, FieldDef>;
}

/* ------------------------------------------------------------------ *
 * Metric catalog — the universal metric contract
 * ------------------------------------------------------------------ */

export type TimeBasis = "event" | "cohort" | "snapshot";
export type MetricFormat = "count" | "percent" | "currency_cents" | "number" | "days";
export type Directionality = "up_is_good" | "down_is_good" | "neutral";

export interface MeasureExpr {
  kind: "count" | "count_distinct" | "sum" | "avg";
  /** Field key in the source catalog (required for count_distinct/sum/avg). */
  field?: string;
  /** Code-authored condition — compiles to `FILTER (WHERE …)`. */
  where?: FilterNode;
}

export interface MetricDef {
  key: string;
  /** Bumped on ANY definitional change; frozen into saved report versions
   * for provenance. */
  version: number;
  label: string;
  /** Customer-facing: states the exact definition, no marketing. */
  description: string;
  source: string;
  /** Entity being counted; drives count_distinct on the source's entity key
   * when it differs from the fact's row grain. */
  grain: MetricGrain;
  timeBasis: TimeBasis;
  /** Which time field ranges/buckets bind to. Absent for snapshot metrics
   * (they describe "now", not a period). */
  timeField?: string;
  numerator: MeasureExpr;
  /** Present ⇒ the metric is a ratio; zero/absent denominator → null. */
  denominator?: MeasureExpr;
  format: MetricFormat;
  directionality: Directionality;
  /** Passive diagnostics (opens) are visibly labeled and NEVER alertable —
   * enforced by a catalog invariant test, re-checked at alert-sweep time. */
  passive: boolean;
  alertable: boolean;
  /** Cohort metrics: days before the cohort is settled (warn earlier). */
  maturityDays?: number;
  /** Default = every dimension the source declares. */
  allowedDimensions?: string[];
  prohibitedDimensions?: string[];
  /** Daily-rollup mapping (chunk B4) — when a spec fits, the compiler
   * transparently prefers summed rollup columns. */
  rollup?: {
    table: "insights_email_daily" | "insights_pipeline_daily" | "insights_funnel_daily";
    numeratorCol: string;
    denominatorCol?: string;
  };
  /** "template" metrics (stage_conversion) compile via hand-written CTEs
   * instead of the generic compiler. */
  kind?: "standard" | "template";
  /** Included in the launch "certified" set (governance page). */
  certified?: boolean;
}

/* ------------------------------------------------------------------ *
 * Run envelope
 * ------------------------------------------------------------------ */

export interface MeasureValue {
  value: number | null;
  numerator?: number;
  denominator?: number;
  /** UI convenience: the same measure from the comparison window, filled in
   * by page code when rendering single-row stats. */
  comparisonValue?: number | null;
}

export interface ReportRow {
  dims: Record<string, string | null>;
  measures: Record<string, MeasureValue>;
  comparison?: Record<string, MeasureValue>;
}

export interface RunWarning {
  code:
    | "cohort_immature"
    | "comparison_maturity_mismatch"
    | "snapshot_ignores_range"
    | "history_requires_rollup"
    | "metric_definition_changed"
    | "truncated";
  message: string;
  metric?: string;
}

export interface RunEnvelope {
  schema_version: 1;
  as_of: string;
  timezone: string;
  range: { start: string; end: string } | null;
  comparison_range: { start: string; end: string } | null;
  source: string;
  metric_versions: Record<string, number>;
  columns: { key: string; kind: "dimension" | "measure"; label: string; format?: MetricFormat }[];
  rows: ReportRow[];
  row_count: number;
  truncated: boolean;
  warnings: RunWarning[];
}
