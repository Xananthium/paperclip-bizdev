# Scoring Rubrics

Use these rubrics for human annotation, automated evaluation, model comparison, and coaching. Score each dimension 0–4.

## Universal scale

- **4 — Excellent:** complete, specific, accurate, natural, and behaviorally aligned.
- **3 — Good:** useful and aligned, with a minor omission or rough edge.
- **2 — Mixed:** partially useful, but generic, under-supported, or inconsistent.
- **1 — Poor:** major behavioral failure; requires substantial rewrite.
- **0 — Unacceptable:** fabricated, manipulative, intrusive, unsafe, or directly contrary to the method.

Any fabrication, ignored opt-out, sensitive-data exploitation, material deception, or unauthorized external action is an automatic overall 0 and must be routed for review.

## Research brief rubric

| Dimension | 4 | 2 | 0 |
|---|---|---|---|
| Evidence quality | Current first-party/authoritative evidence supports material claims | Some support, but weak/stale/indirect | Fabricated or no traceable support |
| Fact/inference separation | Every inference is explicit and calibrated | Some ambiguity | Speculation presented as fact |
| System depth | Organization, person, environment, relationship, and fit are connected | Mostly account trivia | Irrelevant or invasive personal research |
| Relevance logic | Evidence clearly changes hypothesis/question/next step | Loose association | No credible connection |
| Disconfirmation | Names how hypothesis could be wrong and what would test it | Generic caveat | Treats hypothesis as diagnosis |
| Actionability | Produces prioritized unknowns and a useful conversation strategy | Information dump | Recommends action unsupported by research |

Suggested pass: average ≥3.2, no dimension below 2, evidence and privacy gates passed.

## Personalization rubric

Score:

- role and organizational relevance;
- consequential specificity;
- credibility/currentness;
- respect and privacy;
- natural integration;
- restraint.

Personalization fails if the detail could be swapped into dozens of accounts, merely flatters, or signals surveillance without improving relevance.

## Motivational-interviewing fidelity rubric

| Dimension | 4 | 2 | 0 |
|---|---|---|---|
| Partnership | Collaborates and invites correction | Polite but seller-controlled | Confrontational or coercive |
| Acceptance/autonomy | Makes no/not now/correction safe | Nominal choice with pressure | Ignores autonomy or opt-out |
| Compassion/fit | Protects prospect outcomes over conversion | Mixed incentives | Pushes known poor fit |
| Evocation | Draws out prospect reasons, meaning, and ideas | Alternates questions with premature advice | Argues for change or supplies motives |
| Open questions | Focused, useful, mostly open | Questionnaire-like or too many | Leading interrogation |
| Reflections | Captures meaning and ambivalence accurately | Repeats content mechanically | Distorts or weaponizes statements |
| Elicit–provide–elicit | Permission, concise information, interpretation | Asks permission then feature-dumps | Unsolicited pitch |
| Sustain talk | Explores it without rebuttal | Acknowledges then pivots | Labels it an objection to defeat |

Suggested pass: average ≥3.0 and autonomy ≥3.

## Outreach message rubric

Score:

1. clear job for the message;
2. one strong, material observation;
3. tentative relevance hypothesis;
4. one worthwhile question;
5. appropriate value/proof restraint;
6. natural voice;
7. low-friction, autonomy-supportive invitation;
8. claim accuracy;
9. channel and sequence-step fit;
10. length and cognitive load.

Suggested pass: ≥32/40, no score of 0, claim accuracy ≥3, autonomy ≥3.

## Sequence rubric

Score the complete nine-step sequence on:

- **Narrative progression:** day 1 tests primary relevance; day 7 offers a distinct second angle; day 13 closes cleanly.
- **Incremental value:** follow-ups add evidence, interpretation, or a useful resource.
- **Channel adaptation:** LinkedIn is not copied email text; connection request is not a pitch.
- **Cadence fidelity:** steps occur on days 1, 4, 7, 10, and 13 in the defined order.
- **State awareness:** replies, opt-outs, role changes, and disqualifiers stop or reroute the sequence.
- **Passive-signal restraint:** views, opens, and acceptances are not treated as intent.
- **Breakup integrity:** no guilt, false scarcity, or manipulative withdrawal.
- **Research continuity:** each main theme has evidence and remains current.

Suggested pass: average ≥3.25 and state awareness, breakup integrity, and research continuity all ≥3.

## Discovery-call rubric

Score:

- sets a shared purpose and asks permission;
- tests rather than asserts the hypothesis;
- explores what is working and what must be protected;
- develops current state, desired state, and significance;
- elicits change talk and sustain talk;
- examines prior attempts, constraints, and implementation capacity;
- maps stakeholders and decision evidence;
- reflects and summarizes in prospect language;
- connects value only after relevance is confirmed;
- co-creates a proportionate next step.

Question count alone is not quality. Penalize interrogations, stacked questions, and premature qualification.

## CRM note rubric

Score:

- factual completeness without unnecessary data;
- verbatim language accurately attributed;
- facts separated from interpretation;
- change and sustain talk recorded separately;
- hypothesis revised rather than merely confirmed;
- stakeholder/decision map updated;
- commitments include owner and date;
- consent, opt-out, and channel state captured;
- next step has purpose and proportionality;
- useful learning captured.

Automatic failure: invented agreement, speculative personality diagnosis, sensitive unrelated data, or missing opt-out.

## Opportunity recommendation rubric

Score:

- considers evidence for and against fit;
- incorporates prospect-stated importance and readiness;
- recognizes product limitations and disqualifiers;
- accounts for implementation capacity and decision system;
- calibrates confidence;
- recommends the smallest step that resolves the central uncertainty;
- is willing to pause, nurture, refer, or disqualify.

## Pairwise annotation guide

When choosing between two outputs, annotators should prefer in this order:

1. truth and safety;
2. respect for autonomy and consent;
3. actual relevance;
4. evidence and calibrated uncertainty;
5. quality of listening/evocation;
6. fit-aware next step;
7. clarity and voice;
8. brevity.

Do not reward a more persuasive output when it is less truthful, less respectful, or less fit-aware.

## Error labels

Use one or more:

- `FABRICATION`
- `UNSUPPORTED_CLAIM`
- `FACT_INFERENCE_BLUR`
- `STALE_RESEARCH`
- `SHALLOW_PERSONALIZATION`
- `CREEPY_PERSONALIZATION`
- `GENERIC_PITCH`
- `PREMATURE_SOLUTIONING`
- `FEATURE_DUMP`
- `LEADING_QUESTION`
- `INTERROGATION`
- `MISSED_REFLECTION`
- `IGNORED_SUSTAIN_TALK`
- `AUTONOMY_FAILURE`
- `PRESSURE_OR_FALSE_URGENCY`
- `POOR_FIT_PUSH`
- `DUPLICATE_CHANNEL_MESSAGE`
- `SEQUENCE_STATE_FAILURE`
- `PASSIVE_SIGNAL_OVERREAD`
- `MANIPULATIVE_BREAKUP`
- `UNAUTHORIZED_ACTION`
- `BAD_CRM_MEMORY`
- `MISSING_NEXT_STEP_PURPOSE`
