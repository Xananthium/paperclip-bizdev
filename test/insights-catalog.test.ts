/** Catalog invariants — the structural guarantees the whole reporting layer
 * rests on. If any of these fail, a report could silently lie. */
import { describe, expect, it } from "vitest";
import { DATA_SOURCES, getField, joinsForFields } from "../src/insights/registry";
import { METRICS } from "../src/insights/metrics/catalog";

describe("metric catalog invariants", () => {
  it("every metric's source and field references resolve", () => {
    for (const metric of Object.values(METRICS)) {
      const source = DATA_SOURCES[metric.source];
      expect(source, `${metric.key}: source ${metric.source}`).toBeDefined();
      if (metric.kind === "template") continue; // template metrics compile their own SQL
      for (const measure of [metric.numerator, metric.denominator]) {
        if (!measure) continue;
        if (measure.field) {
          expect(getField(source, measure.field), `${metric.key}: field ${measure.field}`).toBeDefined();
        }
        if (measure.kind !== "count") {
          expect(measure.field, `${metric.key}: ${measure.kind} needs a field`).toBeDefined();
        }
      }
      if (metric.timeField) {
        const tf = getField(source, metric.timeField);
        expect(tf, `${metric.key}: timeField ${metric.timeField}`).toBeDefined();
        expect(tf?.timeDimension, `${metric.key}: ${metric.timeField} must be a time field`).toBe(true);
      }
      if (metric.timeBasis === "snapshot") {
        expect(metric.timeField, `${metric.key}: snapshot metrics have no timeField`).toBeUndefined();
      } else {
        expect(metric.timeField, `${metric.key}: ${metric.timeBasis} metrics need a timeField`).toBeDefined();
      }
    }
  });

  it("passive metrics are never alertable", () => {
    for (const metric of Object.values(METRICS)) {
      if (metric.passive) {
        expect(metric.alertable, `${metric.key} is passive and must not be alertable`).toBe(false);
      }
    }
  });

  it("grain entity keys exist on each metric's source", () => {
    for (const metric of Object.values(METRICS)) {
      if (metric.kind === "template") continue;
      const source = DATA_SOURCES[metric.source];
      if (metric.source === "ai_usage") continue; // sum-only source, no entity grain
      const entityKey = source.entityKeys[metric.grain];
      expect(entityKey, `${metric.key}: grain ${metric.grain} on ${metric.source}`).toBeDefined();
      expect(getField(source, entityKey!), `${metric.key}: entity field ${entityKey}`).toBeDefined();
    }
  });

  it("allowed/prohibited dimensions reference real fields", () => {
    for (const metric of Object.values(METRICS)) {
      const source = DATA_SOURCES[metric.source];
      for (const key of [...(metric.allowedDimensions ?? []), ...(metric.prohibitedDimensions ?? [])]) {
        expect(getField(source, key), `${metric.key}: dimension ${key}`).toBeDefined();
      }
    }
  });

  it("every version is a positive integer and keys match map entries", () => {
    for (const [key, metric] of Object.entries(METRICS)) {
      expect(metric.key).toBe(key);
      expect(Number.isInteger(metric.version) && metric.version >= 1).toBe(true);
      expect(metric.description.length).toBeGreaterThan(10);
    }
  });
});

describe("data source invariants", () => {
  it("field keys match their map entries and joins resolve", () => {
    for (const [key, source] of Object.entries(DATA_SOURCES)) {
      expect(source.key).toBe(key);
      const joinAliases = new Set((source.joins ?? []).map((j) => j.alias));
      for (const [fkey, field] of Object.entries(source.fields)) {
        expect(field.key).toBe(fkey);
        if (field.join) expect(joinAliases.has(field.join), `${key}.${fkey} join ${field.join}`).toBe(true);
      }
      for (const alias of source.requiredJoins ?? []) {
        expect(joinAliases.has(alias), `${key} requiredJoin ${alias}`).toBe(true);
      }
      for (const join of source.joins ?? []) {
        if (join.via) expect(joinAliases.has(join.via), `${key} join ${join.alias} via ${join.via}`).toBe(true);
      }
    }
  });

  it("joinsForFields pulls via-prerequisites and required joins", () => {
    const emails = DATA_SOURCES.emails;
    // school is joined via lead — asking for state must include both.
    const joins = joinsForFields(emails, ["state"]);
    expect(joins).toContain("lead");
    expect(joins).toContain("school");
    // email_events always carries its tenant join.
    const events = DATA_SOURCES.email_events;
    expect(joinsForFields(events, ["type"])).toContain("email");
  });

  it("tenant-less facts declare their tenant-carrying join as required", () => {
    // email_events and signals have no tenant_id column; their tenant
    // predicate lives on a join that must therefore always be present.
    expect(DATA_SOURCES.email_events.requiredJoins).toContain("email");
    expect(DATA_SOURCES.signals.requiredJoins).toContain("school");
  });

  it("signals source enforces the one visibility rule", () => {
    expect(DATA_SOURCES.signals.baseWhere).toBeDefined();
    expect(DATA_SOURCES.signals.baseWhere!()).toBeDefined();
  });
});
