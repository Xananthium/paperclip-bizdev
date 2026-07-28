# Buyer-Intent Engine

## Engineering specification for accurate, explainable account prioritization

**Version:** 2026-07-28.v2  
**Research cutoff:** July 28, 2026  
**Applies to:** education programs, bespoke simulator equipment, and live-event activations  
**Companion to:** *Sim Racing Revenue OS — Engineering Blueprint*

> **North-star rule:** Do not claim to know who searched for what. Estimate whether an account is entering a buying window, state how strong the evidence is, state how certain the account match is, and prove that the score improves sales outcomes on future data.

This document is the implementation contract for the buyer-intent subsystem. It is deliberately stricter than a typical “lead score.” It separates suitability, observed demand, engagement, confidence, eligibility, and routing so that a strong ideal-customer profile cannot masquerade as active buying behavior.

---

## 1. What the product may and may not claim

### 1.1 Supported claims

The product may say:

- “This account has recent evidence consistent with a buying window.”
- “The score rose because a verified account submitted a consultation request and an official procurement notice was published.”
- “A licensed provider observed above-baseline research at the company level.”
- “The company match is low confidence and needs review.”
- “Two known adult business roles have engaged,” when those roles came from forms, replies, meetings, or other permitted first-party records.

### 1.2 Prohibited claims

The product must not say:

- a named person Googled or researched a topic based on company-level intent;
- a company-level website visit came from a particular employee;
- repeated anonymous activity proves that multiple people or departments are involved;
- a 78 score means a 78% chance to buy unless the displayed score is a separately calibrated probability for a defined outcome;
- a vendor’s “unique visitor” estimate is an identified buying committee;
- an account is eligible for outreach merely because its intent score is high.

Apollo’s current documentation explicitly treats buying intent as company-level and cautions that employees shown in Apollo may not have participated in the research. Its current 0–100 score is based on research frequency, trend, and recency, and its visible categories are low 0–61, medium 62–75, and high 76–100. [R1–R2] Those bands describe Apollo’s vendor-backed signal; they must not be copied onto this product’s independently constructed score.

---

## 2. The six outputs

Compute these outputs independently for every eligible account-motion pair:

| Output | Range | Meaning | Must not include |
|---|---:|---|---|
| `fit_score` | 0–100 | How well the account matches the offer and service model | Recent research or engagement |
| `intent_strength` | 0–100 | Strength, specificity, and recency of observed demand evidence | Static firmographics |
| `engagement_score` | 0–100 | Direct interaction with the seller or first-party experience | Anonymous third-party research |
| `intent_confidence` | 0–100 | Reliability of identity, source, freshness, and evidence completeness | Whether the account is attractive |
| `priority_score` | 0–100 | Operational rank for a seller queue | Permission to contact |
| `eligibility` | enum | `eligible`, `review`, `quarantine`, or `ineligible` | A numeric compromise |

Store scores by **account × motion × calculation time × score version**. One school may have strong education intent and no activation intent. Do not overwrite historical snapshots.

### 2.1 Buying stage and activity level

Show two additional, non-numeric interpretations:

| Field | Values | Derivation |
|---|---|---|
| `buying_stage` | `unaware`, `exploring`, `defining`, `evaluating`, `procuring`, `engaged` | Strongest supported evidence pattern, not score band alone |
| `activity_level` | `none`, `low`, `medium`, `high`, `surging` | Recent volume relative to that account’s own baseline where possible |

G2’s current buyer-intent documentation separates buying stage from activity level and refreshes organization-level signals daily. That is a useful product-design pattern even though G2’s software-marketplace data is not a natural source for this sim-racing use case. [R5]

---

## 3. Outcomes: define “accurate” before building a model

The score is accurate only relative to a frozen outcome definition. Use two outcomes:

### 3.1 Near-term outcome

`qualified_interest_30d = true` when, within 30 days after `score_at`, at least one of these occurs:

- a meeting is **held** with an eligible adult business stakeholder and the seller marks it qualified;
- an explicit consultation, availability, quote, configuration, site-survey, or program-planning request is accepted as qualified;
- a new opportunity is created after human qualification.

Exclude test, spam, student/minor, vendor, employee, duplicate, support-only, and unserviceable requests.

### 3.2 Commercial outcome

