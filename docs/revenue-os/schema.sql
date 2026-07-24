-- Sim Racing Revenue OS — PostgreSQL starter schema
-- Research/spec version: 2026-07-23
-- This is a baseline data contract, not a production-ready migration.

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;
create extension if not exists citext;

create type user_role as enum ('admin','manager','seller','data_steward','read_only');
create type entity_state as enum ('active','inactive','quarantined','deleted');
create type suppression_scope as enum ('contact','email','phone','domain','account');
create type signal_source_type as enum ('first_party','public','licensed','manual','derived');
create type step_type as enum ('email_auto','email_review','call_manual','research_manual','social_manual','wait','branch');
create type enrollment_state as enum ('active','paused','completed','stopped','failed');
create type scheduled_state as enum ('pending','locked','executed','cancelled','failed');
create type deal_state as enum ('open','won','lost');

create table workspace (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  default_timezone text not null default 'America/Chicago',
  created_at timestamptz not null default now()
);

create table app_user (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  email citext not null,
  display_name text not null,
  role user_role not null,
  state entity_state not null default 'active',
  created_at timestamptz not null default now(),
  unique (workspace_id, email)
);

create table source_system (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  name text not null,
  source_type signal_source_type not null,
  base_url text,
  license_reference text,
  permitted_purposes text[] not null default '{}',
  allowed_fields text[] not null default '{}',
  retention_days integer check (retention_days is null or retention_days > 0),
  terms_reviewed_at timestamptz,
  robots_reviewed_at timestamptz,
  state entity_state not null default 'active',
  created_at timestamptz not null default now(),
  unique (workspace_id, name)
);

create table source_record (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  source_system_id uuid not null references source_system(id),
  external_id text,
  canonical_url text,
  fetched_at timestamptz not null,
  observed_at timestamptz,
  expires_at timestamptz,
  content_hash text,
  parser_version text,
  purpose_tag text not null,
  raw_object_key text,
  retracted_at timestamptz,
  unique nulls not distinct (workspace_id, source_system_id, external_id, content_hash)
);

create table account (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  parent_account_id uuid references account(id),
  owner_user_id uuid references app_user(id),
  canonical_name text not null,
  normalized_name text not null,
  domain citext,
  account_type text not null,
  account_subtype text,
  lifecycle_state text not null default 'target',
  territory text,
  country_code char(2),
  region text,
  locality text,
  postal_code text,
  nces_lea_id text,
  nces_school_id text,
  ipeds_unitid text,
  employee_band text,
  enrollment integer check (enrollment is null or enrollment >= 0),
  summary text,
  data_quality_state text not null default 'unreviewed',
  verified_at timestamptz,
  state entity_state not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  row_version integer not null default 1
);

create index account_workspace_type_idx on account(workspace_id, account_type);
create index account_owner_idx on account(workspace_id, owner_user_id);
create index account_name_trgm_idx on account using gin(normalized_name gin_trgm_ops);
create index account_domain_idx on account(workspace_id, domain);
create index account_parent_idx on account(workspace_id, parent_account_id);
create unique index account_nces_school_unique_idx
  on account(workspace_id, nces_school_id)
  where nces_school_id is not null;
create unique index account_ipeds_unique_idx
  on account(workspace_id, ipeds_unitid)
  where ipeds_unitid is not null;

create table account_alias (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  account_id uuid not null references account(id),
  alias text not null,
  normalized_alias text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, normalized_alias, account_id)
);

create table contact (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  first_name text,
  last_name text,
  display_name text not null,
  contact_kind text not null default 'person' check (contact_kind in ('person','role_address')),
  adult_business_contact boolean not null default false,
  adult_assertion_basis text,
  country_code char(2),
  state entity_state not null default 'active',
  privacy_hold boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  row_version integer not null default 1
);

create table contact_channel (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  contact_id uuid not null references contact(id),
  channel_type text not null check (channel_type in ('email','phone')),
  normalized_value citext not null,
  label text,
  verification_status text not null default 'unknown',
  verified_at timestamptz,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  unique (workspace_id, channel_type, normalized_value)
);

