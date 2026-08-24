ALTER TABLE parental_control.sync_state
  ADD COLUMN degraded_since timestamptz;

UPDATE parental_control.sync_state
SET degraded_since = COALESCE(degraded_since, updated_at)
WHERE state = 'degraded';
