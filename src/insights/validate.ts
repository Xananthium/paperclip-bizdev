/** Semantic validation of a parsed ReportSpec against the catalog — pure.
 * zod (spec.ts) guarantees shape; this layer guarantees meaning: every
 * identifier resolves, every combination is queryable without fan-out or
 * grain lies, and dishonest asks (snapshot history without rollups) are
 * refused with a reason instead of a silently wrong chart. */
import type { ReportSpec } from "./spec";
import type { DataSourceDef, FieldDef, FilterNode, MetricDef, RunWarning } from "./types";
import { getDataSource, getField } from "./registry";
import { getMetric } from "./metrics/catalog";

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  warnings: RunWarning[];
  /** Resolved handles the compiler consumes directly. */
  resolved?: {
    source: DataSourceDef;
    metrics: MetricDef[];
    dimensionFields: { field: FieldDef; dateGrain?: "day" | "week" | "month" | "quarter" }[];
  };
}

const MAX_FILTER_DEPTH = 4;
const MAX_FILTER_LEAVES = 25;

type FilterLeaf = Extract<FilterNode, { field: string }>;

function walkFilter(
  node: FilterNode,
  depth: number,
  visit: (leaf: FilterLeaf) => void,
  onTooDeep: () => void,
): number {
  if (depth > MAX_FILTER_DEPTH) {
    onTooDeep();
    return 0;
  }
  if (node.op === "and" || node.op === "or") {
    return node.children.reduce((n, c) => n + walkFilter(c, depth + 1, visit, onTooDeep), 0);
  }
  if (node.op === "not") {
    return walkFilter(node.child, depth + 1, visit, onTooDeep);
  }
  visit(node as FilterLeaf);
  return 1;
}

function checkLeaf(source: DataSourceDef, leaf: Extract<FilterNode, { field: string }>, errors: string[]) {
  const field = getField(source, leaf.field);
  if (!field) {
    errors.push(`filter references unknown field "${leaf.field}"`);
    return;
  }
  if (!field.filterable) {
    errors.push(`field "${leaf.field}" is not filterable`);
    return;
  }
  const value = "value" in leaf ? leaf.value : undefined;
  const values = "values" in leaf ? leaf.values : undefined;
  switch (leaf.op) {
    case "is_null":
    case "not_null":
      return;
    case "contains":
      if (field.type !== "text") errors.push(`"contains" only applies to text fields ("${leaf.field}")`);
      if (typeof value !== "string") errors.push(`"contains" needs a string value ("${leaf.field}")`);
      return;
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      if (field.type !== "number" && field.type !== "timestamp") {
        errors.push(`"${leaf.op}" only applies to number/timestamp fields ("${leaf.field}")`);
      }
      if (value === undefined) errors.push(`"${leaf.op}" needs a value ("${leaf.field}")`);
      return;
    case "in":
    case "not_in": {
      if (field.type === "enum" && field.enumValues) {
        for (const v of values ?? []) {
          if (!field.enumValues.includes(String(v))) {
            errors.push(`"${v}" is not a valid value for "${leaf.field}"`);
          }
        }
      }
      return;
    }
    case "eq":
    case "neq": {
      if (value === undefined) {
        errors.push(`"${leaf.op}" needs a value ("${leaf.field}")`);
        return;
      }
      if (field.type === "enum" && field.enumValues && typeof value === "string" && !field.enumValues.includes(value)) {
        errors.push(`"${value}" is not a valid value for "${leaf.field}"`);
      }
      if (field.type === "boolean" && typeof value !== "boolean") {
        errors.push(`"${leaf.field}" is boolean — use true/false`);
      }
      return;
    }
  }
}

