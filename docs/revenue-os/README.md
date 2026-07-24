# Sim-Racing Revenue OS — Reference Spec

This directory holds the reference spec for the sim-racing revenue-os layer:
deals, 20% commission, lead registration → protected accounts, statements,
and explainable priority scoring. It's landed here for durable in-repo
reference alongside the code, ahead of the layer being built.

**Status**: only §1 (AI-settings SSRF fix), §2 (intro-email greeting
data-fix), and this doc-landing (§6) have shipped so far. The schema/API/
scoring build-out described in these files (§3–5, §7–9 of the full plan) is
deferred to a later phase — nothing here is implemented yet.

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