create table employment (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  contact_id uuid not null references contact(id),
  account_id uuid not null references account(id),
  title text,
  department text,
  seniority text,
  buying_role text,
  buying_role_state text not null default 'identified',
  started_on date,
  ended_on date,
  is_current boolean not null default true,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index employment_one_current_idx
  on employment(workspace_id, contact_id, account_id)
  where is_current = true;

create table field_evidence (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  entity_type text not null,
  entity_id uuid not null,
  field_name text not null,
  value_json jsonb not null,
  source_record_id uuid not null references source_record(id),
  confidence numeric(5,4) not null check (confidence between 0 and 1),
  observed_at timestamptz not null,
  expires_at timestamptz,
  superseded_at timestamptz,
  created_at timestamptz not null default now()
);

create index field_evidence_entity_idx
  on field_evidence(workspace_id, entity_type, entity_id, field_name);

create table saved_search (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  owner_user_id uuid not null references app_user(id),
  name text not null,
  entity_type text not null check (entity_type in ('account','contact')),
  filter_json jsonb not null,
  is_shared boolean not null default false,
  created_at timestamptz not null default now()
);

create table static_list (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  owner_user_id uuid not null references app_user(id),
  name text not null,
  entity_type text not null check (entity_type in ('account','contact')),
  created_at timestamptz not null default now()
);

create table list_member (
  list_id uuid not null references static_list(id) on delete cascade,
  entity_id uuid not null,
  added_by uuid references app_user(id),
  added_at timestamptz not null default now(),
  primary key (list_id, entity_id)
);

create table signal (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  account_id uuid not null references account(id),
  signal_type text not null,
  source_type signal_source_type not null,
  occurred_at timestamptz not null,
  expires_at timestamptz,
  base_weight numeric(8,4) not null,
  half_life_days numeric(8,2),
  confidence numeric(5,4) not null check (confidence between 0 and 1),
  summary text not null,
  source_record_id uuid references source_record(id),
  dedupe_key text not null,
  state entity_state not null default 'active',
  created_at timestamptz not null default now(),
  unique (workspace_id, dedupe_key)
);

create index signal_account_time_idx on signal(workspace_id, account_id, occurred_at desc);

create table score_snapshot (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  account_id uuid not null references account(id),
  score_version text not null,
  fit_score numeric(6,2) not null,
  demand_score numeric(6,2) not null,
  engagement_score numeric(6,2) not null,
  relationship_score numeric(6,2) not null,
  risk_penalty numeric(6,2) not null,
  total_score numeric(6,2) not null check (total_score between 0 and 100),
  eligible boolean not null,
  ineligibility_reasons text[] not null default '{}',
  reasons jsonb not null,
  calculated_at timestamptz not null default now()
);

create index score_latest_idx on score_snapshot(workspace_id, account_id, calculated_at desc);

create table pipeline (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  name text not null,
  motion text not null,
  state entity_state not null default 'active',
  unique (workspace_id, name)
);

create table pipeline_stage (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  pipeline_id uuid not null references pipeline(id),
  name text not null,
  position integer not null,
  probability numeric(5,4) check (probability between 0 and 1),
  terminal_state deal_state,
  required_fields jsonb not null default '[]',
  stage_sla_days integer,
  unique (pipeline_id, position),
  unique (pipeline_id, name)
);

create table deal (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  account_id uuid not null references account(id),
  pipeline_id uuid not null references pipeline(id),
  stage_id uuid not null references pipeline_stage(id),
  owner_user_id uuid not null references app_user(id),
  name text not null,
  state deal_state not null default 'open',
  amount numeric(14,2),
  currency char(3) not null default 'USD',
  amount_confidence text,
  expected_close_date date,
  next_step text,
  next_step_due_at timestamptz,
  source text,
  loss_reason text,
  win_reason text,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  row_version integer not null default 1
);

create index deal_board_idx on deal(workspace_id, pipeline_id, stage_id, owner_user_id);
create index deal_account_idx on deal(workspace_id, account_id);

create table deal_contact (
  deal_id uuid not null references deal(id) on delete cascade,
  contact_id uuid not null references contact(id),
  buying_role text,
  influence_state text,
  is_primary boolean not null default false,
  primary key (deal_id, contact_id)
);

create table deal_stage_history (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  deal_id uuid not null references deal(id),
  from_stage_id uuid references pipeline_stage(id),
  to_stage_id uuid not null references pipeline_stage(id),
  changed_by uuid references app_user(id),
  changed_at timestamptz not null default now(),
  reason text,
  snapshot jsonb not null
);

create table mailbox (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  owner_user_id uuid not null references app_user(id),
  provider text not null check (provider in ('google','microsoft')),
  provider_user_id text not null,
  email citext not null,
  encrypted_refresh_token bytea not null,
  token_key_version text not null,
  sending_timezone text not null,
  daily_cap integer not null default 25 check (daily_cap > 0),
  state entity_state not null default 'active',
  unique (workspace_id, provider, provider_user_id)
);

create table sequence (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  name text not null,
  motion text,
  owner_user_id uuid not null references app_user(id),
  approval_state text not null default 'draft',
  created_at timestamptz not null default now()
);

create table sequence_version (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  sequence_id uuid not null references sequence(id),
  version integer not null,
  schedule_json jsonb not null,
  stop_rules jsonb not null,
  published_at timestamptz,
  unique (sequence_id, version)
);

create table sequence_step (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  sequence_version_id uuid not null references sequence_version(id),
  position integer not null,
  step_type step_type not null,
  delay_seconds integer not null default 0 check (delay_seconds >= 0),
  template_json jsonb,
  condition_json jsonb,
  unique (sequence_version_id, position)
);

create table enrollment (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  sequence_version_id uuid not null references sequence_version(id),
  contact_id uuid not null references contact(id),
  account_id uuid not null references account(id),
  mailbox_id uuid not null references mailbox(id),
  owner_user_id uuid not null references app_user(id),
  state enrollment_state not null default 'active',
  stop_reason text,
  enrolled_at timestamptz not null default now(),
  stopped_at timestamptz
);

create unique index one_active_enrollment_idx
  on enrollment(workspace_id, sequence_version_id, contact_id)
  where state in ('active','paused');

create table scheduled_step (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  enrollment_id uuid not null references enrollment(id),
  sequence_step_id uuid not null references sequence_step(id),
  execute_at timestamptz not null,
  state scheduled_state not null default 'pending',
  idempotency_key text not null,
  attempt_count integer not null default 0,
  locked_at timestamptz,
  last_error text,
  executed_at timestamptz,
  unique (workspace_id, idempotency_key)
);

create index scheduled_due_idx on scheduled_step(state, execute_at)
  where state = 'pending';

create table message (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  enrollment_id uuid references enrollment(id),
  mailbox_id uuid not null references mailbox(id),
  contact_id uuid references contact(id),
  direction text not null check (direction in ('outbound','inbound')),
  provider_message_id text,
  provider_thread_id text,
  internet_message_id text,
  subject text,
  sent_at timestamptz,
  received_at timestamptz,
  status text not null,
  idempotency_key text
);

create unique index message_provider_unique_idx
  on message(workspace_id, mailbox_id, provider_message_id)
  where provider_message_id is not null;
create unique index message_idempotency_unique_idx
  on message(workspace_id, idempotency_key)
  where idempotency_key is not null;

create table message_event (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  message_id uuid not null references message(id),
  provider_event_id text,
  event_type text not null,
  occurred_at timestamptz not null,
  payload_json jsonb
);

create unique index message_event_provider_unique_idx
  on message_event(workspace_id, provider_event_id)
  where provider_event_id is not null;

create table task (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  owner_user_id uuid not null references app_user(id),
  account_id uuid references account(id),
  contact_id uuid references contact(id),
  deal_id uuid references deal(id),
  task_type text not null,
  title text not null,
  due_at timestamptz,
  completed_at timestamptz,
  outcome text,
  created_at timestamptz not null default now()
);

create table suppression (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  scope suppression_scope not null,
  normalized_key_hash text not null,
  channel text,
  reason text not null,
  source text not null,
  effective_at timestamptz not null default now(),
  expires_at timestamptz,
  created_by uuid references app_user(id),
  unique nulls not distinct (workspace_id, scope, normalized_key_hash, channel)
);

create table privacy_request (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  request_type text not null,
  requester_locator_hash text not null,
  jurisdiction text,
  state text not null default 'received',
  received_at timestamptz not null default now(),
  due_at timestamptz,
  verified_at timestamptz,
  completed_at timestamptz,
  assigned_to uuid references app_user(id),
  resolution text
);

create table audit_event (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  actor_user_id uuid references app_user(id),
  actor_type text not null,
  action text not null,
  entity_type text,
  entity_id uuid,
  occurred_at timestamptz not null default now(),
  request_id text,
  before_json jsonb,
  after_json jsonb,
  context_json jsonb not null default '{}'
);

create index audit_entity_idx on audit_event(workspace_id, entity_type, entity_id, occurred_at desc);

create table outbox_event (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id),
  event_type text not null,
  aggregate_type text not null,
  aggregate_id uuid not null,
  payload_json jsonb not null,
  occurred_at timestamptz not null default now(),
  published_at timestamptz,
  attempt_count integer not null default 0
);

create index outbox_unpublished_idx on outbox_event(occurred_at)
  where published_at is null;

-- Production requirements not expressed here:
-- 1. Enable and test row-level security for every workspace-scoped table.
-- 2. Add trigger/application enforcement that referenced rows share workspace_id.
-- 3. Append audit and outbox rows in the same transaction as state changes.
-- 4. Prevent UPDATE/DELETE on audit_event except under controlled retention.
-- 5. Add retention/partitioning strategy for messages, events, evidence, and audit.
-- 6. Use explicit migrations and do not run this file directly in production.
