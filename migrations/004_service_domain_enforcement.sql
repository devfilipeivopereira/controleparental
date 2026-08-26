CREATE TABLE parental_control.managed_service_domains (
  domain text PRIMARY KEY,
  created_by_panel boolean NOT NULL DEFAULT false,
  last_applied_active boolean,
  last_applied_at timestamptz,
  last_error text
);

CREATE TABLE parental_control.service_domain_claims (
  target_id uuid NOT NULL REFERENCES parental_control.targets(id) ON DELETE CASCADE,
  service_id text NOT NULL,
  domain text NOT NULL REFERENCES parental_control.managed_service_domains(domain) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('official', 'supplemental')),
  PRIMARY KEY (target_id, domain)
);

CREATE INDEX service_domain_claims_domain_idx
  ON parental_control.service_domain_claims (domain);