`purchase_or_contract_180d = true` when a new or linked opportunity reaches `closed_won` within 180 days after `score_at`.

Keep results by motion. Equipment may have a shorter sales cycle than education or live activation; do not let one motion’s prevalence dominate the others.

### 3.3 Leakage rules

- Every model feature must have `feature_observed_at <= score_at`.
- The outcome window begins strictly after `score_at`.
- If `quote_request` is used to define an outcome, that same request cannot be a predictor for that snapshot.
- Generate training snapshots on a fixed cadence, such as weekly, not only when a deal is created.
- Group all rows for the same account into one side of any train/test split.
- Use chronological validation. Random row splits will leak account history and future market conditions.
- Freeze label logic and feature code by version.

---

## 4. Signal hierarchy and caps

Intent evidence falls into four categories. Their caps are intentionally unequal:

| Category | Intent cap | Examples | Default reliability |
|---|---:|---|---:|
| Explicit hand-raise | 45 | Qualified consultation, quote, configuration, availability, site survey, program-planning request | 1.00 |
| First-party high-intent behavior | 25 | Bundle/pricing/install/curriculum/case-study activity, repeat return, saved configuration | 0.85–1.00 |
| Public buying trigger | 20 | Official RFP, board budget, grant, program launch, event date, sponsor brief, relevant hiring | 0.75–0.95 |
| Licensed third-party account intent | 10 | Company-level topic research or account-surge feed | Contract-specific, begin 0.65 |

The maximum licensed third-party contribution is 10 until a holdout pilot proves incremental lift for this niche. The July 2026 Bombora catalog contained broad education, event, gaming, and marketing topics but no exact `esport`, `sim racing`, or `racing simulator` topic. Broad topics may support a score; they must not dominate it.

### 4.1 Evidence contribution

Normalize every raw feature to `[0,1]`. For evidence item `i`:

```text
age_days_i = max(0, score_at - occurred_at)
decay_i = exp(-ln(2) × age_days_i / half_life_days_i)

raw_i =
  base_weight_i
  × normalized_value_i
  × decay_i
  × source_reliability_i
  × identity_confidence_i
  × topic_specificity_i
  × novelty_i
```

Then apply saturation within a category:

```text
category_points =
  category_cap × (1 - exp(-sum(raw_i) / category_cap))

intent_strength =
  round(clamp(sum(category_points), 0, 100))
```

This prevents ten weak, correlated observations from overwhelming one strong event.

### 4.2 Default half-lives

| Signal | Half-life |
|---|---:|
| Quote, configuration, consultation, availability, or site survey | 30 days |
| High-value first-party page/session behavior | 14 days |
| Official RFP, board budget, grant, procurement notice | Until deadline, then 14 days |
| Program launch or relevant role posting | 45 days |
| Announced event | Through event date, then 14 days |
| Broad licensed account intent | 14 days |
| Seller-confirmed future project | Until stated follow-up date |

Static fit data does not decay as intent. Give it a separate annual freshness policy.

### 4.3 Source reliability

Seed values are policy defaults, not scientific truth:

| Source/evidence | Seed |
|---|---:|
| Authenticated or work-email first-party form | 1.00 |
| Seller-confirmed meeting/reply | 1.00 |
| Official institution/company/procurement page | 0.90 |
| Permitted reputable public source | 0.80 |
| Licensed company-intent feed with tested domain resolution | 0.65 |
| High-confidence company-identification provider match | 0.60 |
| Reverse-IP-only match with weak confidence | 0.40 |
| Unverified inference or prohibited source | 0.00 |

Update reliability by source version after quarterly quality reviews. Never silently boost a source because it produces more leads.

### 4.4 Topic specificity

| Match | Multiplier |
|---|---:|
| Exact offer/action: sim-racing lab, simulator quote, racing activation brief | 1.00 |
| Strong adjacent: esports program, STEAM lab, experiential racing activation | 0.80 |
| Adjacent category: EdTech, educational games, sponsorship activation | 0.60 |
| Broad: K–12, higher education, event marketing, gaming | 0.35 |
| Unrelated | 0.00 |

Maintain versioned topic maps per motion. One topic can have different specificity by motion.

### 4.5 Identity confidence

