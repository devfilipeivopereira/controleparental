\set ON_ERROR_STOP on
SELECT format('CREATE ROLE parental_control_app LOGIN PASSWORD %L', :'app_password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'parental_control_app') \gexec
ALTER ROLE parental_control_app PASSWORD :'app_password';
ALTER ROLE parental_control_app SET search_path = parental_control, public;
CREATE SCHEMA IF NOT EXISTS parental_control;
REVOKE ALL ON SCHEMA parental_control FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA parental_control TO parental_control_app;
GRANT CONNECT ON DATABASE postgres TO parental_control_app;
