/** Server-side helpers shared by the Insights pages: run a spec under the
 * tenant's context (never throwing — pages render failure states, never
 * empty charts), single-value extraction with comparison, and the
 * definitions panel data. */
import type { AuthContext } from "@/auth/session";
import { runReport } from "@/insights/run";
import type { ReportSpec, ReportSpecInput } from "@/insights/spec";
import { parseReportSpec } from "@/insights/spec";
import { getMetric } from "@/insights/metrics/catalog";
import type { MeasureValue, RunEnvelope } from "@/insights/types";

export type WidgetResult =
  | { ok: true; envelope: RunEnvelope }
  | { ok: false; error: string };

export async function runSpec(
  auth: AuthContext,
  input: Omit<ReportSpecInput, "schema_version">,
): Promise<WidgetResult> {
  const parsed = parseReportSpec({ schema_version: 1, ...input });
  if (!parsed.ok) return { ok: false, error: parsed.issues.join("; ") };
  try {
    const envelope = await runReport(parsed.spec, {
      tenantId: auth.tenant.id,
      tenantTimezone: auth.tenant.settings.timezone,
      minLeadScoreToDraft: auth.tenant.settings.minLeadScoreToDraft,
      timeoutMs: 10_000,
    });
    return { ok: true, envelope };
  } catch (err) {
    const validation = (err as { validation?: { errors: string[] } }).validation;
    if (validation) return { ok: false, error: validation.errors.join("; ") };
    if (/statement timeout/i.test(err instanceof Error ? err.message : "")) {
      return { ok: false, error: "The query timed out — try a narrower period." };
    }
    console.error("[insights] widget query failed:", err);
    return { ok: false, error: "This widget couldn't load." };
  }
}

/** First-row measure with the comparison value folded in for Stat tiles. */
export function statOf(result: WidgetResult, alias: string): MeasureValue | undefined {
  if (!result.ok) return undefined;
  const row = result.envelope.rows[0];
  if (!row) return { value: null };
  const measure = row.measures[alias];
  if (!measure) return { value: null };
  return { ...measure, comparisonValue: row.comparison?.[alias]?.value ?? null };
}

/** BarList rows from a one-dimension envelope. */
export function barsOf(
  result: WidgetResult,
  dimKey: string,
  alias: string,
): { label: string; value: number | null; detail?: string }[] {
  if (!result.ok) return [];
  return result.envelope.rows.map((r) => {
    const m = r.measures[alias];
    return {
      label: r.dims[dimKey] ?? "(none)",
      value: m?.value ?? null,
      detail:
        m?.numerator !== undefined && m?.denominator !== undefined
          ? `${m.numerator} of ${m.denominator}`
          : undefined,
    };
  });
}

/** Line-chart series from a dated-dimension envelope. */
export function seriesOf(
  result: WidgetResult,
  dimKey: string,
  aliases: string[],
): { labels: string[]; series: { alias: string; values: (number | null)[] }[] } {
  if (!result.ok) return { labels: [], series: aliases.map((a) => ({ alias: a, values: [] })) };
  const labels = result.envelope.rows.map((r) => r.dims[dimKey] ?? "");
  return {
    labels,
    series: aliases.map((alias) => ({
      alias,
      values: result.envelope.rows.map((r) => r.measures[alias]?.value ?? null),
    })),
  };
}

/** Definitions panel: the exact catalog descriptions for the metrics a page
 * used — the "every number is defined" promise, in place. */
export function definitionsFor(keys: string[]): { key: string; label: string; description: string }[] {
  return keys
    .map((key) => getMetric(key))
    .filter((m): m is NonNullable<typeof m> => Boolean(m))
    .map((m) => ({ key: m.key, label: m.label, description: m.description }));
}

export type { ReportSpec };