| Resolution method | Seed |
|---|---:|
| Verified work-email domain or authenticated account | 1.00 |
| Human-selected/confirmed account | 1.00 |
| Exact official domain on a submitted first-party form | 0.95 |
| Provider company match with contractual high-confidence tier | 0.75 |
| Reverse IP with medium confidence | 0.55 |
| Shared ISP, mobile, VPN, residential, unknown, or conflicting domains | 0.00–0.35 |

Anonymous first-party events may be useful for aggregate analytics without being account-scored. VPNs, school networks, agencies, managed IT, mobile carriers, and remote workers make IP-to-company resolution error-prone. Preserve the provider’s match method and confidence.

### 4.6 Novelty, deduplication, and correlation

- Count the same `actor_key_hash + session_key_hash + signal_type + object_id + UTC day` once.
- Give suspected bots, link scanners, synthetic monitoring, internal traffic, and machine clicks a novelty of `0`.
- Cap repeated anonymous activity by page category and day.
- Assign every source a `source_family`, such as `first_party_web`, `official_public`, `bombora_coop`, or `reverse_ip`.
- If two vendors observe the same publisher/research ecosystem, apply one family cap; do not add them independently.
- Use diminishing returns for repeated evidence of the same type.
- Never turn event count into an asserted visitor, person, or department count.

---

## 5. Buying-group breadth

Breadth is valuable only when its semantics are honest:

| Breadth type | May be displayed as | May affect score |
|---|---|---|
| Known adult roles from forms, replies, meetings, CRM | “3 known roles engaged: esports, IT, procurement” | Yes |
| Distinct verified work-email domains/accounts | “2 verified account participants” | Yes |
| Vendor-estimated unique visitors | “Provider estimates medium account-level breadth” | Only through licensed category, capped |
| Cookie/device/session count | “5 anonymous sessions” | Activity only |
| Pageviews or refreshes | “12 events” | Saturated, not breadth |

Use a `breadth_confidence` field and a `breadth_method` enum. Do not infer departments from job-title classifiers unless an identified adult contact provided the underlying information and the permitted purpose covers the use.

---

## 6. First-party instrumentation

The application’s immutable event stream is the scoring system of record. Analytics tools are mirrors, not the source of truth.

### 6.1 Required events

Common:

- `page_high_intent_viewed`
- `asset_downloaded`
- `form_started`
- `form_submitted`
- `consultation_requested`
- `meeting_booked`
- `meeting_held`
- `positive_reply_received`
- `quote_requested`
- `opportunity_created`
- `opportunity_closed_won`
- `opportunity_closed_lost`

Education:

- `education_bundle_viewed`
- `curriculum_viewed`
- `program_planning_requested`
- `competition_interest_submitted`

Equipment:

- `configuration_started`
- `configuration_saved`
- `site_survey_requested`
- `installation_timeline_submitted`

Activation:

- `activation_case_study_viewed`
- `event_availability_requested`
- `event_date_submitted`
- `activation_brief_submitted`

### 6.2 Event invariants

- Server assigns `event_id`, `received_at`, `schema_version`, and `dedupe_key`.
- Client-provided `occurred_at` outside the accepted clock/replay window is quarantined.
- No raw email, name, phone, IP address, or free-text message belongs in analytics event properties.
- Keep PII in the controlled CRM/contact store; use opaque IDs or keyed hashes in the event stream.
- Record consent state, purpose, jurisdiction, source, identity method, and bot probability.
- Reject unknown event names in production unless the schema registry approves them.
- Preserve events immutably; corrections append a superseding event.

Google Analytics currently recommends lead-generation lifecycle events including `generate_lead`, `qualify_lead`, `disqualify_lead`, `working_lead`, `close_convert_lead`, and `close_unconvert_lead`. Mirror appropriate internal outcomes to those names for analytics reporting. [R6] Google’s Measurement Protocol can connect online and offline interactions but is intended to supplement normal tagging; its current web guidance uses `client_id`, supports up to 25 events per request, and limits backdating to 72 hours. [R7–R8]

### 6.3 Account resolution state machine

```text
unresolved
  → candidate
  → resolved_auto       (confidence meets approved threshold)
  → resolved_human      (reviewer confirms)
  → conflicted          (multiple plausible accounts)
  → rejected
```

Scoring rules:

