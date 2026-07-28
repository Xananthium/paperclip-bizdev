# Sim Racing Revenue OS

## Engineering blueprint for a focused Apollo-style prospecting, sequencing, CRM, and intent system

**Research cutoff:** July 28, 2026 (buyer-intent subsystem expanded and revalidated; original platform audit July 23, 2026)  
**Prepared for:** the sim-racing client and its engineering partner  
**Working target assumption:** INIT ESPORTS, based on the education competitions, white-glove simulator service, and live-activation work described in the brief and on the company’s live site. If the intended company is different, the architecture remains valid; replace the brand, territories, offers, and pipeline configuration.

> **Decision in one sentence:** Build a vertical revenue operating system around three repeatable buying journeys—not a generic clone of Apollo’s worldwide people database.

This blueprint is an engineering and product specification, not legal advice. Counsel should approve the launch jurisdictions, data-source contracts, privacy notice, retention schedule, and outreach policies before automated prospecting begins.

---

## 1. Executive recommendation

Apollo combines a large data supply chain, search, enrichment, engagement automation, account-level intent, and deal management. Its current product documentation shows that buying intent is assigned to companies, not named people; its current partner is Bombora; topics refresh weekly; and Apollo exposes Bombora’s 0–100 company-level score. Apollo also supports company and people filters, saved searches, multi-step sequences, and configurable deal pipelines. [S1–S8]

The useful lesson is the workflow, not the database scale.

For this client, the first version should answer five questions exceptionally well:

1. Which institutions or companies fit one of our three offers?
2. What observable evidence suggests that an account may be entering a buying window?
3. Which adult stakeholders are involved, and which buying roles are still missing?
4. What should the salesperson do next, and what may the system safely automate?
5. What happened to every opportunity, including stage history, win/loss reason, and follow-through?

### 1.1 The three revenue motions

| Motion | Typical account | Core offer | Buying group | High-value timing evidence |
|---|---|---|---|---|
| Education | School, district, college, university, nonprofit youth program | Sim-racing lab, competition bundle, curriculum/career-pathway program | Esports lead, CTE/STEM lead, athletics/student affairs, IT/facilities, procurement, finance, executive sponsor | New esports/STEAM program, board or budget item, coach/director hiring, RFP/grant, competition registration, bundle inquiry |
| Bespoke equipment | Consumer, team, venue, business, training facility | Custom simulator configuration plus white-glove ordering, installation, training, support | Owner/driver, technical evaluator, facilities, finance, operator | Configurator use, room/site survey, quote request, finance/pricing activity, consultation, target installation date |
| Live activation | Brand, agency, event organizer, venue, sponsor | On-site simulator activation, competition, staffing, logistics, branded experience | Experiential/event lead, sponsorship/partnerships, agency producer, venue operations, procurement/legal, budget owner | Event announcement/date, agency brief, exhibitor/sponsor activity, activation-page visits, availability/quote request |

The current INIT ESPORTS site supports this framing: its car-sim work includes high-school and collegiate programs; its white-glove service covers consultation, logistics, installation, training, and follow-up; and its published work includes Sim 4 STEM. [S9–S12]

### 1.2 What to build, buy, and exclude

| Decision | Capability |
|---|---|
| **Build** | Vertical account schema, education hierarchy, adult stakeholder map, saved searches, signal inbox, explainable priority score, three configurable pipelines, tasks/timeline, sequence orchestration, reporting, provenance, privacy workflow |
| **Integrate** | Google/Microsoft mailbox sending and reply sync, authentication, email verification, maps/geocoding if needed, analytics, optional licensed company-intent or company-identification service |
| **Import** | NCES public-school/district data, IPEDS higher-education data, client spreadsheets, prior opportunities, partners, event leads, permitted public procurement feeds |
| **Do not build** | Global people graph, direct-dial database, inference of a named person’s Google searches, mail-transfer infrastructure, autodialer, cold SMS, call recording, automated LinkedIn scraping or messaging |

### 1.3 MVP success definition

After the pilot, a salesperson can:

- find accounts by motion-specific filters;
- see exactly why an account is prioritized and when each fact was observed;
- map adult contacts to buying roles;
- enroll eligible contacts into an approved, low-volume sequence;
- stop outreach automatically on reply, bounce, unsubscribe, meeting, or manual disqualification;
- move deals through the correct pipeline with required stage fields;
- see next action, stage age, and closed-won/lost history; and
- fulfill a privacy or suppression request across all outreach paths.

The system should not be judged by how many records it contains. It should be judged by coverage of the ideal account universe, trusted evidence, meetings, pipeline, win rate, and the amount of seller work it removes.

---

## 2. Product boundary and release gates

### 2.1 P0: required for a pilot

1. **Workspace and roles:** admin, manager, seller, data steward, read-only.
2. **Accounts:** hierarchy, type, territory, public identifiers, firmographics, source evidence.
3. **Adult business contacts:** employment, buying role, email status, source, suppression.
4. **Search and lists:** AND across filter groups, OR within a group; saved filters and lists.
5. **Account 360:** fit, signals, score explanation, contacts by role, deals, tasks, activity, provenance.
6. **Three pipelines:** distinct stages, probabilities, required fields, stage history, win/loss reason.
7. **Tasks and timeline:** calls as manual tasks, email events, meetings, notes, ownership.
8. **Sequences:** email, manual call, and other manual task steps; schedules and guardrails.
9. **Mailbox integration:** Google Workspace or Microsoft 365, least privilege, send/reply/bounce sync.
10. **Suppression:** person, email address, phone, domain, and account; immediate enforcement.
11. **Signals and score:** explainable rules, decay, evidence, versioning, manual feedback.
12. **Imports/exports:** validated CSV plus current NCES/IPEDS loaders.
13. **Compliance operations:** privacy request queue, audit log, source/terms registry, retention jobs.
14. **Core reporting:** activity, reply/meeting, pipeline, stage age, source quality, score lift.

### 2.2 P1: after the pilot proves value

