CREATE SCHEMA IF NOT EXISTS parental_control;

CREATE TABLE parental_control.rules (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  schedule_enabled boolean NOT NULL DEFAULT false,
  quota_enabled boolean NOT NULL DEFAULT false,
  activity_window_minutes smallint NOT NULL DEFAULT 5 CHECK (activity_window_minutes BETWEEN 1 AND 30),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE parental_control.targets (
  id uuid PRIMARY KEY,
  rule_id uuid NOT NULL REFERENCES parental_control.rules(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('service', 'category', 'domain')),
  external_id text NOT NULL,
  display_name text NOT NULL,
  created_by_panel boolean NOT NULL DEFAULT false,
  last_applied_active boolean,
  last_applied_at timestamptz,
  last_error text,
  UNIQUE (kind, external_id)
);

CREATE TABLE parental_control.day_policies (
  rule_id uuid NOT NULL REFERENCES parental_control.rules(id) ON DELETE CASCADE,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  quota_minutes smallint CHECK (quota_minutes BETWEEN 1 AND 1440),
  PRIMARY KEY (rule_id, weekday)
);

CREATE TABLE parental_control.schedule_windows (
  id uuid PRIMARY KEY,
  rule_id uuid NOT NULL REFERENCES parental_control.rules(id) ON DELETE CASCADE,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_minute smallint NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute smallint NOT NULL CHECK (end_minute BETWEEN 0 AND 1439),
  CHECK (start_minute <> end_minute)
);

CREATE TABLE parental_control.overrides (
  rule_id uuid PRIMARY KEY REFERENCES parental_control.rules(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('allow', 'block')),
  expires_at timestamptz NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE parental_control.matched_events (
  fingerprint text PRIMARY KEY,
  rule_id uuid NOT NULL REFERENCES parental_control.rules(id) ON DELETE CASCADE,
  target_id uuid REFERENCES parental_control.targets(id) ON DELETE SET NULL,
  event_at timestamptz NOT NULL,
  domain text NOT NULL,
  root_domain text,
  status text NOT NULL,
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX matched_events_rule_time_idx
  ON parental_control.matched_events (rule_id, event_at DESC);
CREATE INDEX matched_events_domain_time_idx
  ON parental_control.matched_events (domain, event_at DESC);

CREATE TABLE parental_control.usage_minutes (
  rule_id uuid NOT NULL REFERENCES parental_control.rules(id) ON DELETE CASCADE,
  local_date date NOT NULL,
  minute smallint NOT NULL CHECK (minute BETWEEN 0 AND 1439),
  PRIMARY KEY (rule_id, local_date, minute)
);

CREATE TABLE parental_control.sync_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  last_event_id text,
  last_event_at timestamptz,
  last_success_at timestamptz,
  state text NOT NULL DEFAULT 'initializing',
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO parental_control.sync_state (singleton) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE parental_control.audit_events (
  id bigserial PRIMARY KEY,
  user_id uuid,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_time_idx ON parental_control.audit_events (created_at DESC);

CREATE TABLE parental_control.catalog_snapshot (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  payload jsonb NOT NULL,
  source_commit text,
  refreshed_at timestamptz NOT NULL DEFAULT now()
);
