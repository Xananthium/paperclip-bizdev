# Sim Racing Revenue OS — release acceptance tests

**Version:** 2026-07-28.v2  
**Rule:** P0 blockers must pass in staging and the restore/privacy tests must be witnessed before pilot launch.

## 1. Tenant, role, and security

- [ ] **P0** A user from workspace A cannot read, search, mutate, export, or infer record existence in workspace B.
- [ ] **P0** Server-side authorization rejects every role-inappropriate mutation, even when the UI request is replayed directly.
- [ ] **P0** Mailbox refresh tokens are encrypted with managed keys and never appear in browser payloads, logs, traces, exports, or error reports.
- [ ] **P0** Webhook signatures/validation tokens, replay window, and provider event-ID deduplication are tested.
- [ ] **P0** Imports reject active content, formulas where prohibited, malformed encodings, oversized rows, and unexpected columns safely.
- [ ] **P0** Export links are short-lived, authorization-scoped, audited, and cannot be guessed.
- [ ] **P0** Backup restore produces a usable isolated environment within the stated RTO and data loss stays within RPO.
- [ ] **P1** Dependency, container, secret, and application scans meet the agreed policy.

## 2. Accounts, contacts, and identity

- [ ] **P0** NCES school/district and IPEDS identifiers import idempotently.
- [ ] **P0** District–school, institution–campus, brand–agency, and company–venue relationships remain distinct.
- [ ] **P0** Deterministic keys match before fuzzy logic.
- [ ] **P0** Name-only contact matches never auto-merge.
- [ ] **P0** Suggested account/contact merges require review below the approved threshold and can be reversed.
- [ ] **P0** A possible student/minor fixture is quarantined and cannot be searched by sellers, sequenced, or exported.
- [ ] **P0** Role inboxes remain `role_address` records and are not presented as people.
- [ ] **P0** Stale employment and email verification are visible and enforced by the preflight policy.

## 3. Provenance and ingestion

- [ ] **P0** Every externally derived scored fact resolves to a source system, record/URL, observed date, purpose, parser version, and confidence.
- [ ] **P0** A paused/blocked source prevents new fetches and downstream scoring.
- [ ] **P0** A source retraction removes or invalidates derived field values, signals, search text, and score reasons.
- [ ] **P0** Crawler obeys allowlist, robots rules, rate limits, `Retry-After`, conditional requests, and honest user-agent policy.
- [ ] **P0** Crawler cannot access authenticated pages, bypass controls, solve CAPTCHAs, or rotate identities to evade limits.
- [ ] **P0** LinkedIn URLs and other prohibited domains are blocked at scheduling and fetch layers.
- [ ] **P0** Parser changes run against a golden fixture set and enter quarantine on material extraction drift.
- [ ] **P1** Source freshness jobs mark stale facts without silently deleting history.

## 4. Search and lists

- [ ] **P0** Search applies AND across filter groups and OR within configured groups.
- [ ] **P0** Results are stable under cursor pagination and never duplicate/skip records during normal concurrent updates beyond documented consistency.
- [ ] **P0** Motion-specific filters return expected golden fixtures.
- [ ] **P0** Suppressed/quarantined records are visibly labeled or excluded according to role.
- [ ] **P0** Saved-search ownership/sharing and static-list membership are permissioned and audited.
- [ ] **P1** p95 search latency meets the agreed target with pilot-scale data.

## 5. Score and intent

- [ ] **P0** The API returns separate fit, intent strength, engagement, confidence, priority, and eligibility outputs for each account–motion pair.
- [ ] **P0** Static firmographics affect fit but cannot affect intent strength.
- [ ] **P0** Intent equals the versioned contribution, decay, source/identity/specificity/novelty modifiers, category saturation, and category-cap formula within `0.01` before display rounding.
- [ ] **P0** Explicit, first-party, public, and licensed category contributions cannot exceed 45, 25, 20, and 10 points respectively.
- [ ] **P0** A generic licensed topic cannot exceed the licensed category cap or bypass its low-specificity multiplier.
- [ ] **P0** An unresolved, candidate, conflicted, or rejected account match contributes zero to account intent.
- [ ] **P0** Repeated events with the same actor/session/signal/object/day dedupe to one scoreable event.
- [ ] **P0** Correlated sources share a source-family cap and cannot be summed as independent evidence.
- [ ] **P0** A repeated anonymous page refresh cannot create multiple people, departments, or uncapped demand.
- [ ] **P0** Company-level licensed or website signals never create a named-person search/research claim.
- [ ] **P0** Vendor-estimated visitor breadth remains labeled as a vendor estimate and cannot become known roles or departments.
- [ ] **P0** Opens, suspected machine clicks, bots, internal traffic, link scanners, and synthetic monitoring contribute zero in the default version.
- [ ] **P0** Support-only activity from an existing customer routes to the customer workflow and contributes zero acquisition intent.
- [ ] **P0** Every reason shows its value, contribution, evidence/source record, observed time, identity method, confidence, specificity, novelty, and decay.
- [ ] **P0** Intent-confidence caps and floors reproduce the versioned configuration; conflicting identity returns zero confidence.
- [ ] **P0** Confidence is displayed as evidence trust, never a purchase probability.
- [ ] **P0** No score is labeled as a probability unless the response includes a separately versioned, holdout-calibrated probability and target outcome.
- [ ] **P0** Suppression, minor/student risk, source/purpose/channel/jurisdiction failure, and invalid-channel rules override all numeric scores.
- [ ] **P0** A duplicate active opportunity routes to the existing owner and cannot create another pursuit.
- [ ] **P0** Recalculation is deterministic for identical evidence, policy/configuration versions, and `score_at`.
- [ ] **P0** New score/model versions do not overwrite historical snapshots, features, reasons, outcomes, or experiment assignments.
- [ ] **P0** All rows in `buyer-intent-test-vectors.csv` reproduce exactly after display rounding.
- [ ] **P0** Training feature timestamps are at or before `score_at`, outcome windows begin after it, and a label event cannot predict its own snapshot.
- [ ] **P0** Train, calibration, and test datasets are chronological, disjoint by account, and reproducible from immutable snapshots.
- [ ] **P1** The model gate prevents production ML below its stable-definition, snapshot, positive-outcome, history, and holdout requirements.
- [ ] **P1** Precision@K, recall@K, lift@K, average precision, decile outcomes, account-match precision, source ablation, and subgroup metrics reproduce from immutable snapshots.
- [ ] **P1** A displayed probability has Brier/log-loss and calibration-curve reporting on an untouched chronological test period.
- [ ] **P1** Score, feature, prevalence, account-resolution, subgroup, and calibration drift alerts fire on approved fixtures.
- [ ] **P1** A vendor pilot compares rules with and without vendor evidence in a prospective holdout and reports cost per incremental qualified opportunity.

