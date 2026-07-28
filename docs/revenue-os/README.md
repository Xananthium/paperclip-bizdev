# Sim-Racing Revenue OS — Reference Spec

> **SUPERSEDED IN PART (2026-07-28).** A v2 engineer pack landed at
> `engineer-pack-2026-07-28/` — spec version `2026-07-28.v2`, which replaces the
> `2026-07-23.v1` scoring model described below with a per-motion, five-output
> model (fit / intent / engagement / confidence / priority), queue routing, and
> an intent-event ingest layer. **Read `SCORING-V2-GAP.md` first** — it
> reconciles what is running against what v2 requires. The v1 material below is
> still accurate for the code as it exists today.

This directory holds the reference spec for the sim-racing revenue-os layer:
deals, 20% commission, lead registration → protected accounts, statements,
and explainable priority scoring. It's landed here for durable in-repo
reference alongside the code, ahead of the layer being built.

**Status (2026-07-24): IMPLEMENTED and serving the live demo.** The
schema/API/scoring build-out described here is built and running: deals +
collections + 20% commission statements (`src/deals/*`, `app/(app)/deals/`,
`app/api/crm/{deals,statements}/`), lead registration → protected accounts +
nightly protection sweep (`src/db/schema/protection.ts`,
`app/(app)/registrations/`, `src/pipeline/steps/protection-sweep.ts`),
explainable scoring v2 (`src/scoring/{spec,persist}.ts`, migration
`drizzle/0004_wave2_deals_protection_scoring.sql`). All of it is committed on
the `revenue-os-wip` branch (backed up to the mal057 GitHub remote). Do NOT
rebuild from this spec — verify against the code first. Remaining gaps: the
events/live-activation motion (ACT_* codes in `src/scoring/spec.ts` are
intentionally unused stubs), `/api/crm/reports` completion, and the libraries
target segment.

## Files (all reference-only until implementation begins)

- `sim-racing-revenue-os-engineering-blueprint.md` — the full engineering
  narrative: goals, architecture, and phased build plan for the revenue-os
  layer.
- `intent-scoring-spec.yaml` — the explainable priority-scoring spec (signal
  weights and breakdown format).
- `acceptance-tests.md` — the P0 acceptance criteria the eventual
  implementation must satisfy.
- `openapi.yaml` — the API contract for the revenue-os endpoints.
- `schema.sql` — the target database schema (deals, commission, lead
  registration/protection, statements).
