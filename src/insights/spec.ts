/** ReportSpec v1 — the declarative report definition users author (via the
 * builder UI or the AI assistant). Everything here is *selection*, never
 * SQL: field and metric identifiers must resolve against the catalog
 * (validate.ts), and literal values always become bound parameters.
 *
 * schema_version is a literal; a future v2 becomes a discriminated union
 * with an explicit migrateSpec() — stored specs are immutable and migrate
 * at read time. */
import { z } from "zod";
import type { FilterNode } from "./types";
import { RELATIVE_PERIODS } from "./time";

const ident = z.string().regex(/^[a-z][a-z0-9_.]{0,40}$/);

const scalar = z.union([z.string().max(200), z.number().finite(), z.boolean()]);

export const filterNodeSchema: z.ZodType<FilterNode> = z.lazy(() =>
  z.union([
    z.object({ op: z.enum(["and", "or"]), children: z.array(filterNodeSchema).min(1).max(10) }),
    z.object({ op: z.literal("not"), child: filterNodeSchema }),
    z.object({
      op: z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "contains", "is_null", "not_null"]),
      field: ident,
      value: scalar.optional(),
    }),
    z.object({
      op: z.enum(["in", "not_in"]),
      field: ident,
      values: z.array(scalar).min(1).max(50),
    }),
  ]),
);

export const reportSpecV1 = z.object({
  schema_version: z.literal(1),
  data_source: ident,
  measures: z
    .array(z.object({ metric: ident, alias: ident.optional() }))
    .min(1)
    .max(8),
  dimensions: z
    .array(
      z.object({
        field: ident,
        date_grain: z.enum(["day", "week", "month", "quarter"]).optional(),
      }),
    )
    .max(3)
    .default([]),
  time_range: z.object({
    /** Defaults to each metric's own timeField. */
    field: ident.optional(),
    mode: z.enum(["relative", "absolute", "all_time"]),
    relative_period: z.enum(RELATIVE_PERIODS as [string, ...string[]]).optional(),
    /** Absolute mode: inclusive local dates. */
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    /** Defaults to the tenant timezone. */
    timezone: z.string().max(64).optional(),
  }),
  comparison: z.enum(["none", "previous_period", "previous_year"]).default("none"),
  filters: filterNodeSchema.optional(),
  sort: z
    .array(z.object({ by: ident, dir: z.enum(["asc", "desc"]) }))
    .max(3)
    .optional(),
  row_limit: z.number().int().min(1).max(1000).default(100),
  top_n: z.number().int().min(1).max(50).optional(),
  include_other_bucket: z.boolean().default(false),
});

export type ReportSpec = z.infer<typeof reportSpecV1>;
export type ReportSpecInput = z.input<typeof reportSpecV1>;

/** Parse unknown JSON into a spec (zod layer only — semantic checks against
 * the catalog live in validate.ts). */
export function parseReportSpec(
  raw: unknown,
): { ok: true; spec: ReportSpec } | { ok: false; issues: string[] } {
  const parsed = reportSpecV1.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((i) => `${i.path.join(".") || "spec"}: ${i.message}`),
    };
  }
  return { ok: true, spec: parsed.data };
}
