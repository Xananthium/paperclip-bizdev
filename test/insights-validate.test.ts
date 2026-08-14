/** ReportSpec parsing + semantic validation — the accept/reject matrix. */
import { describe, expect, it } from "vitest";
import { parseReportSpec, type ReportSpecInput } from "../src/insights/spec";
import { validateSpec, metricAlertable } from "../src/insights/validate";

function spec(overrides: Partial<ReportSpecInput> = {}): ReportSpecInput {
  return {
    schema_version: 1,
    data_source: "emails",
    measures: [{ metric: "emails_sent" }],
    dimensions: [],
    time_range: { mode: "relative", relative_period: "last_30d" },
    ...overrides,
  };
}

function validate(overrides: Partial<ReportSpecInput> = {}) {
  const parsed = parseReportSpec(spec(overrides));
  if (!parsed.ok) throw new Error(`zod rejected fixture: ${parsed.issues.join("; ")}`);
  return validateSpec(parsed.spec);
}

describe("parseReportSpec (zod layer)", () => {
  it("accepts a minimal valid spec and applies defaults", () => {
    const parsed = parseReportSpec(spec());
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.spec.row_limit).toBe(100);
      expect(parsed.spec.comparison).toBe("none");
    }
  });
  it("rejects junk identifiers and oversized shapes", () => {
    expect(parseReportSpec(spec({ data_source: "emails; drop table" as never })).ok).toBe(false);
    expect(parseReportSpec(spec({ measures: [] })).ok).toBe(false);
    expect(
      parseReportSpec(spec({ measures: Array.from({ length: 9 }, () => ({ metric: "emails_sent" })) })).ok,
    ).toBe(false);
    expect(parseReportSpec(spec({ row_limit: 100_000 } as never)).ok).toBe(false);
  });
});

describe("validateSpec (semantic layer)", () => {
  it("accepts a well-formed event report with dimensions", () => {
    const r = validate({
      measures: [{ metric: "emails_sent" }, { metric: "unique_reply_rate" }],
      dimensions: [{ field: "state" }, { field: "sent_at", date_grain: "week" }],
    });
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.resolved?.metrics.map((m) => m.key)).toEqual(["emails_sent", "unique_reply_rate"]);
  });

  it("rejects a metric queried against the wrong source", () => {
    const r = validate({ data_source: "deals", measures: [{ metric: "emails_sent" }] });
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/belongs to data source "emails"/);
  });

  it("rejects unknown metrics, dimensions, and filter fields", () => {
    expect(validate({ measures: [{ metric: "made_up" }] }).ok).toBe(false);
    expect(validate({ dimensions: [{ field: "favorite_color" }] }).ok).toBe(false);
    const r = validate({ filters: { op: "eq", field: "nope", value: 1 } });
    expect(r.errors.join(" ")).toMatch(/unknown field "nope"/);
  });

  it("rejects snapshot metrics mixed with event metrics", () => {
    const r = validate({
      data_source: "leads",
      measures: [{ metric: "lead_count" }],
      dimensions: [{ field: "created_at", date_grain: "month" }],
    });
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/no history/);
    expect(r.warnings.some((w) => w.code === "history_requires_rollup")).toBe(true);
  });

  it("warns (not errors) when a snapshot report carries a date range", () => {
    const r = validate({
      data_source: "leads",
      measures: [{ metric: "qualified_lead_count" }],
      time_range: { mode: "relative", relative_period: "last_30d" },
    });
    expect(r.ok).toBe(true);
    expect(r.warnings.some((w) => w.code === "snapshot_ignores_range")).toBe(true);
  });

  it("rejects comparison on snapshot metrics", () => {
    const r = validate({
      data_source: "leads",
      measures: [{ metric: "lead_count" }],
      comparison: "previous_period",
      time_range: { mode: "all_time" },
    });
    expect(r.ok).toBe(false);
  });

  it("requires a date_grain on bare timestamp dimensions", () => {
    const r = validate({ dimensions: [{ field: "sent_at" }] });
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/date_grain/);
  });

  it("validates enum filter values against the schema unions", () => {
    const bad = validate({ filters: { op: "eq", field: "status", value: "zapped" } });
    expect(bad.errors.join(" ")).toMatch(/not a valid value/);
    const good = validate({ filters: { op: "eq", field: "status", value: "sent" } });
    expect(good.ok).toBe(true);
  });

  it("enforces top_n's single-categorical-dimension rule", () => {
    expect(validate({ top_n: 5 }).ok).toBe(false); // no dimension
    expect(validate({ top_n: 5, dimensions: [{ field: "state" }] }).ok).toBe(true);
  });

  it("rejects sort keys that aren't part of the report", () => {
    const r = validate({ sort: [{ by: "elsewhere", dir: "desc" }] });
    expect(r.ok).toBe(false);
  });

  it("rejects over-deep filter trees", () => {
    const deep = { op: "not" as const, child: { op: "not" as const, child: { op: "not" as const, child: { op: "not" as const, child: { op: "eq" as const, field: "status", value: "sent" } } } } };
    const r = validate({ filters: deep });
    expect(r.errors.join(" ")).toMatch(/deeper/);
  });
});

describe("metricAlertable", () => {
  it("refuses passive metrics and unknowns, allows real outcomes", () => {
    expect(metricAlertable("open_rate").ok).toBe(false);
    expect(metricAlertable("nope").ok).toBe(false);
    expect(metricAlertable("unique_reply_rate").ok).toBe(true);
  });
});
