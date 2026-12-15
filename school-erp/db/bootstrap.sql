-- =====================================================================
-- School ERP — amorçage de la base (à exécuter UNE FOIS par un superutilisateur)
--
--   psql -v owner_pw='...' -v app_pw='...' -v db=school_erp -f db/bootstrap.sql
--
-- Deux rôles distincts :
--   erp_owner : propriétaire du schéma, exécute les migrations. N'est JAMAIS
--               utilisé par l'API en fonctionnement normal.
--   erp_app   : rôle d'exécution de l'API. NOSUPERUSER, NOBYPASSRLS : toutes
--               les politiques Row-Level Security s'appliquent à lui.
-- =====================================================================
\set ON_ERROR_STOP on

SELECT 'CREATE ROLE erp_owner LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_owner') \gexec
SELECT 'CREATE ROLE erp_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') \gexec

ALTER ROLE erp_owner PASSWORD :'owner_pw';
ALTER ROLE erp_app PASSWORD :'app_pw';

SELECT format('CREATE DATABASE %I OWNER erp_owner', :'db')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db') \gexec

\connect :db
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO erp_owner;
GRANT USAGE ON SCHEMA public TO erp_app;