- first-party website event collection with consent-aware identity;
- account-level company identification from a contracted provider;
- website forms, meeting scheduler, and lead routing;
- school-board, procurement, grant, jobs, and event-source connectors on a legal allowlist;
- quote/configuration objects and activation project handoff;
- template experiments with minimum sample and guardrails;
- configurable webhooks and client-facing exports;
- optional licensed company-intent feed.

### 2.3 Explicit non-goals for the first 12 months

- selling or licensing the database to third parties;
- collecting data about students or minors;
- scraping pages behind authentication, bypassing technical controls, or solving CAPTCHAs;
- treating a company-level signal as proof that a particular employee performed an action;
- automated voice calls, prerecorded calls, cold texts, bulk direct mail, or social automation;
- generative AI that sends without human-approved templates and policy checks;
- lead scoring trained on a small, biased set of past wins;
- multi-currency quoting, inventory/ERP, event production, or installation project management inside the CRM.

---

## 3. Users, roles, and permissions

| Role | Main permissions |
|---|---|
| Admin | Workspace settings, users, integrations, pipeline configuration, suppression, audit export |
| Revenue manager | All team accounts/deals, assignment, stage overrides, reporting, template approval |
| Seller | Assigned/territory accounts, contacts, tasks, approved sequences, deals, notes |
| Data steward | Imports, matching, source review, stale-data queues, privacy requests, suppression |
| Read-only/leadership | Reports and records without outreach, export, or configuration rights |

Permission decisions must occur server-side. Every data row carries `workspace_id`; every query is workspace-scoped; every sensitive change is written to an append-only audit trail. A user may not export contacts unless an admin grants the export capability.

---

## 4. Core workflows

### 4.1 Account discovery

1. User selects a motion: Education, Equipment, or Activation.
2. The UI loads motion-specific filters and default scoring weights.
3. Filters use **AND between dimensions** and **OR within a dimension**, matching the useful part of Apollo’s search model. [S3]
4. Results show a short reason strip: fit, freshest signal, buying-group coverage, owner, open opportunity, suppression state.
5. User saves the filter or adds accounts to a static list.
6. The system creates no contact or outreach task until a seller or approved rule selects the account.

Recommended filters:

- **Education:** institution level, public/private, district, state/radius, enrollment, existing esports/STEAM/CTE evidence, NCES/IPEDS ID, competition participation, procurement signal, known stakeholders.
- **Equipment:** account type, region, facility/site, simulator use case, prior consultation, budget band, install target, engagement.
- **Activation:** company/agency/venue type, vertical, event geography/date, event scale, sponsorship/experiential roles, activation signal, site engagement.

### 4.2 Account qualification and buying-group map

The account page shows required buying roles for the chosen motion. A contact is linked to a role; it is not reduced to a title keyword.

Buying-group states:

- `unknown` — role not researched;
- `missing` — researched, no current contact;
- `identified` — adult business contact found;
- `engaged` — a meaningful two-way response or meeting;
- `champion` — explicitly supports progress;
- `blocker` — opposes or prevents progress.

Breadth means the number of **known roles engaged**, not an estimate of anonymous people. An anonymous company website visit may increase account demand, but it may never create a person record.

### 4.3 Sequence enrollment

1. Seller selects eligible contacts.
2. Preflight evaluates: suppression, jurisdiction policy, business-purpose relevance, source eligibility, email verification, active deal, recent touches, mailbox health, quiet hours, duplicate enrollment.
3. Seller chooses an approved sequence and sending mailbox.
4. System previews all scheduled steps and personalization fields.
5. P0 defaults to human approval for the first email and all manual tasks. Auto-send may be enabled per template only after deliverability and policy review.
6. Scheduler creates idempotent jobs.
7. Any reply, unsubscribe, hard bounce, meeting, manual stop, or account disqualification cancels pending steps immediately.

### 4.4 Deal management

A deal belongs to one account, one pipeline, one current stage, one owner, and may have multiple contacts. Stage changes create immutable history.

Required universal fields:

- motion/pipeline;
- amount and amount confidence;
- expected close date;
- primary contact and buying roles;
- next step and due date;
- source/campaign;
- stage-specific fields;
- loss reason or win reason at closure.

Closing a sale does **not** keep the deal open through delivery. A closed-won deal creates a separate fulfillment handoff or external project link.

### 4.5 Privacy and correction

1. Request arrives through form, email, vendor list, or staff entry.
2. Data steward verifies identity proportionately.
3. System locates matches across contacts, identities, messages, exports, and vendor identifiers.
4. A processing hold stops all new outreach.
5. The request is completed, denied with a documented basis, or escalated.
6. Deletion or correction propagates to derived scores, search documents, queues, and permitted downstream systems.
7. A minimal hashed suppression token may remain where permitted so the person is not re-imported.

---

## 5. Pipeline state machines

Stage names and required fields are configuration, not hard-coded enums.

### 5.1 Education pipeline

| Stage | Exit condition | Required evidence |
|---|---|---|
| Target | Account merits human qualification | fit reason, owner |
| Qualified institution | Credible use case and adult stakeholder hypothesis | institution type, use case, buying roles |
| Discovery | Discovery completed or scheduled | needs, current state, timeline |
| Stakeholder map | Buying group substantially mapped | champion, budget owner, technical/procurement path |
| Program design | Bundle/pilot/program defined | scope, quantity, space/IT needs |
| Budget & procurement | Funding and purchase route understood | budget source, fiscal timing, procurement path |
| Proposal / pilot | Formal proposal or pilot presented | amount, proposal date, success criteria |
| Contract review | Approval/legal/PO process active | decision date, blockers |
| Closed won | Commercial commitment received | amount, signature/PO, handoff owner |
| Closed lost | No active buying path | standardized loss reason, competitor/no-decision detail |

Recommended loss reasons: no budget, timing/fiscal-year, priority changed, no champion, procurement barrier, technical/space constraint, competitor, built internally, unresponsive after agreed process, duplicate, poor fit.

### 5.2 Bespoke equipment pipeline

| Stage | Exit condition |
|---|---|
| New inquiry / target | Owner accepts the lead |
| Technical consultation | Use case, room/site, hardware preference, budget, and target date captured |
| Configuration | Proposed configuration and service scope complete |
| Quote sent | Priced quote delivered with expiry |
| Decision / financing | Objections, financing, and decision date understood |
| Deposit / PO pending | Commercial acceptance; payment or PO outstanding |
| Closed won | Deposit, payment, or binding PO received |
| Closed lost | Standardized reason captured |

