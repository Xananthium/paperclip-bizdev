/** The Insights feature gate for API routes. 404 (not 403) when the tenant
 * lacks the feature — matching the app's notFound() page-gating style, so
 * an unentitled tenant can't even enumerate that the surface exists. */
import { NextResponse } from "next/server";
import type { AuthContext } from "@/auth/session";
import { insightsEnabled } from "@/entitlements";

export function requireInsights(auth: AuthContext): NextResponse | null {
  if (!insightsEnabled(auth.tenant.settings)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return null;
}

/** Serializable catalog views (exprs and tables stripped) for the builder
 * UI and the AI assistant. */
import { DATA_SOURCES } from "./registry";
import { METRICS } from "./metrics/catalog";

export function serializeCatalog() {
  return {
    dataSources: Object.values(DATA_SOURCES).map((s) => ({
      key: s.key,
      label: s.label,
      fields: Object.values(s.fields).map((f) => ({
        key: f.key,
        label: f.label,
        type: f.type,
        enumValues: f.enumValues ?? null,
        dimension: f.dimension,
        filterable: f.filterable,
        timeDimension: f.timeDimension ?? false,
      })),
    })),
    metrics: Object.values(METRICS).map((m) => ({
      key: m.key,
      version: m.version,
      label: m.label,
      description: m.description,
      source: m.source,
      grain: m.grain,
      timeBasis: m.timeBasis,
      timeField: m.timeField ?? null,
      format: m.format,
      directionality: m.directionality,
      passive: m.passive,
      alertable: m.alertable,
      maturityDays: m.maturityDays ?? null,
      certified: m.certified ?? false,
      hasDenominator: Boolean(m.denominator),
      allowedDimensions: m.allowedDimensions ?? null,
    })),
  };
}