- `unresolved`, `conflicted`, and `rejected` events do not contribute to account intent.
- `candidate` events may appear in a steward queue but not a seller score.
- Auto-resolution threshold must be measured against a labeled sample; start at `>= 0.85`.
- Any account merge or split triggers a deterministic rebuild of affected snapshots.

---

## 7. Intent confidence

Confidence is shown beside intent, never buried inside it:

```text
intent_confidence =
  round(
    0.40 × identity_quality
    + 0.25 × source_quality
    + 0.20 × freshness_quality
    + 0.15 × completeness_quality
  )
```

Each input is 0–100 and is a weighted mean over the evidence that materially contributes to `intent_strength`.

Apply caps:

- identity quality below 40 → confidence cap 49;
- only one broad licensed signal → confidence cap 45;
- no evidence link/source record → confidence cap 25;
- explicit authenticated hand-raise → confidence floor 80 unless conflict, bot, or policy risk exists;
- conflicting account resolutions → confidence 0 and `eligibility=review`.

Confidence is not the probability of purchase. It answers, “How much should a seller trust that this evidence belongs to this account and means what the reason code says?”

---

## 8. Priority and eligibility

### 8.1 Priority formula

Initial routing formula:

```text
priority_raw =
  0.35 × fit_score
  + 0.45 × intent_strength
  + 0.15 × engagement_score
  + 0.05 × relationship_score
  - operational_penalties

priority_score = round(clamp(priority_raw, 0, 100))
```

Do not multiply the entire score by confidence. A separate confidence threshold makes uncertainty visible and avoids arbitrary non-linear compression.

### 8.2 Queue rules

| Queue | Rule | Default action |
|---|---|---|
| P1 | priority ≥ 75 and confidence ≥ 60, or qualified explicit hand-raise | Human review today |
| P2 | priority ≥ 50 and confidence ≥ 50 | Review in three business days |
| P3 | priority ≥ 35 | Research or nurture |
| Monitor | priority < 35 | No automated outbound |
| Steward review | confidence below queue threshold or account conflict | Resolve evidence |

Thresholds are initial operating choices. Recompute them from capacity and precision after shadow mode.

### 8.3 Eligibility gates

Eligibility overrides every score:

- suppression at person, locator, domain, account, or channel level → `ineligible`;
- possible student/minor → `quarantine`;
- prohibited source/purpose/channel/jurisdiction → `ineligible`;
- invalid or hard-bounced address → email `ineligible`;
- unresolved identity or material evidence conflict → `review`;
- duplicate active opportunity → route to existing owner, no duplicate pursuit;
- active customer/support request → customer workflow, not prospecting;
- vendor, competitor, employee, test, or fraud fixture → excluded.

---

## 9. Motion-specific evidence

### 9.1 Education

Highest-value signals:

- verified consultation or program-planning request;
- official RFP, procurement notice, board agenda/minutes, approved budget, grant, or capital plan;
- explicit simulator/esports/STEAM/CTE lab initiative;
- competition registration or partner referral;
- education bundle, curriculum, lab, case-study, pricing, or implementation behavior;
- known adult participation from esports/CTE/STEM, IT/facilities, procurement/finance, and executive sponsor roles.

False-positive controls:

- generic “esports” news or one broad K–12 topic is weak;
- student club activity without adult program ownership is not a sales-qualified signal;
- district network traffic must not automatically resolve to an individual school;
- distinguish exploratory curriculum interest from approved procurement.

### 9.2 Bespoke equipment

Highest-value signals:

- completed/saved configuration, quote, consultation, financing, site-survey, or target installation date;
- verified room constraints, use case, budget range, and timeline;
- repeat pricing, installation, delivery, and support activity;
- credible racing-community, team, venue, or customer referral.

False-positive controls:

- enthusiast content views without a commercial action remain low intent;
- household/shared-IP activity cannot be company intent;
- support/warranty traffic from an existing customer is not new-purchase intent unless explicitly classified.

### 9.3 Live activation

Highest-value signals:

- event date and location submitted with an activation brief or availability request;
- official event announcement, exhibitor/sponsorship package, agency brief, or vendor procurement;
- case-study, footprint, logistics, staffing, branding, quote, and availability activity;
- known roles in events/experiential, sponsorship/partnerships, agency production, venue operations, procurement, or budget ownership.