After win, create an `installation_project` or external-project reference with logistics, setup, training, and support milestones. Do not distort sales forecasting with fulfillment stages.

### 5.3 Live activation pipeline

| Stage | Exit condition |
|---|---|
| Target / inbound brief | Event and buyer are plausible |
| Brief qualified | Date, venue, attendance, goals, footprint, budget band captured |
| Feasibility | Inventory, staffing, shipping, venue requirements, and date are viable |
| Concept & quote | Activation concept and price delivered |
| Vendor onboarding / legal | Procurement, insurance, legal, and brand requirements active |
| Deposit / contract pending | Commercial intent confirmed |
| Scheduled — closed won | Signed agreement/deposit; delivery handoff created |
| Closed lost | Reason and next-event date captured |

An activation project should hold run-of-show, staffing, travel, equipment, creative assets, insurance, and post-event results outside the deal pipeline.

---

## 6. Data model

The detailed PostgreSQL starter schema is included in `schema.sql`. The model below defines the engineering contract.

### 6.1 Identity and account hierarchy

**Workspace** → users, teams, policies, integrations.

**Account**

- canonical name and normalized domain;
- account type and sub-type;
- parent account and hierarchy type;
- location and territory;
- NCES school/district identifiers or IPEDS UNITID when applicable;
- public/private, institution level, enrollment, company size, industry;
- lifecycle status, owner, motion eligibility;
- last verified time and data-quality state.

School, district, campus, parent company, agency, venue, and brand must be distinct accounts linked by relationships. Do not flatten a district into a text field on a school.

**Contact**

- name and business contact channels;
- current employment record;
- adult-business-contact assertion and verification basis;
- title, seniority, department, and motion-specific buying role;
- email verification status and time;
- jurisdiction/region, source, confidence, and freshness;
- suppression and privacy state.

Rules:

- never merge contacts on name alone;
- email match is strong only after normalization and employment validation;
- preserve multiple employments and the source history;
- never create a student/minor contact;
- role inboxes such as `procurement@` are contacts of type `role_address`, not people.

### 6.2 Provenance is a first-class object

Every externally derived field must be explainable through:

**Source system**

- owner, source type, base URL;
- license/contract and permitted purposes;
- collection method;
- robots/terms review dates;
- allowed fields and retention;
- deletion/correction procedure;
- active/paused/blocked state.

**Source record**

- canonical URL or licensed record ID;
- fetched/received time;
- response/content hash;
- parser version;
- legal basis/purpose tag;
- raw payload location where retention is permitted.

**Field evidence**

- entity, field, observed value;
- source record;
- observed and expiry dates;
- confidence;
- superseded/retracted state.

The canonical entity is a projection of current evidence. Conflicting evidence is not silently overwritten.

### 6.3 Revenue objects

- `saved_search`, `list`, `list_member`;
- `signal`, `signal_evidence` for general CRM evidence;
- `intent_event`, `intent_event_account_resolution`, `intent_feature_definition`, `intent_feature_value`;
- `intent_model_version`, `intent_score_snapshot`, `intent_score_reason`, `intent_outcome`, `intent_feedback`;
- `pipeline`, `stage`, `deal`, `deal_contact`, `deal_stage_history`;
- `sequence`, `sequence_version`, `sequence_step`, `enrollment`, `scheduled_step`;
- `mailbox`, `message`, `message_event`, `meeting`;
- `task`, `note`, `activity`;
- `suppression`, `privacy_request`, `audit_event`;
- `import_job`, `import_row_error`, `export_job`;
- `fulfillment_handoff` or external project reference.

### 6.4 Search document

Start with PostgreSQL:

- exact indexes on workspace, owner, type, domain, NCES/IPEDS ID, lifecycle, stage;
- trigram index for normalized names;
- GIN full-text document for name, aliases, summary, and verified evidence text;
- materialized `account_search_document` refreshed by an outbox consumer;
- keyset/cursor pagination, never large `OFFSET`.

Add OpenSearch only when measured p95 search latency exceeds 500 ms at expected concurrency or relevance/faceting needs cannot be met without excessive database load.

---

## 7. Data acquisition and stewardship

### 7.1 Source ladder

| Tier | Examples | Default treatment |
|---|---|---|
| A: first-party/client | CRM history, forms, site events, emails, meetings, quotes, event leads | Highest confidence; honor consent/purpose and retention |
| A: authoritative public | NCES CCD, IPEDS, official institution/company sites, public board/procurement pages | Import/crawl only under source policy; preserve provenance |
| A: licensed | Email verification, company identification, account-intent feed | Contract controls fields, use, retention, deletion, and sharing |
| B: curated manual | Conference list, partner referral, seller research, permitted CSV | Validate on import; record uploader and original source |
| C: prohibited/unapproved | Authenticated scraping, broker dump without rights, student lists, personal search histories | Reject and audit |

NCES’s Common Core of Data is the appropriate seed for U.S. public schools and districts. As of the research date, NCES published 2025–26 preliminary directory files on July 14, 2026; the snapshot reflects fall 2025 and spring 2026 state submissions. IPEDS provides downloadable higher-education files. [S13–S16]

### 7.2 Crawl policy

The crawler must:

1. crawl only allowlisted domains and URL patterns;
2. use a truthful named user agent with a contact address;
3. fetch and honor robots rules, rate limits, `Retry-After`, and conditional requests;
4. treat robots as a crawler-control protocol, **not** as legal permission; RFC 9309 explicitly says it is not access authorization. [S17]
5. retain the applicable terms/license review in the source registry;
6. never log in, bypass controls, rotate identities to evade limits, or solve CAPTCHAs;
7. collect facts, identifiers, and short evidence snippets—not wholesale page copies;
8. exclude student rosters, youth profiles, residential details, and sensitive data;
9. quarantine uncertain matches and parser changes;
10. support source pause, retraction, and deletion propagation.

