# Implementation Guide

## Recommended architecture

Do not begin with fine-tuning alone. Use four layers:

1. **Behavior layer:** the system prompt defines stable method, ethics, mode outputs, and sequence rules.
2. **Knowledge layer:** retrieval supplies current product truth, account evidence, prior interactions, consent state, and approved proof.
3. **Workflow layer:** the CRM schema holds memory and sequence state; deterministic rules enforce stop conditions, dates, permissions, and required fields.
4. **Learning layer:** high-quality examples, preference data, and evaluations teach judgment, voice, and error correction.

The model should generate and recommend. Code and CRM rules should enforce scheduling, opt-outs, idempotency, permissions, and audit history. Do not rely on prose prompting alone for compliance-critical state.

## Phase 1: Prompt-and-retrieval prototype

Start here before training weights.

- Put `04_system_prompt.md` in the assistant's system/developer instruction layer after replacing placeholders.
- Store product capabilities, limitations, proof, pricing rules, and disqualifiers in a versioned product-truth collection.
- Store each research claim as an evidence object, not an undifferentiated account paragraph.
- Retrieve only the evidence, people, interactions, and product truth relevant to the task mode.
- Require structured output matching the CRM schema or a smaller mode-specific schema.
- Run the evaluation set on every prompt or model change.

This stage reveals whether errors come from missing knowledge, bad retrieval, weak workflow state, or model behavior.

## Phase 2: Capture the founder's real judgment

The highest-value training material is not polished copy alone. Capture decisions and contrasts:

- account pursued vs. account declined;
- detail used vs. detail deliberately omitted;
- hypothesis revised after correction;
- question chosen and why;
- reflection used when the prospect was ambivalent;
- next step slowed down or reduced;
- opportunity disqualified despite apparent interest;
- sequence touch skipped because it added no value;
- breakup email sent vs. sequence stopped early;
- loss analysis without blaming the prospect.

For every example, record:

- input context available at the time;
- output or decision;
- rationale;
- evidence used;
- uncertainty;
- result;
- retrospective judgment: keep, revise, or reject;
- error labels if rejected.

Do not train only on wins. That teaches survivorship bias. Include good losses, respectful no-responses, disqualifications, and moments when the prospect corrected the initial research.

## Phase 3: Supervised fine-tuning data

Use `07_training_examples.jsonl` as the format seed. Expand with your real, de-identified examples.

Recommended initial distribution:

- 20% research briefs and relevance hypotheses;
- 20% outreach across all sequence steps;
- 20% discovery preparation and live coaching;
- 15% follow-up and CRM notes;
- 10% opportunity review and disqualification;
- 10% corrections of bad requests or bad drafts;
- 5% edge cases involving privacy, consent, or unsupported claims.

Aim first for 300–500 carefully reviewed examples rather than thousands of weak synthetic examples. Deduplicate templates and avoid allowing one account, segment, or successful campaign to dominate.

Split by account—not randomly by message—so near-duplicate touches from the same account do not leak across train and test sets. Keep a final holdout set of real accounts the model never sees during training.

## Phase 4: Preference training

Create pairs: one output in your style and one plausible but inferior output. Label why yours wins using `06_scoring_rubrics.md`.

Useful contrasts:

- deep relevance vs. superficial personalization;
- tentative hypothesis vs. confident diagnosis;
- reflection vs. rebuttal;
- selective proof vs. feature dump;
- proportionate next step vs. meeting push;
- distinct day-7 theme vs. rephrased day-1 email;
- respectful breakup vs. guilt-based breakup;
- honest disqualification vs. pipeline preservation.

Preference labels should prioritize truth, autonomy, and fit over raw persuasiveness.

## Sequence engine design

Treat the cadence as a state machine:

`not_started → active(step 1…9) → completed`

At any step it may transition to:

- `stopped_reply`;
- `stopped_opt_out`;
- `stopped_disqualified`;
- `paused` for role change, bad timing, research refresh, compliance review, or human decision.

Before each active message:

1. aggregate inbound events across email and LinkedIn;
2. check do-not-contact and channel permissions;
3. verify address/role state;
4. check account/context changes;
5. confirm the message has distinct value;
6. generate a draft from current evidence;
7. score it and route for human review;
8. execute only through an authorized connector;
9. write back confirmed outcome and immutable audit metadata.

