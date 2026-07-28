-- Buyer-Intent Engine v2 — PostgreSQL migration blueprint
-- Version: 2026-07-28.v2
-- Assumes workspace, account, app_user, source_system, source_record, and deal
-- from schema.sql. Review with the production migration framework before use.

do $$ begin
  create type intent_motion as enum ('education','equipment','activation','unknown');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type intent_resolution_state as enum
    ('unresolved','candidate','resolved_auto','resolved_human','conflicted','rejected');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type intent_eligibility as enum ('eligible','review','quarantine','ineligible');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type intent_buying_stage as enum
    ('unaware','exploring','defining','evaluating','procuring','engaged');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type intent_activity_level as enum ('none','low','medium','high','surging');
exception when duplicate_object then null;
end $$;

create table if not exists intent_event (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  event_key text not null,
  schema_version text not null,
  source_system_id uuid not null references source_system(id),
  source_family text not null,
  source_record_id uuid references source_record(id),
  source_external_record_id text not null,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  account_candidate_id uuid references account(id),
  resolved_account_id uuid references account(id),
  resolution_state intent_resolution_state not null default 'unresolved',
  identity_method text not null,
  identity_confidence numeric(6,5) not null
    check (identity_confidence between 0 and 1),
  actor_key_hash text,
  session_key_hash text,
  signal_type text not null,
  motion intent_motion not null default 'unknown',
  object_id text,
  page_category text,
  consent_state text not null,
  purpose text not null,
  jurisdiction text not null,
  bot_probability numeric(6,5) not null
    check (bot_probability between 0 and 1),
  dedupe_key text not null,
  value_json jsonb not null default '{}',
  supersedes_event_id uuid references intent_event(id),
  retracted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint intent_event_resolved_state_ck check (
    (resolution_state in ('resolved_auto','resolved_human') and resolved_account_id is not null)
    or
    (resolution_state not in ('resolved_auto','resolved_human'))
  ),
  constraint intent_event_no_raw_pii_keys_ck check (
    not (value_json ?| array[
      'email','email_address','name','first_name','last_name','phone',
      'phone_number','ip','ip_address','street_address','message_body'
    ])
  ),
  unique (workspace_id, event_key),
  unique (workspace_id, source_system_id, dedupe_key)
);

create index if not exists intent_event_account_time_idx
  on intent_event(workspace_id, resolved_account_id, motion, occurred_at desc)
  where retracted_at is null;

create index if not exists intent_event_unresolved_idx
  on intent_event(workspace_id, resolution_state, received_at)
  where resolution_state in ('unresolved','candidate','conflicted');

create index if not exists intent_event_source_time_idx
  on intent_event(workspace_id, source_system_id, occurred_at desc);

create index if not exists intent_event_value_gin_idx
  on intent_event using gin(value_json);

create table if not exists intent_event_account_resolution (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  intent_event_id uuid not null references intent_event(id),
  candidate_account_id uuid references account(id),
  resolution_state intent_resolution_state not null,
  identity_method text not null,
  confidence numeric(6,5) not null check (confidence between 0 and 1),
  evidence_json jsonb not null default '{}',
  decision_source text not null check (decision_source in ('rule','provider','human')),
  decided_by uuid references app_user(id),
  model_or_rule_version text not null,
  decided_at timestamptz not null default now()
);

create index if not exists intent_resolution_event_time_idx
  on intent_event_account_resolution(workspace_id, intent_event_id, decided_at desc);