Do not scrape LinkedIn. Its current User Agreement prohibits software, scripts, robots, crawlers, plugins, or other technology used to scrape or copy profiles and other service data. Its crawling terms require express permission. [S18–S19]

### 7.3 Refresh and staleness

Suggested default time-to-live:

| Field/evidence | Refresh | Stale treatment |
|---|---:|---|
| Suppression/privacy state | Immediate | Never bypass |
| Employment/title | 30–90 days | Warn before outreach |
| Email verification | 30 days before automated send | Reverify or manual review |
| Event/RFP/job signal | Daily–weekly until expiry | Close at event/deadline |
| Website event | Real time | Decay by configured half-life |
| Enrollment/size/directory facts | Annual release | Show data-year label |
| General company profile | 90–180 days | Lower confidence |

### 7.4 Matching

Use deterministic keys first:

- normalized domain;
- NCES LEA/school IDs;
- IPEDS UNITID;
- licensed provider ID;
- exact verified business email.

Fuzzy name/address matching may propose a merge but may not auto-merge below a high confidence threshold. Parent-child suggestions require a review queue. Every merge must be reversible through an alias/redirect record.

---

## 8. Buying intent: what it is and what this system should implement

### 8.1 Correct the mental model

Buying intent is not a list of employees and their Google searches.

Apollo’s live July 2026 documentation says intent is at the company level, not the individual level. It describes Bombora topic research across publisher sites and exposes a company score; it also warns that people at the company may not have been involved. Apollo says its current 0–100 signal uses frequency, trend, and recency. [S1–S2] Apollo’s website-visitor feature likewise identifies visiting companies and page activity after a site tag is installed. [S20]

Bombora describes a consented B2B publisher data cooperative, company/domain resolution, a relative baseline, and measures such as number of users, frequency, and depth. Those are vendor claims that require contractual and technical diligence. [S21–S22]

Google Ads does not provide a sales CRM with named people’s search histories. The product must never label a person as having searched for a topic unless that person knowingly performed a first-party, authenticated action and the privacy notice allows that use.

### 8.2 July 2026 topic-catalog finding

The live B2B taxonomy downloaded through the topic catalog linked by Apollo contained 21,632 rows and was labeled **Bombora Taxonomy – Jul-2026**.

Useful broad topics included:

- Computer & Video Games;
- Educational Games;
- Colleges & Universities;
- Higher Education;
- Primary & Secondary Schooling (K–12);
- STEAM Education;
- Audience Engagement;
- Corporate Entertainment;
- Event Planning and Launch Events;
- Sponsorship Sales and Sports Sponsorships;
- Brand Activation, Sponsorship, Event Marketing, Experiential Marketing, Gamification, EdTech, and Trade Shows/Events.

No explicit topic matched `esport`, `e-sport`, `sim racing`, or `racing simulator`.

**Conclusion:** a paid generic intent feed may add broad context, but it cannot be the foundation of this niche score without a vendor match-rate test. Run a historical-account and live pilot before purchase.

### 8.3 Separate the outputs

Do not collapse suitability, activity, evidence quality, and permission into one number:

| Output | Meaning |
|---|---|
| `fit_score` | How well the account matches one of the three offers |
| `intent_strength` | Strength, specificity, and recency of observed demand evidence |
| `engagement_score` | Direct first-party or seller interaction |
| `intent_confidence` | Trust in account resolution, source, freshness, and evidence completeness |
| `priority_score` | Operational rank for the seller queue |
| `eligibility` | Policy result: eligible, review, quarantine, or ineligible |

Compute them per **account × motion × score time × version**. A school can have education intent without activation intent. Eligibility overrides every score.

### 8.4 Intent strength

Use four evidence categories with explicit caps:

| Category | Cap |
|---|---:|
| Explicit hand-raise: consultation, quote, configuration, availability, program planning | 45 |
| First-party high-intent behavior | 25 |
| Official/public buying trigger | 20 |
| Licensed third-party account intent | 10 |

For each signal:

```text
raw =
  base_weight × normalized_value × decay
  × source_reliability × identity_confidence
  × topic_specificity × novelty

category_points = cap × (1 - exp(-sum(raw) / cap))
intent_strength = round(clamp(sum(category_points), 0, 100))
```

Saturation and source-family caps prevent repeated or correlated weak observations from overwhelming one strong event. Unresolved or conflicted account matches contribute zero. Machine activity contributes zero. Static firmographics remain in fit.

Start licensed intent with a maximum 10-point contribution. Raise it only if a prospective holdout shows that the feed finds additional qualified opportunities beyond first-party and public evidence.

### 8.5 Confidence and breadth

Show confidence beside intent:

```text
confidence =
  0.40 × identity_quality
  + 0.25 × source_quality
  + 0.20 × freshness_quality
  + 0.15 × evidence_completeness
```

Cap confidence for weak identity, a single broad vendor signal, or missing evidence. Confidence is evidence trust, not purchase probability.

Only known adult business roles from forms, replies, meetings, or permitted CRM records count as buying-group breadth. A vendor’s visitor estimate remains a vendor-estimated activity band. Sessions, devices, and pageviews never become invented people or departments.

### 8.6 Signal decay

Each signal contributes:

```text
decayed_value = base_weight × exp(-ln(2) × age_days / half_life_days)
```

Suggested half-lives:

- quote request or meeting: 30 days;
- proposal/board/RFP/procurement event: until deadline, then 14-day post-deadline decay;
- high-value site behavior: 14 days;
- event announcement: through event date;
- job posting or program launch: 45 days;
- generic news or broad licensed intent: 14 days;
- static fit data: no decay; annual freshness rule instead.

Cap repeated actions by the same pseudonymous visitor/session and page category. Ten refreshes must not equal ten people. If a provider reports company-level volume or breadth, store the vendor’s exact metric and confidence—never translate it into invented departments.

### 8.7 Motion-specific signals

**Education**

- official esports, racing, STEAM, CTE, engineering, or career-pathway program page;
- new esports/CTE/STEM role;
- board agenda/minutes, capital plan, grant, procurement notice, RFP, or lab announcement;
- competition registration or relevant partner referral;
- first-party education-bundle, case-study, curriculum, pricing, or consultation behavior;
- stakeholder reply and multi-role meeting participation.

