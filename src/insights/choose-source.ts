/** Rollup preference: when a spec can be answered entirely from
 * insights_email_daily, answer it there — summed integers over a few
 * hundred rows instead of scanning the emails table. The decision is
 * conservative: ANY doubt (filters, categorical dims, a metric without a
 * mapping, mixed tables) falls back to live, and the envelope reports which
 * path ran so a discrepancy is debuggable.
 *
 * Timezone honesty: rollup days are tenant-local labels. The nightly chain
 * rewrites the trailing 35 days with the CURRENT tenant timezone, so after
 * a tz change older labels drift by up to a day — the envelope's
 * `source: "rollup:…"` marker plus the recompute window keep that bounded
 * and diagnosable. */
import { sql, type SQL } from "drizzle-orm";
import { insightsEmailDaily } from "@/db/schema";
import type { ReportSpec } from "./spec";
import type { MetricDef } from "./types";
import type { ResolvedPeriod } from "./time";

const ROLLUP_COLUMNS: Record<string, SQL> = {
  sends: sql`${insightsEmailDaily.sends}`,
  first_touches: sql`${insightsEmailDaily.firstTouches}`,
  unique_contacts: sql`${insightsEmailDaily.uniqueContacts}`,
  unique_accounts: sql`${insightsEmailDaily.uniqueAccounts}`,
  opens: sql`${insightsEmailDaily.opens}`,
  replies: sql`${insightsEmailDaily.replies}`,
  positive_replies: sql`${insightsEmailDaily.positiveReplies}`,
  opt_outs: sql`${insightsEmailDaily.optOuts}`,
  bounces: sql`${insightsEmailDaily.bounces}`,
  suppression_adds: sql`${insightsEmailDaily.suppressionAdds}`,
};

export function chooseRollup(
  spec: ReportSpec,
  metrics: MetricDef[],
  opts?: {
    /** Local calendar date of "today" for the tenant. */
    todayLocal?: string;
    /** Inclusive local end date of the resolved period. */
    periodEndDate?: string;
  },
): boolean {
  if (spec.filters || spec.top_n !== undefined || spec.include_other_bucket) return false;
  if (spec.time_range.mode === "all_time") return false;
  // Rollups are complete only through YESTERDAY (the nightly chain). A
  // window that includes today would silently undercount today's activity,
  // so rolling "last 30 days" views stay live+exact; rollups accelerate the
  // fully-settled historical periods (last full month, absolute past
  // ranges) — exactly the heavy ones.
  if (opts?.todayLocal && opts?.periodEndDate && opts.periodEndDate >= opts.todayLocal) return false;
  // Every metric maps into the SAME rollup table (email daily only in v1).
  for (const m of metrics) {
    if (m.timeBasis === "snapshot" || m.kind === "template") return false;
    if (m.rollup?.table !== "insights_email_daily") return false;
    if (!ROLLUP_COLUMNS[m.rollup.numeratorCol]) return false;
    if (m.rollup.denominatorCol && !ROLLUP_COLUMNS[m.rollup.denominatorCol]) return false;
  }
  // Dimensions: at most ONE, and it must be a date grain (the rollup has no
  // categorical columns).
  if (spec.dimensions.length > 1) return false;
  if (spec.dimensions.length === 1 && !spec.dimensions[0].date_grain) return false;
  // A custom time field can't map onto the day column.
  if (spec.time_range.field) return false;
  return true;
}

/** Grouped sum over the rollup, same aliases as the live compiler so the
 * runner's row processing is identical. */
export function buildRollupQuery(
  spec: ReportSpec,
  metrics: MetricDef[],
  ctx: { tenantId: string; period: ResolvedPeriod },
): { query: SQL; dimensionAliases: string[] } {
  const dim = spec.dimensions[0];
  const selects: SQL[] = [];
  const dimensionAliases: string[] = [];
  let bucket: SQL | null = null;
  if (dim?.date_grain) {
    bucket =
      dim.date_grain === "day"
        ? sql`${insightsEmailDaily.day}`
        : sql`date_trunc(${sql.raw(`'${dim.date_grain}'`)}, (${insightsEmailDaily.day})::date::timestamp)::date::text`;
    selects.push(sql`${bucket} as "d0"`);
    dimensionAliases.push("d0");
  }
  metrics.forEach((m, i) => {
    const alias = spec.measures[i].alias ?? spec.measures[i].metric;
    const num = ROLLUP_COLUMNS[m.rollup!.numeratorCol];
    if (m.rollup!.denominatorCol) {
      const den = ROLLUP_COLUMNS[m.rollup!.denominatorCol];
      selects.push(sql`coalesce(sum(${num}), 0)::int as ${sql.raw(`"${alias}__num"`)}`);
      selects.push(sql`coalesce(sum(${den}), 0)::int as ${sql.raw(`"${alias}__den"`)}`);
    } else {
      selects.push(sql`coalesce(sum(${num}), 0)::int as ${sql.raw(`"${alias}"`)}`);
    }
  });

  let query = sql`select ${sql.join(selects, sql`, `)} from ${insightsEmailDaily} where ${insightsEmailDaily.tenantId} = ${ctx.tenantId} and ${insightsEmailDaily.day} >= ${ctx.period.startDate} and ${insightsEmailDaily.day} <= ${ctx.period.endDate}`;
  if (bucket) {
    query = query.append(sql` group by ${bucket} order by ${bucket} asc`);
  }
  query = query.append(sql` limit ${spec.row_limit + 1}`);
  return { query, dimensionAliases };
}
