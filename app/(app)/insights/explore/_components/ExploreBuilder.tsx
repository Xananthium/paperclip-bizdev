"use client";
/** The self-service report builder: pick a data source, certified measures,
 * dimensions, time basis, filters, comparison — validate and preview live,
 * then save (a new report, or a new immutable version of an existing one).
 * Driven entirely by the serialized catalog; validation messages come
 * verbatim from the server so the browser can never out-argue the engine. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { EnvelopeTable, EnvelopeWarnings } from "../../_components/EnvelopeTable";
import type { RunEnvelope } from "@/insights/types";

interface CatalogField {
  key: string;
  label: string;
  type: string;
  enumValues: string[] | null;
  dimension: boolean;
  filterable: boolean;
  timeDimension: boolean;
}
interface CatalogSource {
  key: string;
  label: string;
  fields: CatalogField[];
}
interface CatalogMetric {
  key: string;
  label: string;
  description: string;
  source: string;
  passive: boolean;
  certified: boolean;
  timeBasis: string;
  format: string;
}
interface Catalog {
  dataSources: CatalogSource[];
  metrics: CatalogMetric[];
}

interface FilterRow {
  field: string;
  op: string;
  value: string;
}

const RELATIVE_PERIODS = [
  ["last_7d", "Last 7 days"],
  ["last_14d", "Last 14 days"],
  ["last_30d", "Last 30 days"],
  ["last_90d", "Last 90 days"],
  ["last_full_week", "Last full week"],
  ["last_full_month", "Last full month"],
  ["mtd", "Month to date"],
  ["qtd", "Quarter to date"],
  ["ytd", "Year to date"],
] as const;

const GRAINS = ["day", "week", "month", "quarter"] as const;
const FILTER_OPS = ["eq", "neq", "contains", "gt", "gte", "lt", "lte", "is_null", "not_null"] as const;

export function ExploreBuilder({
  editReportId,
  initialSpec,
  initialName,
}: {
  editReportId?: string;
  initialSpec?: Record<string, unknown>;
  initialName?: string;
}) {
  const router = useRouter();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const init = (initialSpec ?? {}) as {
    data_source?: string;
    measures?: { metric: string }[];
    dimensions?: { field: string; date_grain?: string }[];
    time_range?: { mode?: string; relative_period?: string; start?: string; end?: string };
    comparison?: string;
    filters?: { op: string; children?: { op: string; field: string; value?: unknown }[] };
    row_limit?: number;
  };

  const [sourceKey, setSourceKey] = useState(init.data_source ?? "emails");
  const [metricKeys, setMetricKeys] = useState<string[]>(init.measures?.map((m) => m.metric) ?? ["emails_sent"]);
  const catDim = init.dimensions?.find((d) => !d.date_grain);
  const dateDim = init.dimensions?.find((d) => d.date_grain);
  const [categoricalDim, setCategoricalDim] = useState<string>(catDim?.field ?? "");
  const [dateGrainField, setDateGrainField] = useState<string>(dateDim?.field ?? "");
  const [dateGrain, setDateGrain] = useState<string>(dateDim?.date_grain ?? "week");
  const [rangeMode, setRangeMode] = useState<string>(init.time_range?.mode ?? "relative");
  const [relativePeriod, setRelativePeriod] = useState<string>(init.time_range?.relative_period ?? "last_30d");
  const [absStart, setAbsStart] = useState<string>(init.time_range?.start ?? "");
  const [absEnd, setAbsEnd] = useState<string>(init.time_range?.end ?? "");
  const [comparison, setComparison] = useState<string>(init.comparison ?? "none");
  const [filters, setFilters] = useState<FilterRow[]>(
    init.filters?.children
      ?.filter((c) => "field" in c)
      .map((c) => ({ field: c.field, op: c.op, value: String(c.value ?? "") })) ?? [],
  );
  const [rowLimit, setRowLimit] = useState<number>(init.row_limit ?? 100);
  const [name, setName] = useState(initialName ?? "");

  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [envelope, setEnvelope] = useState<RunEnvelope | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [askBusy, setAskBusy] = useState(false);
  const [interpretation, setInterpretation] = useState<string | null>(null);

  /** Load a (validated) spec into the builder controls. */
  function applySpec(spec: Record<string, unknown>) {
    const s = spec as typeof init;
    if (s.data_source) setSourceKey(s.data_source);
    setMetricKeys(s.measures?.map((m) => m.metric) ?? []);
    const cat = s.dimensions?.find((d) => !d.date_grain);
    const dated = s.dimensions?.find((d) => d.date_grain);
    setCategoricalDim(cat?.field ?? "");
    setDateGrainField(dated?.field ?? "");
    setDateGrain(dated?.date_grain ?? "week");
    setRangeMode(s.time_range?.mode ?? "relative");
    setRelativePeriod(s.time_range?.relative_period ?? "last_30d");
    setAbsStart(s.time_range?.start ?? "");
    setAbsEnd(s.time_range?.end ?? "");
    setComparison(s.comparison ?? "none");
    setFilters(
      s.filters?.children
        ?.filter((c) => "field" in c)
        .map((c) => ({ field: c.field, op: c.op, value: String(c.value ?? "") })) ?? [],
    );
    setEnvelope(null);
  }

  async function ask() {
    if (question.trim().length < 5) return;
    setAskBusy(true);
    setErrors([]);
    setInterpretation(null);
    try {
      const res = await fetch("/api/insights/assistant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: question.trim() }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) {
        setErrors(body.errors ?? ["The assistant couldn't build that report."]);
      } else {
        applySpec(body.spec);
        setInterpretation(body.interpretation ?? null);
      }
    } catch {
      setErrors(["The assistant request failed — check your connection."]);
    } finally {
      setAskBusy(false);
    }
  }

  useEffect(() => {
    fetch("/api/insights/catalog")
      .then((r) => r.json())
      .then(setCatalog)
      .catch(() => setErrors(["Couldn't load the catalog — reload the page."]));
  }, []);

  const source = useMemo(
    () => catalog?.dataSources.find((s) => s.key === sourceKey) ?? null,
    [catalog, sourceKey],
  );
  const sourceMetrics = useMemo(
    () => catalog?.metrics.filter((m) => m.source === sourceKey) ?? [],
    [catalog, sourceKey],
  );
  const dimensionFields = source?.fields.filter((f) => f.dimension && !f.timeDimension) ?? [];
  const timeFields = source?.fields.filter((f) => f.timeDimension) ?? [];
  const filterFields = source?.fields.filter((f) => f.filterable) ?? [];

  const buildSpec = useCallback((): Record<string, unknown> => {
    const dimensions: Record<string, unknown>[] = [];
    if (categoricalDim) dimensions.push({ field: categoricalDim });
    if (dateGrainField) dimensions.push({ field: dateGrainField, date_grain: dateGrain });
    const filterChildren = filters
      .filter((f) => f.field && f.op)
      .map((f) => {
        const field = filterFields.find((x) => x.key === f.field);
        const needsValue = !["is_null", "not_null"].includes(f.op);
        let value: unknown = f.value;
        if (field?.type === "number") value = Number(f.value);
        if (field?.type === "boolean") value = f.value === "true";
        return needsValue ? { op: f.op, field: f.field, value } : { op: f.op, field: f.field };
      });
    return {
      schema_version: 1,
      data_source: sourceKey,
      measures: metricKeys.map((metric) => ({ metric })),
      dimensions,
      time_range:
        rangeMode === "all_time"
          ? { mode: "all_time" }
          : rangeMode === "absolute"
            ? { mode: "absolute", start: absStart, end: absEnd }
            : { mode: "relative", relative_period: relativePeriod },
      comparison,
      ...(filterChildren.length ? { filters: { op: "and", children: filterChildren } } : {}),
      row_limit: rowLimit,
    };
  }, [sourceKey, metricKeys, categoricalDim, dateGrainField, dateGrain, rangeMode, relativePeriod, absStart, absEnd, comparison, filters, rowLimit, filterFields]);

  async function preview() {
    setBusy(true);
    setErrors([]);
    setSavedMsg(null);
    try {
      const res = await fetch("/api/insights/reports/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ spec: buildSpec() }),
      });
      const body = await res.json();
      if (!res.ok) {
        setEnvelope(null);
        setErrors(body.issues ?? [body.error ?? "Preview failed"]);
      } else {
        setEnvelope(body.envelope);
      }
    } catch {
      setErrors(["Preview failed — check your connection."]);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!name.trim()) {
      setErrors(["Give the report a name before saving."]);
      return;
    }
    setBusy(true);
    setErrors([]);
    try {
      const spec = buildSpec();
      const res = editReportId
        ? await fetch(`/api/insights/reports/${editReportId}/versions`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ spec }),
          })
        : await fetch("/api/insights/reports", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: name.trim(), spec }),
          });
      const body = await res.json();
      if (!res.ok) {
        setErrors(body.issues ?? [body.error ?? "Save failed"]);
      } else if (editReportId) {
        setSavedMsg(`Saved as version ${body.version?.version}.`);
        router.refresh();
      } else {
        router.push(`/insights/reports/${body.report.id}`);
      }
    } catch {
      setErrors(["Save failed — check your connection."]);
    } finally {
      setBusy(false);
    }
  }

  if (!catalog) return <p className="py-8 text-center text-sm text-muted">Loading catalog…</p>;

  const selectCls =
    "w-full rounded-md border border-edge bg-raised px-2 py-1.5 text-sm text-ink focus:outline-none";
  const labelCls = "mb-1 block text-xs font-medium text-muted";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(280px,360px)_1fr]">
      <div className="flex flex-col gap-4">
        <div className="rounded-lg border border-edge/60 bg-raised/30 p-3">
          <label className={labelCls} htmlFor="ex-ask">
            Ask a question (AI drafts the report — you preview and save)
          </label>
          <div className="flex gap-1">
            <input
              id="ex-ask"
              className={selectCls}
              placeholder='e.g. "reply rate by state for the last quarter"'
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && ask()}
            />
            <button
              type="button"
              onClick={ask}
              disabled={askBusy || question.trim().length < 5}
              className="shrink-0 rounded-md border border-edge px-3 py-1.5 text-sm hover:bg-raised disabled:opacity-50"
            >
              {askBusy ? "Thinking…" : "Draft"}
            </button>
          </div>
          {interpretation && <p className="mt-2 text-xs text-teal">Understood as: {interpretation}</p>}
        </div>

        <div>
          <label className={labelCls} htmlFor="ex-source">1 · Data source</label>
          <select
            id="ex-source"
            className={selectCls}
            value={sourceKey}
            onChange={(e) => {
              setSourceKey(e.target.value);
              const first = catalog.metrics.find((m) => m.source === e.target.value);
              setMetricKeys(first ? [first.key] : []);
              setCategoricalDim("");
              setDateGrainField("");
              setFilters([]);
              setEnvelope(null);
            }}
          >
            {catalog.dataSources
              .filter((s) => catalog.metrics.some((m) => m.source === s.key))
              .map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
          </select>
        </div>

        <fieldset>
          <legend className={labelCls}>2 · Measures (certified first)</legend>
          <div className="flex max-h-52 flex-col gap-1 overflow-y-auto rounded-md border border-edge p-2">
            {[...sourceMetrics]
              .sort((a, b) => Number(b.certified) - Number(a.certified))
              .map((m) => (
                <label key={m.key} className="flex items-start gap-2 text-sm" title={m.description}>
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={metricKeys.includes(m.key)}
                    onChange={(e) =>
                      setMetricKeys((prev) =>
                        e.target.checked ? [...prev, m.key] : prev.filter((k) => k !== m.key),
                      )
                    }
                  />
                  <span>
                    {m.label}
                    {m.certified && <span className="ml-1 rounded bg-teal/15 px-1 text-[10px] text-teal">certified</span>}
                    {m.passive && <span className="ml-1 rounded bg-warning/15 px-1 text-[10px] text-warning">passive</span>}
                  </span>
                </label>
              ))}
          </div>
        </fieldset>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={labelCls} htmlFor="ex-dim">3 · Break down by</label>
            <select id="ex-dim" className={selectCls} value={categoricalDim} onChange={(e) => setCategoricalDim(e.target.value)}>
              <option value="">(none)</option>
              {dimensionFields.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="ex-datefield">Over time</label>
            <div className="flex gap-1">
              <select id="ex-datefield" className={selectCls} value={dateGrainField} onChange={(e) => setDateGrainField(e.target.value)}>
                <option value="">(none)</option>
                {timeFields.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
              {dateGrainField && (
                <select aria-label="Date grain" className={selectCls} value={dateGrain} onChange={(e) => setDateGrain(e.target.value)}>
                  {GRAINS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        </div>

        <div>
          <label className={labelCls} htmlFor="ex-range">4 · Time range</label>
          <div className="flex gap-1">
            <select id="ex-range" className={selectCls} value={rangeMode} onChange={(e) => setRangeMode(e.target.value)}>
              <option value="relative">Relative</option>
              <option value="absolute">Absolute</option>
              <option value="all_time">All time / now</option>
            </select>
            {rangeMode === "relative" && (
              <select aria-label="Relative period" className={selectCls} value={relativePeriod} onChange={(e) => setRelativePeriod(e.target.value)}>
                {RELATIVE_PERIODS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            )}
          </div>
          {rangeMode === "absolute" && (
            <div className="mt-1 flex gap-1">
              <input aria-label="Start date" type="date" className={selectCls} value={absStart} onChange={(e) => setAbsStart(e.target.value)} />
              <input aria-label="End date" type="date" className={selectCls} value={absEnd} onChange={(e) => setAbsEnd(e.target.value)} />
            </div>
          )}
        </div>

        <div>
          <label className={labelCls} htmlFor="ex-cmp">5 · Compare</label>
          <select id="ex-cmp" className={selectCls} value={comparison} onChange={(e) => setComparison(e.target.value)}>
            <option value="none">No comparison</option>
            <option value="previous_period">Previous period</option>
            <option value="previous_year">Previous year</option>
          </select>
        </div>

        <fieldset>
          <legend className={labelCls}>6 · Filters (all must match)</legend>
          <div className="flex flex-col gap-1">
            {filters.map((f, i) => {
              const field = filterFields.find((x) => x.key === f.field);
              return (
                <div key={i} className="flex items-center gap-1">
                  <select
                    aria-label="Filter field"
                    className={selectCls}
                    value={f.field}
                    onChange={(e) => setFilters((p) => p.map((x, j) => (j === i ? { ...x, field: e.target.value, value: "" } : x)))}
                  >
                    <option value="">field…</option>
                    {filterFields.map((x) => (
                      <option key={x.key} value={x.key}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter operator"
                    className={selectCls}
                    value={f.op}
                    onChange={(e) => setFilters((p) => p.map((x, j) => (j === i ? { ...x, op: e.target.value } : x)))}
                  >
                    {FILTER_OPS.map((op) => (
                      <option key={op} value={op}>
                        {op}
                      </option>
                    ))}
                  </select>
                  {!["is_null", "not_null"].includes(f.op) &&
                    (field?.enumValues ? (
                      <select
                        aria-label="Filter value"
                        className={selectCls}
                        value={f.value}
                        onChange={(e) => setFilters((p) => p.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                      >
                        <option value="">value…</option>
                        {field.enumValues.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        aria-label="Filter value"
                        className={selectCls}
                        value={f.value}
                        onChange={(e) => setFilters((p) => p.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                      />
                    ))}
                  <button
                    type="button"
                    aria-label="Remove filter"
                    className="shrink-0 rounded-md border border-edge px-2 py-1 text-xs text-muted hover:bg-raised"
                    onClick={() => setFilters((p) => p.filter((_, j) => j !== i))}
                  >
                    ✕
                  </button>
                </div>
              );
            })}
            {filters.length < 3 && (
              <button
                type="button"
                className="self-start rounded-md border border-edge px-2 py-1 text-xs text-muted hover:bg-raised"
                onClick={() => setFilters((p) => [...p, { field: "", op: "eq", value: "" }])}
              >
                + Add filter
              </button>
            )}
          </div>
        </fieldset>

        <div className="flex items-end gap-2">
          <div className="grow">
            <label className={labelCls} htmlFor="ex-name">7 · Name &amp; save</label>
            <input
              id="ex-name"
              className={selectCls}
              placeholder="e.g. Reply rate by state — monthly"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={preview}
            disabled={busy || metricKeys.length === 0}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? "Working…" : "Preview"}
          </button>
          <button
            type="button"
            onClick={save}
            disabled={busy || metricKeys.length === 0}
            className="rounded-md border border-edge px-4 py-2 text-sm font-medium hover:bg-raised disabled:opacity-50"
          >
            {editReportId ? "Save new version" : "Save report"}
          </button>
        </div>

        {errors.length > 0 && (
          <ul className="flex flex-col gap-1" role="alert">
            {errors.map((e) => (
              <li key={e} className="rounded-md border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs text-danger">
                {e}
              </li>
            ))}
          </ul>
        )}
        {savedMsg && <p className="text-sm text-teal">{savedMsg}</p>}
      </div>

      <div aria-live="polite">
        <h2 className="mb-2 text-sm font-medium text-muted">Live preview</h2>
        {envelope ? (
          <>
            <EnvelopeTable envelope={envelope} />
            <EnvelopeWarnings envelope={envelope} />
            <p className="mt-2 text-xs text-muted/70">
              {envelope.range ? `${envelope.range.start} → ${envelope.range.end} · ` : ""}
              {envelope.timezone} · source: {envelope.source} · as of{" "}
              {new Date(envelope.as_of).toLocaleTimeString()}
            </p>
          </>
        ) : (
          <p className="rounded-lg border border-dashed border-edge py-12 text-center text-sm text-muted/70">
            Build the report on the left, then Preview.
          </p>
        )}
      </div>
    </div>
  );
}
