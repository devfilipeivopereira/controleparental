CREATE TABLE parental_control.pending_target_releases (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('service', 'category', 'domain')),
  external_id text NOT NULL,
  created_by_panel boolean NOT NULL DEFAULT false,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, external_id)
);

CREATE INDEX pending_target_releases_due_idx
  ON parental_control.pending_target_releases (next_attempt_at, requested_at);
