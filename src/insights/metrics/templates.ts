/** Template metrics — hand-written parameterized SQL for shapes the generic
 * compiler deliberately does not generalize to (window functions,
 * unbounded-lookahead cohorts). Same input discipline as the compiler:
 * tenant id from auth context, user literals as bound params, dimensions
 * restricted by the metric's allowedDimensions list. */
import { sql, type SQL } from "drizzle-orm";
import { dealStageHistory } from "@/db/schema";
import type { ReportSpec } from "../spec";
import type { ResolvedPeriod } from "../time";

export interface TemplateResult {
  query: SQL;
  dimensionAliases: string[];
}

/** stage_conversion: of stage entries in the period, the share whose deal
 * subsequently recorded ANY later transition — lookahead is unbounded (a
 * deal advancing after the period still counts), which is why this is a
 * cohort metric with a maturity warning. */
export function buildStageConversion(
  spec: ReportSpec,
  ctx: { tenantId: string; timezone: string; period: ResolvedPeriod },
): TemplateResult {
  const alias = spec.measures[0].alias ?? spec.measures[0].metric;
  const dimensionAliases: string[] = [];
  const dimSelects: SQL[] = [];
  const dimExprs: SQL[] = [];

  spec.dimensions.forEach((d, i) => {
    const a = `d${i}`;
    let expr: SQL;
    if (d.field === "from_stage") expr = sql`e.from_stage`;
    else if (d.field === "to_stage") expr = sql`e.to_stage`;
    else if (d.field === "created_at" && d.date_grain) {
      expr = sql`date_trunc(${sql.raw(`'${d.date_grain}'`)}, e.created_at at time zone ${ctx.timezone})::date::text`;
    } else {
      throw new Error(`stage_conversion does not support dimension "${d.field}"`);
    }
    dimExprs.push(expr);
    dimSelects.push(sql`${expr} as ${sql.raw(`"${a}"`)}`);
    dimensionAliases.push(a);
  });

  const num = sql`(count(*) filter (where e.advanced))::int as ${sql.raw(`"${alias}__num"`)}`;
  const den = sql`count(*)::int as ${sql.raw(`"${alias}__den"`)}`;

  let query = sql`with e as (
    select h.from_stage, h.to_stage, h.created_at,
      exists (
        select 1 from ${dealStageHistory} h2
        where h2.deal_id = h.deal_id and h2.created_at > h.created_at
      ) as advanced
    from ${dealStageHistory} h
    where h.tenant_id = ${ctx.tenantId}
      and h.created_at >= ${ctx.period.startUtc.toISOString()}
      and h.created_at < ${ctx.period.endUtc.toISOString()}
      and h.to_stage not in ('closed_won', 'closed_lost')
  )
  select ${sql.join([...dimSelects, num, den], sql`, `)} from e`;
  if (dimExprs.length) {
    query = query.append(sql` group by ${sql.join(dimExprs, sql`, `)} order by ${sql.join(dimExprs, sql`, `)}`);
  }
  query = query.append(sql` limit ${spec.row_limit + 1}`);
  return { query, dimensionAliases };
}