False-positive controls:

- generic event-marketing topic activity is weak;
- event date must be feasible for the sales/delivery cycle;
- agency browsing may represent a client account; preserve agency–brand relationships rather than mis-resolving the brand.

---

## 10. Score explanation contract

Every snapshot must return:

```json
{
  "account_id": "acc_...",
  "motion": "education",
  "score_version": "2026-07-28.v2",
  "score_at": "2026-07-28T15:00:00Z",
  "fit_score": 82,
  "intent_strength": 71,
  "engagement_score": 60,
  "intent_confidence": 88,
  "priority_score": 73,
  "eligibility": "eligible",
  "buying_stage": "evaluating",
  "activity_level": "high",
  "top_reasons": [
    {
      "code": "EDU_PROGRAM_PLANNING_REQUEST",
      "contribution": 31.4,
      "occurred_at": "2026-07-26T20:10:00Z",
      "source_record_id": "evt_...",
      "evidence_url": null
    }
  ],
  "caveats": [
    "Company-level signals do not identify a person’s research."
  ],
  "next_action": "Review program scope and identify procurement role."
}
```

UI requirements:

- show all six outputs and their definitions;
- show top positive and negative reasons;
- show exact source, observation time, expiry/half-life, identity method, and confidence;
- distinguish known people from anonymous/account-level activity;
- expose seller feedback: `useful`, `wrong_account`, `wrong_timing`, `bad_evidence`, `duplicate`, `already_customer`, `other`;
- never present false decimal precision to sellers; round display scores to integers.

---

## 11. Data architecture

### 11.1 Pipeline

```text
ingest
  → schema validation
  → consent/purpose/source policy
  → dedupe and bot filtering
  → account resolution
  → feature windows
  → decay, correlation caps, and saturation
  → component scores and confidence
  → eligibility policy
  → immutable score snapshot and reasons
  → seller queue/routing
  → feedback and outcome capture
```

### 11.2 Required stores

- immutable `intent_event`;
- versioned account-resolution decisions;
- versioned feature definitions;
- point-in-time feature values;
- immutable model/config versions;
- score snapshots and reason rows;
- outcomes and seller feedback;
- experiment/vendor-pilot assignment;
- source registry and source-quality history.

### 11.3 Recalculation

Recalculate when:

- a relevant event arrives or is retracted;
- account resolution changes;
- source quality changes;
- a score/model version is promoted;
- a daily decay job crosses a material score threshold;
- account/contact suppression or eligibility changes.

The same evidence, configuration, policy version, and `score_at` must produce the same snapshot.

---

## 12. Rules baseline, model progression, and calibration

### 12.1 Phase 1: rules in shadow mode

Run v2 rules for at least four weeks without changing outreach automation. During that period:

- collect weekly account snapshots for all eligible accounts;
- ask sellers to review a stratified sample from every score band;
- label wrong-account and bad-evidence errors separately from wrong-timing errors;
- measure outcomes without editing thresholds mid-window;
- compare against fit-only and current-manual-ranking baselines.

### 12.2 Model gate

Do not train a production model until all are true:

- event and outcome definitions have been stable for at least eight weeks;
- at least 2,000 eligible point-in-time account snapshots exist;
- at least 200 positive `qualified_interest_30d` outcomes exist;
- data spans at least six months and more than one campaign/season;
- account resolution has a measured precision sample;
- train, calibration, and chronological test sets are disjoint by account;
- the candidate beats the rules and fit-only baselines on the frozen test set.

If a motion has fewer than 100 positives, use a pooled model with motion features and report motion-level metrics; do not pretend a per-motion model is reliable.

These are operational gates, not universal statistical guarantees. Revisit them with a data scientist after inspecting prevalence and learning curves.

### 12.3 First production candidate

Start with regularized logistic regression:

- stable, interpretable, and suitable as a baseline;
- class weighting or sampling decisions must be documented;
- use only point-in-time features;
- retain monotonic domain constraints through feature engineering where reasonable;
- publish coefficients/feature direction internally;
- produce reason codes from grouped feature contributions.

Do not begin with a black-box ensemble. A more complex model earns promotion only through material, repeated holdout gains with acceptable subgroup behavior.