**Equipment**

- configurator completion, saved configuration, quote, consultation, financing, site survey;
- repeated high-intent pricing/install/support activity;
- verified target date, space, use case, and budget;
- referral from racing community, team, venue, or existing customer.

**Activation**

- official event date, sponsorship package, exhibitor announcement, agency/producer brief;
- experiential, sponsorship, partnerships, event, or venue-operations hiring;
- activation case-study, footprint, availability, quote, or logistics activity;
- procurement/vendor onboarding and date feasibility.

### 8.8 Routing, outcomes, and calibration

Initial priority:

```text
priority =
  0.35 × fit
  + 0.45 × intent
  + 0.15 × engagement
  + 0.05 × relationship
  - operational_penalties
```

| Tier | Initial rule | Default action |
|---|---|---|
| P1 | priority ≥75 and confidence ≥60, or qualified explicit hand-raise | Human review today |
| P2 | priority ≥50 and confidence ≥50 | Review within three business days |
| P3 | priority ≥35 | Nurture or research |
| Monitor | priority <35 | No automated outbound |
| Steward review | unresolved/conflicted or below confidence gate | Resolve evidence |

Every score view must show:

- all component scores, eligibility, stage, and score version;
- last calculated time;
- top positive and negative reasons;
- evidence links, identity method, confidence, and observed dates;
- caveats and missing data;
- seller feedback: useful / wrong account / wrong timing / bad evidence.

Define accuracy against two frozen outcomes: qualified interest within 30 days and closed-won within 180 days. Features must precede `score_at`; use chronological, account-grouped train/calibration/test periods.

Run the rules in shadow mode first. Do not train a production model before there are stable labels, at least 2,000 eligible point-in-time snapshots, at least 200 positive qualified-interest outcomes, and six months of history. Start with logistic regression, calibrate on a separate later period, and test once on the newest untouched period. A score must never be shown as a probability until it is calibrated for a named outcome. Current calibration guidance recommends a disjoint calibration set and notes that isotonic calibration tends to overfit on much fewer than about 1,000 calibration samples. [S39]

Evaluate precision@K, recall@K, lift@K, average precision, outcomes by score decile, account-match precision, source ablation, subgroup performance, Brier/log loss, calibration, and drift. [S40–S41] The model must beat a fit-only baseline and the versioned rules at the real seller queue size.

The dedicated *Buyer-Intent Engine Engineering Specification* and its JSON schema, SQL migration, YAML rules, TypeScript reference math, and golden CSV cases are the authoritative implementation contract.

---

## 9. Sequencing and mailbox engineering

### 9.1 Sequence model

A sequence is versioned. Published versions are immutable. An enrollment points to one version and one mailbox.

Step types:

- `email_auto` — disabled by default until approved;
- `email_review` — draft generated from approved template, seller reviews;
- `call_manual`;
- `research_manual`;
- `social_manual` — reminder only, no automated platform action;
- `wait`;
- `branch` — reply/meeting/bounce/status condition.

### 9.2 Scheduler guarantees

- Use a database transaction plus outbox when an enrollment or stage change schedules work.
- Give every scheduled action an idempotency key such as `enrollment_id:step_id:attempt`.
- Lock due jobs with `FOR UPDATE SKIP LOCKED`.
- Re-check eligibility at send time, not only at enrollment.
- Write provider request ID and message ID before marking sent.
- Treat Microsoft Graph `202 Accepted` as accepted for processing, not delivered. [S23]
- Reconcile provider events and inbox changes; never infer delivery from the API response alone.
- Cancel pending work atomically when a stop condition arrives.
- Retry only transient failures with bounded exponential backoff.
- Send in the mailbox owner’s configured local schedule; preserve recipient-local quiet-hour data for calls.

### 9.3 Mail provider approach

Use OAuth and provider APIs. Gmail supports sending via `messages.send` or `drafts.send` with MIME content; Microsoft Graph supports `/me/sendMail` and `/users/{id}/sendMail`, with `Mail.Send` as the least-privileged application permission listed for that call. [S23–S24]

Recommended P0:

- connect one Google Workspace **or** Microsoft 365 tenant first;
- use draft/review mode;
- request the minimum scopes needed for send and reply detection;
- encrypt refresh tokens with a managed key and never expose them to the browser;
- document app verification requirements early—Google may require verification for sensitive/restricted scopes depending on deployment and use. [S25]

### 9.4 Stop conditions

Stop a contact’s enrollment on:

- any human reply, unless classified as an automatic response;
- unsubscribe or any reasonable “do not contact” request;
- hard bounce, blocked address, spam complaint;
- meeting booked;
- manual stop or disqualification;
- contact leaves the account;
- account becomes suppressed or has an active opportunity that conflicts with the sequence.

An out-of-office response pauses until the return date where reliably parsed; otherwise it creates a review task.

### 9.5 Deliverability controls

Google’s current sender requirements call for SPF or DKIM for all senders, valid forward/reverse DNS, TLS, RFC-compliant formatting, and spam rates below 0.3%; Google recommends staying below 0.1%. Senders above roughly 5,000 messages per day to Gmail accounts face additional SPF, DKIM, DMARC, alignment, and one-click unsubscribe requirements. [S26]

Ship:

- domain-authentication checklist;
- mailbox/domain daily caps that begin low;
- per-recipient and per-account frequency caps;
- bounce and complaint circuit breakers;
- `List-Unsubscribe` and `List-Unsubscribe-Post` for applicable subscription/bulk mail;
- visible unsubscribe or clear reply-to-opt-out path;
- suppression across every mailbox and sequence;
- no purchased list ingestion without documented rights, source, and approval.

Do not optimize to opens. Report delivery, human reply, positive reply, meeting, opportunity, and revenue.

---

## 10. Compliance, privacy, and responsible data controls

### 10.1 Launch posture

For the U.S. pilot:

