# Buyer-Intent v2 — what changes, and what we already have

**Pack landed:** `docs/revenue-os/engineer-pack-2026-07-28/` (14 files, supplied by Mal 2026-07-28).
**Spec version:** `2026-07-28.v2` (`sim-racing-buyer-intent`).
**What's running today:** `2026-07-23.v1` (`sim-racing-account-priority`) in `src/scoring/{spec,engine}.ts`.

This is not a revision of v1. It is a different scoring model with a different unit of analysis, and
it supersedes the yaml this system was built from. Nothing below is implemented yet — this file is
the reconciliation between the two so the migration can be staged deliberately rather than
discovered halfway through.

---

## The four structural changes

### 1. The unit of scoring is now account × motion, not account

v1 gives a school **one** score. v2 scores an **account per motion** — `education`, `equipment`,
`activation` — because the same institution can be cold for a lab bundle and hot for a live
activation. Everything downstream (queues, explanations, snapshots) is keyed on the pair.

**Impact:** `leads.score` / `leads.scoreBreakdown` are single-valued. This is a schema change, not a
formula change.

### 2. One score becomes five, plus three classifications

| Output | Range | What it means |
|---|---|---|
| `fit_score` | 0–100 | Suitability. **Invariant:** contains no intent, web, reply, meeting or opportunity feature. |
| `intent_strength` | 0–100 | Strength, specificity and recency of demand evidence. |
| `engagement_score` | 0–100 | Direct first-party/seller interaction. |
| `intent_confidence` | 0–100 | Trust in identity, source, freshness, completeness. |
| `priority_score` | 0–100 | Routing rank only — **never grants outreach permission**. |

Plus `eligibility` (eligible/review/quarantine/ineligible), `buying_stage` (6 values) and
`activity_level` (5 values).

`intent_confidence` has no v1 equivalent at all. It is what stops a strong-looking score built on
weak identity from reaching a seller.

### 3. Intent is a product of multipliers, with saturation

```
contribution = base_weight × normalized_value × decay × source_reliability
               × identity_confidence × topic_specificity × novelty
category_points = cap × (1 − exp(−Σ contributions / cap))
```

v1 sums flat decayed weights into buckets with hard maxima. v2 multiplies each piece of evidence by
four trust factors and then saturates each category, so ten weak signals can never impersonate one
strong one. Category caps: explicit hand-raise 45, first-party high intent 25, public trigger 20,
licensed intent 10.

Novelty is doing real work here: a repeat from the same actor on the same day scores **0**, and
suspected bot/link-scanner traffic scores **0**.

### 4. Routing is queues, not a cutoff

| Queue | Condition | Action |
|---|---|---|
| P1 | `priority ≥ 75 AND confidence ≥ 60`, or a qualified explicit hand-raise | human review today |
| P2 | `priority ≥ 50 AND confidence ≥ 50` | review within 3 business days |
| P3 | `priority ≥ 35` | research / nurture |
| monitor | `priority < 35` | **no automated outbound** |
| steward_review | confidence below queue threshold, or account conflict | resolve the evidence first |

**This supersedes the single "minimum score to draft" threshold shipped on 2026-07-28.** That
control was the right instinct — v2 formalises it as a two-dimensional gate (priority *and*
confidence) with a steward path for the low-confidence cases, instead of one number.

It also confirms the calibration problem found on the live board: in the pack's own test vectors,
strong public + first-party evidence lands at **priority 50 (P2)**, and a verified explicit
hand-raise with engagement reaches **65 (P1)**. Scores in the 70s+ require suppression-level or
duplicate-opportunity scenarios. **A 70 cutoff is out of range in v2 as well** — the answer was
never a higher bar, it was queues.

---

## What v2 answers that we had open

- **Event decay through the event date** — the open events-motion question is pinned by the spec:
  `event_until_event_date: null` (no decay at all while the event is upcoming) then
  `event_after_date: 14` (14-day half-life once it has passed). Same for procurement deadlines.
  This matches the "age from max(detected_at, event_date)" approach proposed earlier.
- **The activation motion** is a first-class motion with its own signal codes, not a stub — our
  dormant `ACT_*` codes become live under v2 with real weights
  (`ACT_OFFICIAL_EVENT_OR_SPONSOR_ANNOUNCEMENT` base 60, `ACT_BRIEF_AVAILABILITY_OR_QUOTE` base 90).
- **No premature ML.** `model_gate.production_ml_enabled: false` until 8 weeks of stable
  definitions, 2,000 point-in-time snapshots, 200 positive outcomes, and 6 months of history — and
  a promotion bar of beating the v2 rules *at real seller queue capacity*.

---

## Component-by-component