export function validateSpec(spec: ReportSpec): ValidationResult {
  const errors: string[] = [];
  const warnings: RunWarning[] = [];

  const source = getDataSource(spec.data_source);
  if (!source) {
    return { ok: false, errors: [`unknown data source "${spec.data_source}"`], warnings };
  }

  /* Metrics: exist, live on this source, dimensions allowed. */
  const metrics: MetricDef[] = [];
  for (const m of spec.measures) {
    const metric = getMetric(m.metric);
    if (!metric) {
      errors.push(`unknown metric "${m.metric}"`);
      continue;
    }
    if (metric.source !== spec.data_source) {
      errors.push(`metric "${m.metric}" belongs to data source "${metric.source}", not "${spec.data_source}"`);
      continue;
    }
    metrics.push(metric);
  }
  const seen = new Set<string>();
  for (const m of spec.measures) {
    const alias = m.alias ?? m.metric;
    if (seen.has(alias)) errors.push(`duplicate measure alias "${alias}"`);
    seen.add(alias);
  }

  /* Template metrics compile their own SQL and must stand alone. */
  if (metrics.some((m) => m.kind === "template")) {
    if (metrics.length > 1) errors.push("template metrics must be the report's only measure");
    if (spec.time_range.mode === "all_time") {
      errors.push("this metric needs a date range (cohorts have no all-time view)");
    }
  }

  /* Time-basis mixing: snapshot cannot share a report with event/cohort —
   * they answer different questions ("now" vs "during the period"). */
  const bases = new Set(metrics.map((m) => m.timeBasis));
  if (bases.has("snapshot") && bases.size > 1) {
    errors.push("snapshot metrics cannot be mixed with event/cohort metrics in one report");
  }
  const snapshotOnly = bases.size === 1 && bases.has("snapshot");
  if (snapshotOnly && spec.time_range.mode !== "all_time") {
    warnings.push({
      code: "snapshot_ignores_range",
      message: "These metrics describe 'right now' — the date range is ignored.",
    });
  }
  if (snapshotOnly && spec.comparison !== "none") {
    errors.push("snapshot metrics cannot use period comparison (history requires daily rollups)");
  }

  /* Dimensions. */
  const dimensionFields: NonNullable<ValidationResult["resolved"]>["dimensionFields"] = [];
  let datedDims = 0;
  for (const d of spec.dimensions) {
    const field = getField(source, d.field);
    if (!field) {
      errors.push(`unknown dimension "${d.field}"`);
      continue;
    }
    if (!field.dimension) {
      errors.push(`field "${d.field}" cannot be used as a dimension`);
      continue;
    }
    if (d.date_grain) {
      if (!field.timeDimension) {
        errors.push(`"${d.field}" is not a time field — date_grain does not apply`);
        continue;
      }
      datedDims += 1;
    } else if (field.timeDimension && field.type === "timestamp") {
      errors.push(`time field "${d.field}" needs a date_grain (day/week/month/quarter)`);
      continue;
    }
    if (snapshotOnly && field.timeDimension) {
      errors.push(
        `snapshot metrics have no history to bucket by "${d.field}" — daily rollups provide trend views`,
      );
      warnings.push({
        code: "history_requires_rollup",
        message: "Snapshot-over-time views come from the daily rollup tables, not live queries.",
      });
      continue;
    }
    for (const metric of metrics) {
      const allowed = metric.allowedDimensions ?? Object.keys(source.fields);
      const prohibited = metric.prohibitedDimensions ?? [];
      if (!allowed.includes(d.field) || prohibited.includes(d.field)) {
        errors.push(`dimension "${d.field}" is not allowed for metric "${metric.key}"`);
      }
    }
    dimensionFields.push({ field, dateGrain: d.date_grain });
  }
  if (datedDims > 1) errors.push("at most one dimension may carry a date_grain");

  /* Top-N / Other bucket needs exactly one categorical dimension. */
  const categoricalDims = dimensionFields.filter((d) => !d.dateGrain).length;
  if ((spec.top_n !== undefined || spec.include_other_bucket) && categoricalDims !== 1) {
    errors.push("top_n / include_other_bucket require exactly one non-date dimension");
  }

  /* Time range. */
  if (spec.time_range.mode === "relative" && !spec.time_range.relative_period) {
    errors.push("relative time_range needs relative_period");
  }
  if (spec.time_range.mode === "absolute") {
    if (!spec.time_range.start || !spec.time_range.end) {
      errors.push("absolute time_range needs start and end");
    } else if (spec.time_range.start > spec.time_range.end) {
      errors.push("time_range start is after end");
    }
  }
  if (spec.time_range.field) {
    const field = getField(source, spec.time_range.field);
    if (!field?.timeDimension) errors.push(`"${spec.time_range.field}" is not a time field`);
  }
  if (!snapshotOnly) {
    for (const metric of metrics) {
      if (metric.timeBasis !== "snapshot" && !metric.timeField && !spec.time_range.field) {
        errors.push(`metric "${metric.key}" has no time field — specify time_range.field`);
      }
    }
  }

  /* Filters. */
  if (spec.filters) {
    let tooDeep = false;
    const leaves = walkFilter(
      spec.filters,
      1,
      (leaf) => checkLeaf(source, leaf, errors),
      () => {
        tooDeep = true;
      },
    );
    if (tooDeep) errors.push(`filter tree deeper than ${MAX_FILTER_DEPTH} levels`);
    if (leaves > MAX_FILTER_LEAVES) errors.push(`more than ${MAX_FILTER_LEAVES} filter conditions`);
  }

  /* Sort keys: any measure alias or dimension key. */
  const sortable = new Set<string>([
    ...spec.measures.map((m) => m.alias ?? m.metric),
    ...spec.dimensions.map((d) => d.field),
  ]);
  for (const s of spec.sort ?? []) {
    if (!sortable.has(s.by)) errors.push(`sort key "${s.by}" is not a measure or dimension of this report`);
  }

  if (errors.length) return { ok: false, errors, warnings };
  return { ok: true, errors, warnings, resolved: { source, metrics, dimensionFields } };
}

/** Alert constraint, enforced at write time AND at sweep time: passive
 * metrics can never drive an alert. */
export function metricAlertable(key: string): { ok: boolean; reason?: string } {
  const metric = getMetric(key);
  if (!metric) return { ok: false, reason: `unknown metric "${key}"` };
  if (metric.passive || !metric.alertable) {
    return { ok: false, reason: `"${key}" is a passive diagnostic and cannot drive alerts` };
  }
  return { ok: true };
}