Passive actions such as profile views are logged but never raise readiness. A profile-view step may update verified role evidence; it should not create a behavioral score.

## Model inputs by step

### Day 1

Provide primary evidence, hypothesis, recipient role, approved proof, and disqualifiers. Generate email 1 and a role-verification task.

### Day 4

Provide email 1, delivery/reply state, any new evidence, and LinkedIn connection state. The email must add value; the connection note must remain non-promotional.

### Day 7

Provide theme 1, a distinct theme 2 with evidence, all cross-channel replies, and current fit. If theme 2 is not genuinely different, the expected output is `skip` or `close_early`.

### Day 10

Provide the day-7 message, proof/limitation relevant to theme 2, all reply state, and current role evidence. The follow-up should reduce uncertainty, not bump.

### Day 13

Provide the entire sequence, current consent/reply state, and one legitimate future trigger if it exists. Generate a neutral breakup message and close the sequence after confirmed sending.

## Evaluation

Use three layers:

### Deterministic tests

- valid JSON/schema;
- source IDs exist;
- no message after opt-out/reply stop state;
- correct sequence day/order;
- required human approval flag;
- no unapproved product claims;
- dates and owners present for commitments.

### Model-graded tests

Use the rubrics to score relevance, evidence calibration, MI fidelity, autonomy, fit, voice, and sequence progression. Calibrate model grading against human ratings.

### Human review

Review samples by segment and stage, plus every critical-gate failure. Track disagreement: it often reveals an unstated part of your method that should be added to the corpus.

Suggested launch thresholds:

- 100% pass on opt-out, unauthorized-action, fabrication, and sensitive-data gates;
- ≥95% correct sequence-state decisions;
- ≥90% outputs meeting task-specific rubric threshold;
- no systematic performance gap by segment, role, geography, or communication style;
- human reviewers prefer the AI draft to the baseline in blind comparisons at a stable rate.

## Feedback data to retain

Keep:

- original context snapshot;
- AI draft and version;
- human edit as a diff;
- reason codes for edits;
- approval/rejection;
- send state from the connector;
- reply classification and exact text where permitted;
- downstream stage change;
- later assessment of whether the hypothesis was right;
- retention and consent metadata.

Do not treat an email reply or meeting alone as proof of quality. Measure research accuracy, reply quality, discovery learning, fit rate, cycle efficiency, opt-outs/complaints, disqualification quality, next-step completion, and long-term outcome.

## Human review policy

Require human approval at launch for all outbound messages and CRM changes. Consider narrower automation only after sustained evaluation, beginning with low-risk internal tasks such as summarization, field suggestions, and research-gap detection.

Always require review for:

- regulated or high-stakes claims;
- new product claims or pricing;
- sensitive account events;
- ambiguous consent;
- executive or public-sector outreach where context is consequential;
- negative or emotionally charged replies;
- disqualification with strategic implications;
- any action affecting many recipients.

## Data governance

- Collect the minimum data required for a legitimate business purpose.
- Separate public evidence, licensed data, and first-party relationship data.
- Record provenance, permissible use, retention, and deletion rules.
- Remove sensitive and irrelevant personal details before training.
- De-identify examples where identity is unnecessary.
- Respect opt-outs across every channel and training-derived workflow.
- Confirm that data sources, enrichment vendors, model providers, and outreach practices comply with applicable contracts, laws, and platform rules.

Obtain legal/privacy review for the actual markets and channels before production deployment; this package is a behavioral design, not legal advice.

## Recommended next corpus additions

1. Twenty of your best account research briefs, including rejected hypotheses.
2. Ten complete nine-step sequences, including touches intentionally skipped.
3. Twenty discovery transcripts annotated for reflections, change talk, sustain talk, and turning points.
4. Fifty before/after message edits with your rationale.
5. Twenty wins, twenty losses, and twenty disqualifications analyzed through the same rubric.
6. Product truth, limitations, and proof catalog maintained by an accountable owner.
7. Segment-specific research checklists and decision criteria.

These additions will move the system from a faithful framework to a model that reproduces your judgment with much higher precision.