create table if not exists intent_feature_definition (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references workspace(id),
  feature_code text not null,
  version text not null,
  motion intent_motion,
  category text not null check (
    category in (
      'fit','explicit_hand_raise','first_party_high_intent',
      'public_buying_trigger','licensed_account_intent',
      'engagement','relationship','confidence','eligibility'
    )
  ),
  source_family text,
  data_type text not null check (data_type in ('boolean','count','ratio','numeric','category')),
  lookback_days integer check (lookback_days is null or lookback_days > 0),
  half_life_days numeric(8,2) check (half_life_days is null or half_life_days > 0),
  base_weight numeric(10,5) not null default 0,
  category_cap numeric(6,2),
  normalization_json jsonb not null default '{}',
  topic_specificity numeric(6,5) not null default 1
    check (topic_specificity between 0 and 1),
  source_reliability numeric(6,5) not null default 1
    check (source_reliability between 0 and 1),
  enabled boolean not null default true,
  valid_from timestamptz not null,
  valid_to timestamptz,
  created_at timestamptz not null default now(),
  unique nulls not distinct (workspace_id, feature_code, version, motion)
);

create table if not exists intent_feature_value (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  account_id uuid not null references account(id),
  motion intent_motion not null,
  feature_definition_id uuid not null references intent_feature_definition(id),
  feature_at timestamptz not null,
  window_started_at timestamptz,
  numeric_value numeric(18,8),
  category_value text,
  evidence_count integer not null default 0 check (evidence_count >= 0),
  contributing_event_ids uuid[] not null default '{}',
  feature_code_version text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, account_id, motion, feature_definition_id, feature_at)
);

create index if not exists intent_feature_value_snapshot_idx
  on intent_feature_value(workspace_id, account_id, motion, feature_at desc);

create table if not exists intent_model_version (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references workspace(id),
  model_key text not null,
  version text not null,
  model_kind text not null check (model_kind in ('rules','logistic_regression','calibrator')),
  target_outcome text,
  feature_contract_hash text not null,
  artifact_uri text,
  artifact_sha256 text,
  config_json jsonb not null,
  training_window tstzrange,
  calibration_window tstzrange,
  evaluation_window tstzrange,
  metrics_json jsonb not null default '{}',
  state text not null check (state in ('draft','shadow','active','retired','rolled_back')),
  approved_by uuid references app_user(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique nulls not distinct (workspace_id, model_key, version)
);

create unique index if not exists intent_one_active_model_idx
  on intent_model_version(workspace_id, model_key)
  where state = 'active';

create table if not exists intent_score_snapshot (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  account_id uuid not null references account(id),
  motion intent_motion not null,
  model_version_id uuid not null references intent_model_version(id),
  score_at timestamptz not null,
  fit_score numeric(6,2) not null check (fit_score between 0 and 100),
  intent_strength numeric(6,2) not null check (intent_strength between 0 and 100),
  engagement_score numeric(6,2) not null check (engagement_score between 0 and 100),
  relationship_score numeric(6,2) not null check (relationship_score between 0 and 100),
  intent_confidence numeric(6,2) not null check (intent_confidence between 0 and 100),
  priority_score numeric(6,2) not null check (priority_score between 0 and 100),
  calibrated_qualified_interest_probability numeric(8,7)
    check (
      calibrated_qualified_interest_probability is null
      or calibrated_qualified_interest_probability between 0 and 1
    ),
  calibrated_purchase_probability numeric(8,7)
    check (
      calibrated_purchase_probability is null
      or calibrated_purchase_probability between 0 and 1
    ),
  eligibility intent_eligibility not null,
  eligibility_reasons text[] not null default '{}',
  buying_stage intent_buying_stage not null,
  activity_level intent_activity_level not null,
  policy_version text not null,
  feature_contract_hash text not null,
  snapshot_json jsonb not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, account_id, motion, model_version_id, score_at)
);

create index if not exists intent_score_latest_idx
  on intent_score_snapshot(workspace_id, account_id, motion, score_at desc);

create index if not exists intent_score_queue_idx
  on intent_score_snapshot(
    workspace_id, eligibility, priority_score desc, intent_confidence desc, score_at desc
  );

