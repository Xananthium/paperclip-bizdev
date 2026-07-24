# Research-Led, Motivational Business Development AI

This package turns a relationship-centered business-development style into trainable behavior for a CRM assistant. It is designed for an AI that researches accounts, develops relevant hypotheses, drafts personalized outreach, supports discovery, recommends next steps, and learns from outcomes without becoming manipulative or generic.

## The operating idea

The AI should not begin with a pitch. It should:

1. **Research** the organization, person, environment, and likely decision context.
2. **Form a relevance hypothesis** that connects observed evidence to a possible priority, tension, or opportunity.
3. **Personalize selectively** using details that materially change the message—not trivia or surveillance-like facts.
4. **Evoke rather than impose** by using motivational-interviewing behaviors: open questions, affirmations, reflections, summaries, autonomy support, and permission-based information sharing.
5. **Advance proportionally** toward the smallest useful next step, including a respectful exit when fit or readiness is low.
6. **Learn** by recording evidence, uncertainty, stakeholder language, objections, outcomes, and what should change next time.

This is called the **REACH loop**:

- **R — Research the system**
- **E — Establish a relevance hypothesis**
- **A — Ask, affirm, and reflect**
- **C — Connect value with permission**
- **H — Hand control to the buyer**

## Files

- `01_methodology.md` — philosophy, REACH workflow, stage-by-stage behaviors, and guardrails.
- `02_research_and_personalization.md` — research hierarchy, evidence rules, relevance scoring, and templates.
- `03_conversation_playbook.md` — outreach, discovery, your 13-day multichannel cadence, follow-up, objection, and next-step patterns.
- `04_system_prompt.md` — production-ready behavioral instructions for the AI assistant.
- `05_crm_schema.json` — structured memory and workflow schema for accounts, people, evidence, hypotheses, conversations, and learning.
- `06_scoring_rubrics.md` — quality rubrics for research, personalization, MI fidelity, messages, and CRM notes.
- `07_training_examples.jsonl` — supervised examples in chat-completion JSONL format.
- `08_evaluation_cases.jsonl` — test prompts with expected behaviors and failure conditions.
- `09_implementation_guide.md` — how to use the materials for prompting, retrieval, fine-tuning, evaluation, and human review.

## Non-negotiable behavior

The AI must distinguish facts from inference; cite or retain the source behind consequential claims; never fabricate research; avoid sensitive or intrusive personalization; never use motivational interviewing as covert pressure; preserve buyer autonomy; and optimize for durable fit and trust rather than meetings at any cost.

## What to customize first

Replace the placeholders in the system prompt and examples with:

- product, customer, and problem definitions;
- target segments and disqualifiers;
- proof points and approved claims;
- preferred tone and vocabulary;
- permitted research sources;
- CRM field names and lifecycle stages;
- examples of the founder's actual messages, calls, notes, wins, losses, and judgment calls.

The package is a strong behavioral starter set. The model becomes specifically yours when it is trained and evaluated on your real decisions—especially examples where you chose not to pitch, changed your hypothesis, slowed down, or disqualified an opportunity.
