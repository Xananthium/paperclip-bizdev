/** Golden-SQL suite: the compiler's output is proven with
 * PgDialect().sqlToQuery — pure, no database, per the vitest no-sockets
 * policy. The load-bearing assertions: (1) EVERY source's compiled query
 * carries the tenant parameter, (2) ratios emit num/den pairs, (3) Top-N
 * second pass collapses losers into __other__, (4) user literals travel as
 * bound parameters, never inline. */
import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { parseReportSpec, type ReportSpecInput } from "../src/insights/spec";
import { validateSpec } from "../src/insights/validate";
import { compileReport, type CompileContext } from "../src/insights/compile";
import { DATA_SOURCES } from "../src/insights/registry";
import { METRICS } from "../src/insights/metrics/catalog";
import { localDateRangeUtc } from "../src/insights/time";

const dialect = new PgDialect();
const TENANT_ID = "3a4b0f6e-92d3-4f2f-9a93-2b6a4f8b7c11";
const NY = "America/New_York";
const PERIOD = localDateRangeUtc("2026-07-01", "2026-07-31", NY);

function compile(input: Partial<ReportSpecInput>, ctx: Partial<CompileContext> = {}) {
  const parsed = parseReportSpec({
    schema_version: 1,
    data_source: "emails",
    measures: [{ metric: "emails_sent" }],
    dimensions: [],
    time_range: { mode: "relative", relative_period: "last_30d" },
    ...input,
  });
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  const validation = validateSpec(parsed.spec);
  if (!validation.ok || !validation.resolved) throw new Error(validation.errors.join("; "));
  const compiled = compileReport(parsed.spec, validation.resolved, {
    tenantId: TENANT_ID,
    timezone: NY,
    period: PERIOD,
    ...ctx,
  });
  return { compiled, toSql: (q = compiled.query) => dialect.sqlToQuery(q) };
}

/** A minimal valid spec for each data source, for the tenant sweep. */
const MINIMAL_SPEC_BY_SOURCE: Record<string, ReportSpecInput> = {
  emails: { schema_version: 1, data_source: "emails", measures: [{ metric: "emails_sent" }], time_range: { mode: "relative", relative_period: "last_30d" } },
  email_events: { schema_version: 1, data_source: "email_events", measures: [{ metric: "bounce_rate" }], time_range: { mode: "relative", relative_period: "last_30d" } },
  suppressions: { schema_version: 1, data_source: "suppressions", measures: [{ metric: "suppression_adds" }], time_range: { mode: "relative", relative_period: "last_30d" } },
  leads: { schema_version: 1, data_source: "leads", measures: [{ metric: "lead_count" }], time_range: { mode: "all_time" } },
  accounts: { schema_version: 1, data_source: "accounts", measures: [{ metric: "account_count" }], time_range: { mode: "all_time" } },
  contacts: { schema_version: 1, data_source: "contacts", measures: [], time_range: { mode: "all_time" } },
  signals: { schema_version: 1, data_source: "signals", measures: [{ metric: "signals_detected" }], time_range: { mode: "relative", relative_period: "last_30d" } },
  deals: { schema_version: 1, data_source: "deals", measures: [{ metric: "deals_created" }], time_range: { mode: "relative", relative_period: "last_30d" } },
  deal_stage_history: { schema_version: 1, data_source: "deal_stage_history", measures: [{ metric: "stage_entries" }], time_range: { mode: "relative", relative_period: "last_30d" } },
  deal_collections: { schema_version: 1, data_source: "deal_collections", measures: [{ metric: "collections_total" }], time_range: { mode: "relative", relative_period: "last_30d" } },
  ai_usage: { schema_version: 1, data_source: "ai_usage", measures: [{ metric: "ai_requests" }], time_range: { mode: "relative", relative_period: "last_30d" } },
};

describe("tenant isolation — every source", () => {
  for (const [sourceKey] of Object.entries(DATA_SOURCES)) {
    it(`${sourceKey}: compiled SQL binds the tenant id`, () => {
      const specInput = MINIMAL_SPEC_BY_SOURCE[sourceKey];
      expect(specInput, `no minimal spec fixture for ${sourceKey}`).toBeDefined();
      if (specInput.measures.length === 0) {
        // contacts has no launch metric — compile a raw count via another
        // source is impossible; assert its predicate directly instead.
        const q = dialect.sqlToQuery(DATA_SOURCES[sourceKey].tenantPredicate(TENANT_ID));
        expect(q.params).toContain(TENANT_ID);
        return;
      }
      const { toSql } = compile(specInput);
      const q = toSql();
      expect(q.params).toContain(TENANT_ID);
      expect(q.sql).toMatch(/"tenant_id" = \$/);
    });
  }
});

