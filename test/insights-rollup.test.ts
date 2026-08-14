/** Rollup path: the chooseRollup decision table, the rollup SQL shape, the
 * stage_conversion template SQL, and the chain's scheduling primitives. */
import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { parseReportSpec, type ReportSpecInput } from "../src/insights/spec";
import { validateSpec } from "../src/insights/validate";
import { chooseRollup, buildRollupQuery } from "../src/insights/choose-source";
import { buildStageConversion } from "../src/insights/metrics/templates";
import { localDateRangeUtc } from "../src/insights/time";
import { nextRollupRun, rollupDedupeKey } from "../src/pipeline/steps/insights-rollup";

const dialect = new PgDialect();
const TENANT_ID = "3a4b0f6e-92d3-4f2f-9a93-2b6a4f8b7c11";
const NY = "America/New_York";
const PERIOD = localDateRangeUtc("2026-07-01", "2026-07-31", NY);

function resolve(input: Partial<ReportSpecInput>) {
  const parsed = parseReportSpec({
    schema_version: 1,
    data_source: "emails",
    measures: [{ metric: "emails_sent" }],
    time_range: { mode: "relative", relative_period: "last_30d" },
    ...input,
  });
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  const validation = validateSpec(parsed.spec);
  if (!validation.ok || !validation.resolved) throw new Error(validation.errors.join("; "));
  return { spec: parsed.spec, metrics: validation.resolved.metrics };
}

describe("chooseRollup decision table", () => {
  it("accepts mapped email metrics with a day bucket and no filters", () => {
    const { spec, metrics } = resolve({
      measures: [{ metric: "emails_sent" }, { metric: "unique_reply_rate" }],
      dimensions: [{ field: "sent_at", date_grain: "week" }],
    });
    expect(chooseRollup(spec, metrics)).toBe(true);
  });
  it("falls back to live when the window includes today (rollups end yesterday)", () => {
    const { spec, metrics } = resolve({
      measures: [{ metric: "emails_sent" }],
      dimensions: [{ field: "sent_at", date_grain: "day" }],
    });
    expect(
      chooseRollup(spec, metrics, { todayLocal: "2026-08-14", periodEndDate: "2026-08-14" }),
    ).toBe(false);
    expect(
      chooseRollup(spec, metrics, { todayLocal: "2026-08-14", periodEndDate: "2026-08-13" }),
    ).toBe(true);
  });
  it("falls back to live on filters", () => {
    const { spec, metrics } = resolve({ filters: { op: "eq", field: "status", value: "sent" } });
    expect(chooseRollup(spec, metrics)).toBe(false);
  });
  it("falls back to live on categorical dimensions", () => {
    const { spec, metrics } = resolve({ dimensions: [{ field: "state" }] });
    expect(chooseRollup(spec, metrics)).toBe(false);
  });
  it("falls back to live on unmapped metrics", () => {
    const { spec, metrics } = resolve({ measures: [{ metric: "emails_drafted" }] });
    expect(chooseRollup(spec, metrics)).toBe(false);
  });
  it("falls back to live on top_n and all_time", () => {
    const a = resolve({ dimensions: [{ field: "sent_at", date_grain: "day" }] });
    expect(chooseRollup({ ...a.spec, top_n: 5 }, a.metrics)).toBe(false);
    expect(chooseRollup({ ...a.spec, time_range: { mode: "all_time" } }, a.metrics)).toBe(false);
  });
});

describe("buildRollupQuery", () => {
  it("sums mapped columns grouped by the bucket, tenant + range as params", () => {
    const { spec, metrics } = resolve({
      measures: [{ metric: "emails_sent" }, { metric: "unique_reply_rate" }],
      dimensions: [{ field: "sent_at", date_grain: "week" }],
    });
    const { query, dimensionAliases } = buildRollupQuery(spec, metrics, {
      tenantId: TENANT_ID,
      period: PERIOD,
    });
    const q = dialect.sqlToQuery(query);
    expect(dimensionAliases).toEqual(["d0"]);
    expect(q.sql).toContain("insights_email_daily");
    expect(q.sql).toContain(`"unique_reply_rate__num"`);
    expect(q.sql).toContain(`"unique_reply_rate__den"`);
    expect(q.sql).toContain("date_trunc('week'");
    expect(q.params).toContain(TENANT_ID);
    expect(q.params).toContain("2026-07-01");
    expect(q.params).toContain("2026-07-31");
  });
});

describe("stage_conversion template", () => {
  it("builds the unbounded-lookahead cohort with dims and params", () => {
    const parsed = parseReportSpec({
      schema_version: 1,
      data_source: "deal_stage_history",
      measures: [{ metric: "stage_conversion" }],
      dimensions: [{ field: "to_stage" }],
      time_range: { mode: "relative", relative_period: "last_90d" },
    });
    if (!parsed.ok) throw new Error(parsed.issues.join("; "));
    expect(validateSpec(parsed.spec).ok).toBe(true);
    const { query, dimensionAliases } = buildStageConversion(parsed.spec, {
      tenantId: TENANT_ID,
      timezone: NY,
      period: PERIOD,
    });
    const q = dialect.sqlToQuery(query);
    expect(dimensionAliases).toEqual(["d0"]);
    expect(q.sql).toContain("exists");
    expect(q.sql).toContain("filter (where e.advanced)");
    expect(q.sql).toContain(`"stage_conversion__num"`);
    expect(q.params).toContain(TENANT_ID);
  });

  it("validate refuses template metrics mixed with others or all_time", () => {
    const mixed = parseReportSpec({
      schema_version: 1,
      data_source: "deal_stage_history",
      measures: [{ metric: "stage_conversion" }, { metric: "stage_entries" }],
      time_range: { mode: "relative", relative_period: "last_30d" },
    });
    if (!mixed.ok) throw new Error("fixture");
    expect(validateSpec(mixed.spec).ok).toBe(false);

    const allTime = parseReportSpec({
      schema_version: 1,
      data_source: "deal_stage_history",
      measures: [{ metric: "stage_conversion" }],
      time_range: { mode: "all_time" },
    });
    if (!allTime.ok) throw new Error("fixture");
    expect(validateSpec(allTime.spec).ok).toBe(false);
  });
});

describe("rollup chain primitives", () => {
  it("dedupe key embeds the tenant id (jobs_dedupe_ux is global)", () => {
    const slot = new Date("2026-08-15T04:30:00Z");
    const key = rollupDedupeKey(TENANT_ID, slot, NY);
    expect(key).toBe(`insights-rollup:${TENANT_ID}:2026-08-15`);
  });
  it("nextRollupRun lands at 00:30 local, strictly after the anchor", () => {
    // 2026-08-14T18:00Z = 2:00 PM in NY → next run is 00:30 Aug 15 local
    // (04:30 UTC in EDT).
    const next = nextRollupRun(new Date("2026-08-14T18:00:00Z"), NY);
    expect(next.toISOString()).toBe("2026-08-15T04:30:00.000Z");
    // Anchored exactly at a slot, the successor is the NEXT day.
    const after = nextRollupRun(next, NY);
    expect(after.toISOString()).toBe("2026-08-16T04:30:00.000Z");
  });
});