| Area | v1 (running) | v2 (spec) |
|---|---|---|
| Unit | account | account × motion |
| Outputs | 1 score + tier | 5 scores + eligibility + stage + activity level |
| Fit | 40 pts (type/geo/roles) | 100-pt scale, 5 weighted categories, explicit no-intent invariant |
| Demand/intent | 3 buckets, flat decayed weights | 4 categories, 7-factor product, per-category saturation |
| Confidence | — | weighted 40/25/20/15 with caps and floors |
| Engagement | flat weights | saturating, `100 × (1 − exp(−Σ/100))` |
| Eligibility | 3 gates (2 unevaluated) | 7 gates incl. minor/student quarantine, identity conflict, duplicate opportunity, support routing |
| Signal codes | 7 education + dormant EQ/ACT | 7 education + 4 equipment + 4 activation, weights 4–100 |
| Snapshots | `score_snapshots` | immutable, point-in-time, leakage policy defined |
| Feedback | verdict enum | 7-value seller taxonomy (useful / wrong_account / wrong_timing / bad_evidence / duplicate / already_customer / other) |
| Outcomes | — | `qualified_interest_30d`, `purchase_or_contract_180d` with exclusions and leakage rules |

---

## What the pack hands us for free

- **`intent-score-reference.ts`** — a dependency-free executable implementation of the whole model.
  Port it into `src/scoring/` and unit-test against it rather than re-deriving the math.
- **`buyer-intent-test-vectors.csv`** — 12 labelled cases with expected `intent_strength`,
  `confidence`, `priority` and `queue`, each with a stated critical assertion (suppression overrides
  every numeric score; conflicted identity yields zero intent *and* zero confidence; machine
  activity contributes nothing). These become the v2 test suite directly.
- **`buyer-intent-migrations.sql`** — the table blueprint (immutable event/feature/score tables,
  RLS per workspace, hashed actor/session keys, time partitioning).
- **`buyer-intent-event-schema.json`** and **`openapi.yaml`** — the ingest contract and API surface.

---

## Migration order (proposed, not started)

1. **Port the reference math** behind the v2 test vectors — pure functions, no DB, no behaviour
   change to the live board. Cheapest possible way to prove we implement the spec correctly.
2. **Add motions** to the schema and score account × motion, writing v2 snapshots alongside v1 so
   the two can be compared on the same accounts before anything switches.
3. **Confidence + eligibility gates**, since these only ever *withhold* — safe to land early.
4. **Switch routing to queues**, retiring the single min-score threshold.
5. **Intent ingest** (`intent_event` and friends) — the largest piece, and the one that needs the
   privacy/retention decisions in the migration file's header notes.

Steps 1–3 are additive and reversible. Nothing before step 4 changes what JC sees.

---

## Buyer intent is a sold capability, not a built-in (2026-07-28 product decision)

Buyer intent is packaged as a **toggleable add-on per tenant**, not a permanent part of the base
product. Mal's call, and v2's own structure is what makes it clean:

- `fit_score` is defined with the invariant *"no intent, research, web behavior, reply, meeting or
  opportunity feature"*. So fit is fully computable with the entire intent subsystem switched off.
  **Intent-off is not a degraded score — it is a different, complete one.**
- The base product therefore answers "who matches the offer", end to end: research, contacts,
  drafting, approvals, deals, commission. The add-on answers "who is entering a buying window,
  how fresh is that evidence, and how much do we trust it".

**Implemented today** (ahead of the rest of v2, because it is additive and pure):

- `TenantSettings.features.buyerIntent`, read only through `src/entitlements.ts`.
  **Defaults OFF** — a paid capability must never arrive by default. Existing tenants are granted
  explicitly; `crm-demo` was granted on 2026-07-28.
- `/leads?intent=with|without` filters on presence of demand evidence. `effectiveIntentFilter`
  collapses the filter to "all" for an unentitled tenant, so a hand-typed query string returns the
  full list rather than a confusing empty one.
- Settings → Outreach carries the toggle (owner-only); the lead list shows an inert
  "Buyer intent — not enabled" control when off, so the capability is discoverable without being
  given away.
- `/api/settings/features` is the seam where a billing check belongs once there is a billing
  system to ask — the flag is written there today, but entitlement-to-write is not yet verified
  upstream.

**What this constrains in the v2 build:** every intent-derived output (`intent_strength`,
`intent_confidence`, `buying_stage`, `activity_level`, and the intent term in `priority_score`)
must be gated behind `buyerIntentEnabled` and degrade to a fit-only priority, not to zero or to a
hidden default. The queue thresholds in `priority.queues` assume the intent term is present; an
intent-off tenant needs its own routing bands rather than being permanently stuck in `monitor`.
That is a real design task in migration step 4, not a wiring detail.

## Open questions for Mal

- v2 assumes first-party web/form telemetry (`first_party_web`, `first_party_form` source families)
  — i.e. tracking on initesports.com. We have no such feed today, and without it the
  `explicit_hand_raise` (cap 45) and `first_party_high_intent` (cap 25) categories are structurally
  empty, which is most of the intent range. Is instrumenting the site in scope?
- `licensed_account_intent` assumes a paid intent provider (Bombora-style). The spec caps it at 10
  and says not to raise it "until a prospective holdout proves incremental lift" — so it is safely
  skippable, but it should be a deliberate skip.
- v1 and v2 scores are not comparable. Historical `score_snapshots` stay v1-tagged; any trend chart
  crossing the switch date needs to say so.
