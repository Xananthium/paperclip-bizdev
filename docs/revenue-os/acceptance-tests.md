# Sim Racing Revenue OS — release acceptance tests

**Version:** 2026-07-23  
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

- [ ] **P0** Score equals the versioned formula and clamps to 0–100.
- [ ] **P0** Each reason shows value, contribution, evidence, observed time, confidence, and decay.
- [ ] **P0** A repeated anonymous page refresh cannot create multiple people, departments, or uncapped demand.
- [ ] **P0** Company-level licensed or website signals never create a named-person claim.
- [ ] **P0** Opens and suspected machine clicks contribute zero in the default version.
- [ ] **P0** Suppression and jurisdiction failures make outreach ineligible regardless of score.
- [ ] **P0** Recalculation is deterministic for the same evidence/config/time.
- [ ] **P0** New score versions do not overwrite historical snapshots.
- [ ] **P1** Monthly decile, lift, calibration, false-positive, subgroup, and drift reports reproduce from immutable snapshots.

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

