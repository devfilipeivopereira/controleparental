-- Ações manuais que continuam valendo depois que uma ação temporária mais curta termina.
ALTER TABLE parental_control.overrides ADD COLUMN resume jsonb;

-- O que o painel mudou na Allowlist e precisa desfazer: liberações de um serviço dentro de uma
-- categoria bloqueada e entradas suspensas durante um bloqueio total.
CREATE TABLE parental_control.managed_allow_domains (
  domain text PRIMARY KEY,
  origin text NOT NULL CHECK (origin IN ('created', 'activated', 'existing', 'suspended')),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