- business-relevant email only;
- adult staff/business contacts only;
- manual call tasks only;
- no automated/prerecorded calls or SMS;
- no sensitive data;
- no authenticated or prohibited scraping;
- clear identity, accurate subject/from fields, physical mailing address, and working opt-out;
- suppression enforced before every send/export;
- privacy notice describes sources, purposes, rights, retention, and sharing;
- vendor contracts cover permitted use, security, corrections, deletion, and assistance.

### 10.2 Key current requirements to design for

**U.S. commercial email.** The FTC states CAN-SPAM applies to B2B commercial email and requires accurate headers and subject lines, identification as an advertisement where applicable, a valid physical postal address, a clear opt-out, and honoring opt-outs within 10 business days. The sender remains responsible for vendors acting on its behalf. [S27]

**Calls and texts.** Current 47 CFR §64.1200 contains telemarketing, do-not-call, consent-revocation, timing, identification, and recordkeeping requirements. It requires reasonable revocations to be honored within no more than 10 business days in covered circumstances. [S28] The safe MVP choice is no automated calls or texts; call steps are manual tasks with suppression and policy checks.

**California data brokers.** California’s DROP system became available to consumers January 1, 2026, and registered data brokers begin processing DROP requests August 1, 2026. A business that knowingly collects and sells personal information about consumers with whom it lacks a direct relationship may be a data broker. [S29–S30] A single-client internal tool that does not sell personal information may fall outside that definition, but counsel must review the actual entities, data flows, and contracts.

**EU/UK prospects.** Personal data rules still apply to professional contact details. Legitimate interest requires necessity and balancing; people have the right to object to direct marketing, and processing for that purpose must stop. The UK distinguishes some corporate-subscriber email scenarios from sole traders and individual subscribers, but UK GDPR duties still apply. [S31–S34] Do not enable EU/UK automated outreach until counsel has approved the legal basis, notice timing, channel policy, and records.

**Education context.** The system’s customers may serve minors, but the revenue database must not. Do not ingest student names, emails, rosters, competition profiles, academic records, or household data. Institution-level facts and adult employee business contacts are sufficient for prospecting.

### 10.3 Enforcement order

Before every communication or export:

1. Is the workspace and user authorized?
2. Is the person/account/channel suppressed?
3. Is the person an adult business contact or approved role address?
4. Is the channel permitted in the recipient’s jurisdiction and source context?
5. Is the purpose relevant and documented?
6. Is the contact/source fresh enough?
7. Are frequency and mailbox health within policy?
8. Is there an active deal, complaint, bounce, or reply that should block this action?

A high score never overrides a failed policy gate.

### 10.4 Minimum audit events

Log:

- login, role, integration, export, and policy changes;
- import source and actor;
- record merge/split;
- field-evidence change;
- score version and recalculation;
- enrollment and cancellation;
- send attempt/result and provider IDs;
- suppression/privacy request actions;
- pipeline/stage/value/close-date changes;
- bulk edits and deletions.

Audit logs must be append-only, time-synchronized, access-controlled, and retained under policy.

---

## 11. Reference architecture

### 11.1 Small-team architecture

```text
Web app
  |
API / modular monolith
  |---- PostgreSQL (system of record + initial search)
  |---- Object storage (permitted imports/evidence)
  |---- Job queue / scheduler
  |       |---- ingestion worker
  |       |---- scoring worker
  |       |---- mailbox/sync worker
  |       `---- retention/privacy worker
  |
  |---- Google Workspace or Microsoft Graph
  |---- licensed data/verification providers
  `---- observability + secrets/KMS
```

Practical default:

- TypeScript API using the team’s established framework;
- React/Next.js web app;
- PostgreSQL 16+;
- `pg-boss`, BullMQ/Redis, or equivalent durable queue; consider Temporal only when orchestration complexity justifies it;
- managed object storage;
- managed secret store/KMS;
- OpenTelemetry-compatible logs, traces, and metrics.

Do not split into microservices at the start. Use modules and an outbox so workers can be separated later.

### 11.2 Module boundaries

- Identity/RBAC
- Accounts and contacts
- Evidence/source registry
- Search/lists
- Signals/scoring
- Pipelines/deals
- Sequences/mailboxes
- Activities/tasks
- Imports/exports
- Privacy/suppression
- Reporting

Cross-module changes publish durable events through an outbox. Consumers are idempotent.

### 11.3 API conventions

The included `openapi.yaml` defines the core surface. Apply these conventions:

- `/v1` version prefix;
- cursor pagination;
- RFC 9457 problem details for errors;
- `Idempotency-Key` on external-effect writes;
- optimistic concurrency with `version` or `If-Match`;
- UTC timestamps in ISO 8601;
- normalized E.164 phones and lowercase email/domain fields;
- webhook signature verification, replay window, and event-ID deduplication;
- explicit sparse-field permissions on export.

### 11.4 Security baseline

- SSO/MFA for staff;
- least-privilege OAuth scopes;
- tokens encrypted by managed KMS and isolated from app logs;
- row-level workspace isolation plus server authorization;
- TLS in transit, encryption at rest, secret rotation;
- content-security policy, secure cookies, CSRF protection, rate limits;
- dependency and container scanning;
- signed imports/exports or short-lived download URLs;
- daily encrypted backups and restore drills;
- documented RPO/RTO;
- incident response and vendor inventory;
- no raw email bodies in analytics logs;
- automated cross-tenant access tests.

Use OWASP ASVS as the application-security acceptance framework.

---

## 12. UI specification

### 12.1 Main navigation

1. Home / action queue
2. Accounts
3. Contacts
4. Lists / saved searches
5. Signals / intent
6. Sequences
7. Tasks
8. Deals
9. Reports
10. Admin

### 12.2 Home

Show:

- P1 accounts with new evidence;
- tasks due/overdue;
- deals without a next step;
- deals aging beyond stage SLA;
- replies requiring action;
- data/privacy exceptions;
- mailbox health warnings.

### 12.3 Account 360

Header: name, type, hierarchy, owner, territory, lifecycle, score/tier, suppression.

Tabs:

- overview and reason cards;
- buying group;
- signals/evidence;
- activity timeline;
- deals;
- tasks/notes;
- data provenance.

The score card must answer “why now?” in one glance.

### 12.4 Deal board