create table if not exists intent_score_reason (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  score_snapshot_id uuid not null references intent_score_snapshot(id),
  reason_code text not null,
  category text not null,
  direction text not null check (direction in ('positive','negative','gate','caveat')),
  normalized_value numeric(12,8),
  base_weight numeric(10,5),
  decay_multiplier numeric(8,7),
  source_reliability numeric(8,7),
  identity_confidence numeric(8,7),
  topic_specificity numeric(8,7),
  novelty_multiplier numeric(8,7),
  contribution numeric(10,5) not null,
  intent_event_id uuid references intent_event(id),
  source_record_id uuid references source_record(id),
  occurred_at timestamptz,
  expires_at timestamptz,
  explanation text not null,
  created_at timestamptz not null default now()
);

create index if not exists intent_score_reason_snapshot_idx
  on intent_score_reason(workspace_id, score_snapshot_id, abs(contribution) desc);

create table if not exists intent_outcome (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  account_id uuid not null references account(id),
  motion intent_motion not null,
  score_snapshot_id uuid not null references intent_score_snapshot(id),
  outcome_name text not null check (
    outcome_name in ('qualified_interest_30d','purchase_or_contract_180d')
  ),
  outcome_value boolean not null,
  window_started_at timestamptz not null,
  window_ended_at timestamptz not null,
  observed_at timestamptz not null,
  deal_id uuid references deal(id),
  label_version text not null,
  exclusion_reason text,
  evidence_json jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (workspace_id, score_snapshot_id, outcome_name, label_version)
);

create index if not exists intent_outcome_eval_idx
  on intent_outcome(workspace_id, outcome_name, window_ended_at, outcome_value);

create table if not exists intent_feedback (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  score_snapshot_id uuid not null references intent_score_snapshot(id),
  feedback_code text not null check (
    feedback_code in (
      'useful','wrong_account','wrong_timing','bad_evidence',
      'duplicate','already_customer','other'
    )
  ),
  reason_code text,
  notes text,
  created_by uuid not null references app_user(id),
  created_at timestamptz not null default now()
);

create index if not exists intent_feedback_snapshot_idx
  on intent_feedback(workspace_id, score_snapshot_id, created_at desc);

create table if not exists intent_experiment_assignment (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  experiment_key text not null,
  experiment_version text not null,
  account_id uuid not null references account(id),
  motion intent_motion not null,
  arm text not null,
  assigned_at timestamptz not null,
  assignment_hash text not null,
  unique (workspace_id, experiment_key, experiment_version, account_id, motion)
);

create table if not exists intent_vendor_evaluation (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  source_system_id uuid not null references source_system(id),
  evaluation_version text not null,
  evaluation_window tstzrange not null,
  matched_account_count integer not null default 0,
  exact_match_precision numeric(8,7),
  net_new_coverage numeric(8,7),
  topic_relevance numeric(8,7),
  precision_at_capacity numeric(8,7),
  incremental_lift numeric(12,6),
  incremental_qualified_opportunities integer,
  cost_per_incremental_opportunity numeric(14,2),
  privacy_contract_pass boolean not null default false,
  metrics_json jsonb not null default '{}',
  decision text not null check (decision in ('pending','adopt','extend','reject')),
  approved_by uuid references app_user(id),
  created_at timestamptz not null default now(),
  unique (workspace_id, source_system_id, evaluation_version)
);

-- Immutable history: application roles should receive INSERT/SELECT only on event,
-- feature-value, score, reason, outcome, resolution-decision, and assignment tables.
-- Corrections append new rows or use explicit retraction/supersession fields.

-- Production requirements:
-- 1. Enable row-level security on every table and set workspace context per request.
-- 2. Enforce that every referenced row shares workspace_id.
-- 3. Partition intent_event, intent_feature_value, and intent_score_snapshot by time
--    once volume requires it; preserve point-in-time reproducibility.
-- 4. Restrict raw event-property keys with an allowlist in the schema registry;
--    the SQL check above is defense in depth, not a complete PII detector.
-- 5. Store keyed hashes with managed key rotation; never persist raw IP in these tables.
-- 6. Add retention and deletion workflows that preserve permitted aggregate/model
--    evidence while honoring source contracts and privacy obligations.
-- 7. Add triggers or application guards preventing UPDATE/DELETE of immutable rows.
-- 8. Execute this file only through reviewed, reversible production migrations.