### 12.4 Calibration

A displayed probability must be calibrated: among examples assigned roughly 0.8, about 80% should achieve the defined outcome. [R9]

- Fit model on the training period.
- Fit calibrator on a later, disjoint calibration period.
- Test once on the newest untouched period.
- Prefer sigmoid calibration when samples are limited.
- Consider isotonic only with a large calibration set; current scikit-learn guidance notes that isotonic tends to overfit with much fewer than about 1,000 calibration samples. [R9]
- Never recalibrate on the test set.
- Store probability model and calibrator versions separately.
- If calibration deteriorates, display a rank/score—not a probability—until repaired.

---

## 13. Evaluation dashboard

Buyer-intent data is imbalanced, so accuracy alone is misleading.

### 13.1 Required offline metrics

- eligible-account outcome prevalence;
- precision@K and recall@K at actual seller capacity;
- lift@K over eligible baseline;
- average precision / area under the precision-recall curve;
- opportunity and win rate by score decile;
- Brier score and log loss for displayed probabilities;
- calibration curve and calibration intercept/slope;
- source and feature-family ablation;
- account-match precision from a labeled resolution sample;
- performance by motion, territory, account type, source family, and confidence band.

Precision is the fraction of selected accounts that become positive; recall is the fraction of all positives found. Average precision summarizes the precision-recall curve and has a random baseline equal to positive prevalence, making it useful for imbalanced classification. [R10] Brier score measures mean squared probability error; lower is better. [R11]

### 13.2 Required online/operational metrics

- meetings and qualified opportunities per 100 reviewed accounts;
- median seller review time and queue age;
- wrong-account, wrong-timing, and bad-evidence rates;
- incremental qualified opportunities versus holdout;
- cost per incremental qualified opportunity;
- source coverage, freshness, and failure rate;
- proportion of high-intent accounts blocked by low confidence;
- contactability/role coverage after an account is prioritized;
- drift in feature distribution, score distribution, prevalence, and calibration.

### 13.3 Promotion rule

Promote a version only if:

- it beats fit-only and current rules at the real queue size;
- confidence intervals do not suggest the gain is noise;
- no protected or operational subgroup has unacceptable degradation;
- account-match and source-quality error rates stay within approved limits;
- explanations and eligibility checks remain correct;
- the version has an explicit rollback target.

---

## 14. Vendor pilot protocol

Bombora describes account-level Company Surge derived from an account’s historical baseline and publisher-cooperative activity, including frequency and depth; it also describes deterministic, behavioral, and IP-to-company resolution. Treat these as vendor claims to verify in contract and pilot. [R3–R4]

Before buying a data feed:

1. Provide a blinded set of historical won, lost, qualified, and non-opportunity accounts.
2. Measure exact-domain/account match coverage and false matches.
3. Map available topics to the three motions and grade specificity.
4. Run a prospective 8–12 week holdout by eligible account.
5. Freeze the vendor-only contribution at 10 points.
6. Compare `rules_without_vendor` with `rules_plus_vendor`.
7. Calculate incremental precision@K, qualified opportunities, and cost per incremental opportunity.
8. Review source provenance, consent commitments, geography, retention, deletion, onward transfer, audit rights, incident notice, and model-training restrictions.
9. Reject the feed if it merely recovers accounts already found by first-party/public signals without incremental lift.

No vendor may create named-person research claims. Preserve vendor metric names, time windows, score definitions, topic version, source family, and contract version.

---

## 15. Failure modes and controls

| Failure mode | Control |
|---|---|
| High fit mislabeled as high intent | Separate `fit_score` and `intent_strength` |
| Vendor score copied as universal truth | Vendor category cap and holdout pilot |
| Ten weak signals outweigh one hand-raise | Saturation and correlated-source caps |
| VPN/shared network assigned to wrong account | Identity confidence, unresolved state, review queue |
| Page refreshes treated as many buyers | Actor/session/day dedupe and novelty |
| Bots/link scanners inflate engagement | Bot probability, machine-click zero weight |
| Future features leak into training | Point-in-time features and chronological split |
| “78” shown as 78% likely to buy | Separate calibrated probability or no probability label |
| Student/minor enters prospecting | Quarantine gate |
| Existing customer support appears as new demand | Customer/support classification |
| Seller feedback changes labels inconsistently | Structured feedback plus steward review |
| Score changes cannot be explained | Immutable versions, snapshots, and reasons |