describe("compiled SQL shapes", () => {
  it("weekly reply-rate by state: buckets, joins, num/den pair, group by", () => {
    const { toSql } = compile({
      measures: [{ metric: "unique_reply_rate" }],
      dimensions: [{ field: "state" }, { field: "sent_at", date_grain: "week" }],
    });
    const q = toSql();
    expect(q.sql).toContain("date_trunc('week'");
    expect(q.sql).toContain("at time zone");
    expect(q.sql).toContain(`"unique_reply_rate__num"`);
    expect(q.sql).toContain(`"unique_reply_rate__den"`);
    expect(q.sql).toContain("count(distinct");
    expect(q.sql).toContain("left join");
    expect(q.sql).toContain("group by");
    // The tenant id and the timezone both travel as params.
    expect(q.params).toContain(TENANT_ID);
    expect(q.params).toContain(NY);
  });

  it("sargable range: the shared time field ranges in the WHERE, as params", () => {
    const { toSql } = compile({ measures: [{ metric: "emails_sent" }] });
    const q = toSql();
    expect(q.sql).toMatch(/"sent_at" >= \$/);
    expect(q.sql).toMatch(/"sent_at" < \$/);
    expect(q.params).toContain(PERIOD.startUtc.toISOString());
    expect(q.params).toContain(PERIOD.endUtc.toISOString());
  });

  it("mixed time fields fall back to per-measure FILTER predicates", () => {
    const { toSql } = compile({
      measures: [{ metric: "emails_sent" }, { metric: "emails_drafted" }],
    });
    const q = toSql();
    // Neither field can range globally; both appear inside filter clauses.
    const filterCount = (q.sql.match(/filter \(where/g) ?? []).length;
    expect(filterCount).toBeGreaterThanOrEqual(2);
  });

  it("user filter literals are bound parameters, never inlined", () => {
    const { toSql } = compile({
      filters: {
        op: "and",
        children: [
          { op: "eq", field: "state", value: "PA'; drop table schools;--" },
          { op: "in", field: "status", values: ["sent", "failed"] },
        ],
      },
    });
    const q = toSql();
    expect(q.sql).not.toContain("drop table");
    expect(q.params).toContain("PA'; drop table schools;--");
    expect(q.sql).toMatch(/in \(\$\d+, \$\d+\)/);
  });

  it("snapshot metrics compile without any time predicate", () => {
    const { toSql } = compile(
      { data_source: "leads", measures: [{ metric: "lead_count" }], time_range: { mode: "all_time" } },
      { period: null },
    );
    const q = toSql();
    expect(q.sql).not.toContain(">=");
    expect(q.sql).toMatch(/count\(\*\)/);
  });

  it("signals source always carries the visibility rule", () => {
    const { toSql } = compile({
      data_source: "signals",
      measures: [{ metric: "signals_detected" }],
    });
    const q = toSql();
    expect(q.sql).toContain(`"invalidated_at" is null`);
    expect(q.sql).toContain(`"expires_at"`);
  });

  it("qualified_lead_count folds in the tenant's draft threshold", () => {
    const { toSql } = compile(
      { data_source: "leads", measures: [{ metric: "qualified_lead_count" }], time_range: { mode: "all_time" } },
      { period: null, minLeadScore: 42 },
    );
    const q = toSql();
    expect(q.sql).toMatch(/"score" >= \$/);
    expect(q.params).toContain(42);
  });

  it("Top-N: first pass ranks keys, second pass folds losers into __other__", () => {
    const { compiled } = compile({
      measures: [{ metric: "emails_sent" }],
      dimensions: [{ field: "state" }],
      top_n: 5,
      include_other_bucket: true,
    });
    expect(compiled.topKeysQuery).toBeDefined();
    const pass1 = dialect.sqlToQuery(compiled.topKeysQuery!);
    expect(pass1.sql).toContain("limit");
    expect(pass1.params).toContain(5);

    const { compiled: second } = compile(
      {
        measures: [{ metric: "emails_sent" }],
        dimensions: [{ field: "state" }],
        top_n: 5,
        include_other_bucket: true,
      },
      { topKeys: ["PA", "IL"] },
    );
    const pass2 = dialect.sqlToQuery(second.query);
    expect(pass2.sql).toContain("case when");
    // The Other label and the winning keys all travel as bound params.
    expect(pass2.params).toContain("__other__");
    expect(pass2.params).toContain("PA");
    expect(pass2.params).toContain("IL");
    expect(second.topKeysQuery).toBeUndefined();
  });

  it("row_limit requests one extra row for truncation detection", () => {
    const { toSql } = compile({ row_limit: 50 });
    expect(toSql().params).toContain(51);
  });

  it("template metrics refuse the generic path", () => {
    expect(() =>
      compile({
        data_source: "deal_stage_history",
        measures: [{ metric: "stage_conversion" }],
      }),
    ).toThrow(/template/);
  });
});

describe("catalog ↔ compiler integration", () => {
  it("every non-template metric compiles against its own source", () => {
    for (const metric of Object.values(METRICS)) {
      if (metric.kind === "template") continue;
      const snapshot = metric.timeBasis === "snapshot";
      const { toSql } = compile(
        {
          data_source: metric.source,
          measures: [{ metric: metric.key }],
          time_range: snapshot ? { mode: "all_time" } : { mode: "relative", relative_period: "last_30d" },
        },
        { period: snapshot ? null : PERIOD },
      );
      const q = toSql();
      expect(q.sql.length, metric.key).toBeGreaterThan(20);
      expect(q.params, metric.key).toContain(TENANT_ID);
    }
  });
});