- choose pipeline;
- Kanban and table views;
- cards show account, amount, expected close, next step, stage age, missing required fields;
- drag requires validation; rejected moves explain what is missing;
- closed-lost form requires a reason;
- bulk stage changes disabled by default.

### 12.5 Sequence builder

- immutable version preview;
- step type, timing, sending window, template;
- stop rules always visible;
- estimated recipient count after policy gates;
- test contact and dry-run mode;
- approval status and owner;
- no hidden auto-enrollment.

---

## 13. Reporting and model evaluation

### 13.1 Data and operations

- target-account coverage by motion/territory;
- percentage with current source evidence;
- adult buying-role coverage;
- stale contact and verification rate;
- import error/duplicate/merge rate;
- privacy request SLA;
- suppression-blocked attempts;
- mailbox bounce, complaint, and authentication health.

### 13.2 Funnel

- contacted → human reply → positive reply → meeting held → opportunity → won;
- count and rate by motion, source, seller, sequence, template, and cohort;
- pipeline amount, weighted forecast, stage age, slipped close date;
- win/loss reason and sales-cycle duration;
- won amount and contribution margin where available.

### 13.3 Score quality

At least monthly:

- conversion by score decile;
- top-decile lift versus baseline;
- calibration: predicted/priority tier versus observed opportunity rate;
- signal ablation: outcomes with/without each reason;
- false-positive review;
- performance by motion, account type, geography, and source;
- score stability and data freshness.

Do not claim causation from sequence or intent attribution. Use cohort comparisons and document selection effects.

---

## 14. Delivery plan for one engineer

Assumption: one experienced full-stack engineer, part-time product owner, access to a designer for a short review, and no attempt to build an enrichment data business. A credible pilot is **12–16 weeks**, depending on existing auth, website, infrastructure, and mailbox environment.

| Phase | Duration | Outcome |
|---|---:|---|
| 0. Decisions and samples | 1 week | Exact company/site, users, territories, historical CSVs, mailbox provider, pipeline/stage sign-off, source register |
| 1. Foundation | 2 weeks | Workspace/RBAC, schema/migrations, audit, imports, account hierarchy, contacts, suppression |
| 2. Prospecting | 2 weeks | Search, filters, lists, account/contact profiles, provenance UI, NCES/IPEDS seed |
| 3. CRM | 2 weeks | Configurable pipelines, stage validation/history, tasks, notes, timeline, basic reports |
| 4. Sequencing | 2–3 weeks | Mailbox OAuth, draft/review email, manual tasks, scheduler/outbox, stop rules, provider sync |
| 5. Signals and score | 2 weeks | First-party/public signals, scoring config/versioning, reason UI, feedback |
| 6. Hardening and pilot | 2–4 weeks | Security/privacy/deliverability review, migration rehearsal, load/recovery tests, 3–5 user pilot |

### 14.1 Build order

Build the source registry, suppression, account hierarchy, and audit log before crawlers and automation. Build the pipeline before advanced scoring so the team begins collecting clean outcomes. Build email in review mode before auto-send.

### 14.2 Pilot design

1. Import 200–1,000 known target accounts plus all historical wins/losses.
2. Hand-label 100 accounts across the three motions.
3. Compare rule-score ranking with seller judgment and prior outcomes.
4. Run 6–8 weeks with a small approved user group.
5. Review every hard bounce, complaint, wrong-person case, bad match, false signal, and closed outcome.
6. Approve auto-send or paid intent only if evidence justifies it.

---

## 15. Definition of done

The `acceptance-tests.md` file contains the runnable product checklist. Release is blocked unless:

- no cross-workspace access is possible;
- suppressed contacts cannot be sent, queued, reimported, or exported for outreach;
- a reply/unsubscribe/bounce cancels pending sequence work before the next step;
- retries cannot duplicate sends;
- every scored reason has a permitted source and observed date;
- company-level signals never become named-person claims;
- student/minor fixtures are quarantined;
- stage changes are validated and historized;
- closed-won creates a handoff while the sales deal remains terminal;
- imports are idempotent and merge suggestions are reversible;
- backups restore successfully;
- mailbox authentication and circuit breakers pass;
- privacy deletion/correction propagates to search, queues, and derived scores.

---

## 16. Decisions the product owner must make before coding

1. Confirm the exact client URL and legal entity.
2. Confirm launch countries/states and whether only U.S. outreach is allowed initially.
3. Choose Google Workspace or Microsoft 365 for P0.
4. Provide historical account, contact, activity, deal, win/loss, and suppression exports.
5. Approve the three pipeline stage definitions and required fields.
6. Define service geography, account-size bands, minimum deal thresholds, and disqualifiers by motion.
7. List the adult buyer roles and acceptable contact sources.
8. Approve the source registry and explicitly ban unapproved sources.
9. Provide the physical mailing address, privacy contact, and approved outreach identity.
10. Choose the fulfillment handoff destination after a win.
11. Name the privacy/data steward and the person authorized to approve templates and automation.
12. Decide whether any licensed intent/company-identification vendor will receive a time-boxed pilot.

---

## 17. Source register

The original platform/source audit used live pages and live downloadable files on July 23, 2026. Buyer-intent sources were revalidated or added from live pages on July 28, 2026. No search-result metadata or cached page excerpt is used as substantive evidence in this blueprint.

**Apollo product behavior**

- **S1.** Apollo, “Buying Intent Overview,” updated July 2, 2026: https://knowledge.apollo.io/hc/en-us/articles/8047704465933-Buying-Intent-Overview
- **S2.** Apollo, “Use Buying Intent to Prioritize Prospects,” updated May 14, 2026: https://knowledge.apollo.io/hc/en-us/articles/8135721478925-Use-Buying-Intent-to-Prioritize-Prospects
- **S3.** Apollo, “Search Filters Overview”: https://knowledge.apollo.io/hc/en-us/articles/4412665755661-Search-Filters-Overview
- **S4.** Apollo, “Search for Companies”: https://knowledge.apollo.io/hc/en-us/articles/4412658766477-Search-for-Companies
- **S5.** Apollo, “Search for People”: https://knowledge.apollo.io/hc/en-us/articles/4412658716941-Search-for-People
- **S6.** Apollo, “Create a Sequence”: https://knowledge.apollo.io/hc/en-us/articles/4409231193101-Create-a-Sequence
- **S7.** Apollo, “Access and Manage Deals”: https://knowledge.apollo.io/hc/en-us/articles/27945345029645-Access-and-Manage-Deals
- **S8.** Apollo, “Set Up Deals”: https://knowledge.apollo.io/hc/en-us/articles/40691781463437-Set-Up-Deals
- **S20.** Apollo, “Track Website Visitors to Prioritize Prospects,” updated March 11, 2026: https://knowledge.apollo.io/hc/en-us/articles/20544185285389-Track-Website-Visitors-to-Prioritize-Prospects