## 6. Deals and pipelines

- [ ] **P0** Each motion loads its configured stages, probabilities, required fields, SLAs, and loss reasons.
- [ ] **P0** Invalid stage moves fail with exact missing-field messages.
- [ ] **P0** Concurrent deal edits are protected by optimistic concurrency.
- [ ] **P0** Every stage/value/owner/close-date change is historized and audited.
- [ ] **P0** Closed lost requires a standardized reason.
- [ ] **P0** Closed won is terminal and creates one idempotent fulfillment handoff.
- [ ] **P0** Activation delivery and equipment installation statuses cannot distort the sales pipeline.
- [ ] **P0** Board and table views reconcile to the same records/totals.

## 7. Sequences and messaging

- [ ] **P0** Published sequence versions are immutable; edits create a new version.
- [ ] **P0** Enrollment preflight blocks suppression, invalid channel, unapproved source/purpose/jurisdiction, stale verification, duplicate enrollment, and conflicting active opportunity.
- [ ] **P0** Scheduled jobs use unique idempotency keys; retry/failover cannot duplicate a send.
- [ ] **P0** Send-time policy recheck catches suppression added after enrollment.
- [ ] **P0** Any human reply, unsubscribe, hard bounce, complaint, meeting, manual stop, or disqualification cancels pending steps before the next action.
- [ ] **P0** Out-of-office handling pauses or creates a review task without continuing blindly.
- [ ] **P0** Microsoft `202 Accepted` is stored as accepted, not delivered.
- [ ] **P0** Provider message/thread IDs reconcile inbound replies to the correct enrollment and account.
- [ ] **P0** Daily caps, sending schedules, account/contact frequency caps, and bounce/complaint circuit breakers are enforced atomically.
- [ ] **P0** First-email review mode is the workspace default.
- [ ] **P1** Auto-send cannot be enabled without template approval and mailbox/domain health.

## 8. Suppression, privacy, and compliance operations

- [ ] **P0** Person, email, phone, domain, and account suppression prevent queueing, sending, call-task creation, and outreach export.
- [ ] **P0** Suppression applies across users, mailboxes, sequences, imports, and capitalization/format variants.
- [ ] **P0** Reimport cannot resurrect a suppressed locator; permitted hashed suppression survives deletion.
- [ ] **P0** Any reasonable free-text opt-out is routed for immediate suppression/review.
- [ ] **P0** A privacy request creates a processing hold and deadline.
- [ ] **P0** Access export includes required data, source, purpose, and recipient information under policy.
- [ ] **P0** Correction/deletion propagates to canonical records, search documents, queues, score snapshots/reasons as required, and permitted downstream systems.
- [ ] **P0** The system can document denial/escalation without closing the request silently.
- [ ] **P0** Commercial email templates include the approved sender identity, postal address, and opt-out mechanism.
- [ ] **P0** Automated/prerecorded calls and SMS are unavailable in P0.

## 9. Observability and operations

- [ ] **P0** A trace/request ID links UI action, API mutation, outbox event, worker action, and provider call without logging sensitive bodies/tokens.
- [ ] **P0** Alerts cover failed ingestion, queue age, send errors, webhook lag, bounce/complaint circuit breakers, auth expiry, backup failure, privacy SLA, and cross-tenant denials.
- [ ] **P0** Dead-letter jobs can be inspected, corrected, and replayed idempotently.
- [ ] **P0** Operational dashboards distinguish queued, accepted, sent, delivered where known, bounced, replied, and stopped.
- [ ] **P1** Retention jobs are observable, restartable, and produce deletion counts/audit evidence.

## 10. Pilot exit

- [ ] Three to five users complete training and one week of supervised use.
- [ ] Historical imports reconcile to source counts and amounts.
- [ ] At least 100 accounts have human-reviewed motion, fit, and score feedback.
- [ ] Every hard bounce, complaint, incorrect person, bad entity match, and false signal has been reviewed.
- [ ] Pipeline definitions and required fields remain stable for two weeks.
- [ ] Leadership accepts baseline metrics and defines the decision threshold for auto-send or a licensed intent pilot.
- [ ] Product owner, data/privacy steward, engineering owner, and revenue manager sign the go-live checklist.