---

## 16. Build sequence

### Sprint A — contracts and instrumentation

- implement the JSON event contract and schema registry;
- instrument high-value first-party actions;
- add source registry, dedupe, bot filtering, and account resolution;
- create outcome definitions and weekly snapshot job;
- keep seller UI unchanged.

### Sprint B — scoring baseline

- implement v2 rule configuration and reference math;
- write immutable snapshot/reason persistence;
- add eligibility policy and motion-specific scoring;
- backfill only from evidence with trustworthy timestamps;
- run supplied test vectors.

### Sprint C — explanation and review

- build score card, reason drawer, evidence links, caveats, and steward queue;
- capture structured seller feedback;
- add decile/lift/account-match dashboards;
- begin four-week shadow mode.

### Sprint D — routing pilot

- tune P1/P2 thresholds to seller capacity;
- route high-confidence accounts to humans;
- do not auto-send based on intent alone;
- measure against a randomized or matched holdout.

### Later — calibrated probability

- proceed only after the model gate;
- train logistic baseline, calibrate on disjoint data, and test chronologically;
- launch behind a model-version flag with rollback.

---

## 17. Definition of done

Engineering is complete for v2 only when:

- the event, SQL, scoring configuration, and reference implementation agree;
- every P0 intent acceptance test passes;
- all test vectors reproduce within the stated tolerance;
- no company-level evidence creates a named-person assertion;
- unresolved/conflicted identities contribute zero;
- suppression, minor risk, and channel policy override numeric scores;
- historical snapshots are immutable and reproducible;
- the UI exposes confidence, provenance, caveats, and feedback;
- a shadow-mode report compares fit-only, rules v2, and seller baseline;
- the product owner approves thresholds based on queue capacity;
- a data/privacy steward approves sources and event properties.

---

## 18. Implementation files

- `buyer-intent-event-schema.json` — canonical ingestion contract;
- `buyer-intent-migrations.sql` — PostgreSQL subsystem tables and indexes;
- `intent-scoring-spec.yaml` — versioned rules, caps, features, and gates;
- `intent-score-reference.ts` — dependency-free reference scoring functions;
- `buyer-intent-test-vectors.csv` — golden behavior and policy cases;
- `acceptance-tests.md` — P0/P1 release checks for the whole platform.

---

## 19. Live source register

All sources were opened as live pages on July 28, 2026. No cached excerpt or search-result metadata is used as substantive evidence.

- **R1.** Apollo, “Buying Intent Overview,” updated July 2, 2026: https://knowledge.apollo.io/hc/en-us/articles/8047704465933-Buying-Intent-Overview
- **R2.** Apollo, “Use Buying Intent to Prioritize Prospects,” updated May 14, 2026: https://knowledge.apollo.io/hc/en-us/articles/8135721478925-Use-Buying-Intent-to-Prioritize-Prospects
- **R3.** Bombora, “Our Data”: https://bombora.com/our-data/
- **R4.** Bombora, “Intent”: https://bombora.com/intent/
- **R5.** G2, “Buyer Intent,” updated June 25, 2026: https://documentation.g2.com/docs/buyer-intent
- **R6.** Google Analytics, “Recommended events”: https://support.google.com/analytics/answer/9267735
- **R7.** Google for Developers, “Google Analytics Measurement Protocol,” updated June 8, 2026: https://developers.google.com/analytics/devguides/collection/protocol/ga4
- **R8.** Google for Developers, “Send events to Google Analytics,” updated June 11, 2026: https://developers.google.com/analytics/devguides/collection/protocol/ga4/sending-events
- **R9.** scikit-learn 1.9.0 documentation, “Probability calibration”: https://scikit-learn.org/stable/modules/calibration.html
- **R10.** scikit-learn 1.9.0 documentation, “Precision, recall and F-measures”: https://scikit-learn.org/stable/modules/model_evaluation.html#precision-recall-f-measure-metrics
- **R11.** scikit-learn 1.9.0 documentation, `brier_score_loss`: https://scikit-learn.org/stable/modules/generated/sklearn.metrics.brier_score_loss.html