**Target-company context**

- **S9.** INIT ESPORTS: https://www.initesports.gg/
- **S10.** INIT ESPORTS, Car Sim: https://www.initesports.gg/carsim
- **S11.** INIT ESPORTS, White Glove Service: https://www.initesports.gg/whitegloveservice
- **S12.** INIT ESPORTS, Sim 4 STEM: https://www.initesports.gg/post/sim-4-stem-launches-at-girl-scouts-of-central-indiana

**Education account data**

- **S13.** National Center for Education Statistics, Common Core of Data: https://nces.ed.gov/ccd/
- **S14.** NCES, CCD data files: https://nces.ed.gov/ccd/files.asp
- **S15.** NCES, 2025–26 CCD preliminary directory files, released July 14, 2026: https://nces.ed.gov/use-work/dataset/2025-26-common-core-data-ccd-preliminary-directory-files
- **S16.** NCES, IPEDS data and downloads: https://nces.ed.gov/ipeds/ and https://nces.ed.gov/ipeds/help/view/complete-data-files

**Data collection and intent**

- **S17.** RFC Editor, RFC 9309, Robots Exclusion Protocol: https://www.rfc-editor.org/rfc/rfc9309.html
- **S18.** LinkedIn User Agreement, effective November 3, 2025: https://www.linkedin.com/legal/user-agreement
- **S19.** LinkedIn Crawling Terms: https://www.linkedin.com/legal/crawling-terms
- **S21.** Bombora, Our Data: https://bombora.com/our-data/
- **S22.** Bombora, Intent: https://bombora.com/intent/
- **Live topic file analyzed.** Bombora B2B topic download: https://sentry.bombora.com/v2/surge/downloadtopics?type=b2b
- **S35.** G2, “Buyer Intent,” updated June 25, 2026: https://documentation.g2.com/docs/buyer-intent
- **S36.** Google Analytics, “Recommended events”: https://support.google.com/analytics/answer/9267735
- **S37.** Google for Developers, “Google Analytics Measurement Protocol,” updated June 8, 2026: https://developers.google.com/analytics/devguides/collection/protocol/ga4
- **S38.** Google for Developers, “Send events to Google Analytics,” updated June 11, 2026: https://developers.google.com/analytics/devguides/collection/protocol/ga4/sending-events
- **S39.** scikit-learn 1.9.0 documentation, “Probability calibration”: https://scikit-learn.org/stable/modules/calibration.html
- **S40.** scikit-learn 1.9.0 documentation, “Precision, recall and F-measures”: https://scikit-learn.org/stable/modules/model_evaluation.html#precision-recall-f-measure-metrics
- **S41.** scikit-learn 1.9.0 documentation, `brier_score_loss`: https://scikit-learn.org/stable/modules/generated/sklearn.metrics.brier_score_loss.html

**Mailbox and deliverability**

- **S23.** Microsoft Graph, `user: sendMail`: https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0
- **S24.** Google for Developers, Sending Email with the Gmail API: https://developers.google.com/workspace/gmail/api/guides/sending
- **S25.** Google Identity, OAuth sensitive/restricted-scope verification, updated July 17, 2026: https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
- **S26.** Google, Email sender guidelines: https://support.google.com/a/answer/81126

**Law and regulator guidance**

- **S27.** U.S. Federal Trade Commission, CAN-SPAM compliance guide: https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business
- **S28.** eCFR, 47 CFR §64.1200: https://www.ecfr.gov/current/title-47/chapter-I/subchapter-B/part-64/subpart-L/section-64.1200
- **S29.** California Privacy Protection Agency, Data Broker Registry: https://cppa.ca.gov/data_broker_registry/
- **S30.** California Privacy Protection Agency, Data Brokers: https://cppa.ca.gov/data_brokers/
- **S31.** European Commission, legal grounds for processing: https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/legal-grounds-processing-data_en
- **S32.** European Commission, objections to direct marketing: https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/dealing-requests-individuals/what-happens-if-someone-objects-my-company-processing-their-personal-data_en
- **S33.** UK Information Commissioner’s Office, business-to-business marketing: https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/business-to-business-marketing/
- **S34.** UK Information Commissioner’s Office, direct marketing using electronic mail, updated April 28, 2026: https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-direct-marketing-using-electronic-mail/

---

## 18. Handoff package

Files delivered with this blueprint:

- `sim-racing-revenue-os-engineering-blueprint.docx` — polished handoff document;
- `sim-racing-revenue-os-engineering-blueprint.pdf` — fixed-layout reading copy;
- `sim-racing-revenue-os-engineering-blueprint.md` — editable source;
- `buyer-intent-engineering-spec.docx` — dedicated buyer-intent implementation guide;
- `buyer-intent-engineering-spec.pdf` — fixed-layout buyer-intent reading copy;
- `buyer-intent-engineering-spec.md` — editable buyer-intent source;
- `buyer-intent-event-schema.json` — canonical event ingestion contract;
- `buyer-intent-migrations.sql` — PostgreSQL intent subsystem tables and indexes;
- `buyer-intent-test-vectors.csv` — golden score and policy cases;
- `intent-score-reference.ts` — dependency-free scoring reference;
- `schema.sql` — PostgreSQL starter schema;
- `openapi.yaml` — API contract skeleton;
- `intent-scoring-spec.yaml` — authoritative versioned score configuration;
- `acceptance-tests.md` — release and QA checklist.
