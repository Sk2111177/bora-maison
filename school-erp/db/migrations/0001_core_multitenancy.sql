-- =====================================================================
-- 0001 — Noyau multi-tenant : établissements, utilisateurs, rôles,
--        permissions, sessions, audit, accès support.
--
-- Principe d'isolation :
--   * Chaque table propre à une école porte tenant_id NOT NULL.
--   * RLS activée sur ces tables ; la politique compare tenant_id à
--     app_tenant_id(), valeur posée par l'API (SET LOCAL) APRÈS avoir
--     vérifié côté serveur que l'utilisateur appartient à l'école.
--   * Les références entre tables d'une même école passent par des clés
--     étrangères composites (id, tenant_id) : impossible de lier une ligne
--     de l'école A à une ligne de l'école B, même par erreur applicative.
--   * L'API se connecte avec erp_app (NOBYPASSRLS). Les rares fonctions
--     SECURITY DEFINER (authentification) sont listées et commentées.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Aucune fonction créée par ce schéma n'est exécutable par défaut :
-- chaque droit EXECUTE est accordé explicitement plus bas.
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- ---------------------------------------------------------------------
-- Contexte de requête
-- ---------------------------------------------------------------------
CREATE FUNCTION app_tenant_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.tenant_id', true), '')::uuid
$$;

CREATE FUNCTION app_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;

-- ---------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------
CREATE TYPE currency_code AS ENUM ('USD', 'CDF');
CREATE TYPE tenant_status AS ENUM ('trial', 'active', 'past_due', 'suspended', 'expired', 'cancelled');

CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------
-- Catalogue global (non propre à une école) : permissions et modèles
-- ---------------------------------------------------------------------
CREATE TABLE permissions (
  code        text PRIMARY KEY CHECK (code ~ '^[a-z_]+(\.[a-z_]+)+$'),
  scope       text NOT NULL CHECK (scope IN ('school', 'platform')),
  module      text NOT NULL,
  action      text NOT NULL CHECK (action IN ('read', 'create', 'update', 'validate', 'cancel', 'export', 'manage')),
  description text NOT NULL
);

CREATE TABLE role_templates (
  code        text PRIMARY KEY,
  scope       text NOT NULL CHECK (scope IN ('school', 'platform')),
  name        text NOT NULL,
  description text NOT NULL,
  sort_order  int NOT NULL DEFAULT 0
);

CREATE TABLE role_template_permissions (
  template_code   text NOT NULL REFERENCES role_templates(code) ON DELETE CASCADE,
  permission_code text NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (template_code, permission_code)
);

-- ---------------------------------------------------------------------
-- Établissements (tenants)
-- ---------------------------------------------------------------------
CREATE TABLE tenants (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug           citext NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  name           text NOT NULL CHECK (length(name) BETWEEN 2 AND 200),
  legal_name     text CHECK (length(legal_name) <= 300),
  logo_url       text CHECK (length(logo_url) <= 1000),
  address        text CHECK (length(address) <= 500),
  city           text CHECK (length(city) <= 120),
  province       text CHECK (length(province) <= 120),
  country        char(2) NOT NULL DEFAULT 'CD' CHECK (country ~ '^[A-Z]{2}$'),
  phone          text CHECK (length(phone) <= 40),
  email          citext CHECK (length(email) <= 254),
  website        text CHECK (length(website) <= 300),
  base_currency  currency_code NOT NULL DEFAULT 'USD',
  timezone       text NOT NULL DEFAULT 'Africa/Kinshasa',
  status         tenant_status NOT NULL DEFAULT 'trial',
  status_reason  text,
  trial_ends_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER tenants_updated_at BEFORE UPDATE ON tenants FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------
-- Utilisateurs (identité globale : une personne peut appartenir à
-- plusieurs écoles avec des rôles différents)
-- ---------------------------------------------------------------------
CREATE TABLE users (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email               citext NOT NULL UNIQUE CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND length(email) <= 254),
  full_name           text NOT NULL CHECK (length(full_name) BETWEEN 2 AND 200),
  phone               text CHECK (length(phone) <= 40),
  password_hash       text NOT NULL,
  mfa_secret_enc      text,
  mfa_enabled         boolean NOT NULL DEFAULT false,
  mfa_last_step       bigint NOT NULL DEFAULT 0,
  is_active           boolean NOT NULL DEFAULT true,
  failed_login_count  int NOT NULL DEFAULT 0,
  locked_until        timestamptz,
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  last_login_at       timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Rôles de la plateforme (administration centrale)
CREATE TABLE platform_user_roles (
  user_id    uuid NOT NULL REFERENCES users(id),
  role_code  text NOT NULL REFERENCES role_templates(code),
  granted_by uuid REFERENCES users(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_code)
);

-- app_is_platform() : vrai seulement si l'API a ouvert le périmètre
-- « plateforme » ET que l'utilisateur courant possède réellement un rôle
-- plateforme. SECURITY DEFINER pour lire platform_user_roles sans
-- récursion de politique ; ne renvoie qu'un booléen.
CREATE FUNCTION app_is_platform() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(current_setting('app.scope', true), '') = 'platform'
     AND EXISTS (SELECT 1 FROM platform_user_roles r WHERE r.user_id = app_user_id())
$$;

-- ---------------------------------------------------------------------
-- Appartenance utilisateur ↔ école, rôles et permissions par école
-- ---------------------------------------------------------------------
CREATE TABLE memberships (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  user_id    uuid NOT NULL REFERENCES users(id),
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  title      text CHECK (length(title) <= 120),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id),
  UNIQUE (id, tenant_id)
);
CREATE INDEX memberships_user_idx ON memberships(user_id);
CREATE TRIGGER memberships_updated_at BEFORE UPDATE ON memberships FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE roles (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  code          text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{1,49}$'),
  name          text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  description   text,
  template_code text REFERENCES role_templates(code),
  is_system     boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  UNIQUE (id, tenant_id)
);
CREATE TRIGGER roles_updated_at BEFORE UPDATE ON roles FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE role_permissions (
  tenant_id       uuid NOT NULL,
  role_id         uuid NOT NULL,
  permission_code text NOT NULL REFERENCES permissions(code),
  PRIMARY KEY (role_id, permission_code),
  FOREIGN KEY (role_id, tenant_id) REFERENCES roles(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX role_permissions_tenant_idx ON role_permissions(tenant_id);

-- Une permission « plateforme » ne peut jamais être attribuée à un rôle d'école.
CREATE FUNCTION role_permissions_scope_check() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT scope FROM permissions WHERE code = NEW.permission_code) <> 'school' THEN
    RAISE EXCEPTION 'permission % is not a school permission', NEW.permission_code
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER role_permissions_scope BEFORE INSERT OR UPDATE ON role_permissions
  FOR EACH ROW EXECUTE FUNCTION role_permissions_scope_check();

CREATE TABLE membership_roles (
  tenant_id     uuid NOT NULL,
  membership_id uuid NOT NULL,
  role_id       uuid NOT NULL,
  granted_by    uuid REFERENCES users(id),
  granted_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (membership_id, role_id),
  FOREIGN KEY (membership_id, tenant_id) REFERENCES memberships(id, tenant_id),
  FOREIGN KEY (role_id, tenant_id) REFERENCES roles(id, tenant_id)
);
CREATE INDEX membership_roles_tenant_idx ON membership_roles(tenant_id);

-- ---------------------------------------------------------------------
-- Sessions (jeton opaque ; seul son SHA-256 est stocké)
-- ---------------------------------------------------------------------
CREATE TABLE sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id),
  token_hash    bytea NOT NULL UNIQUE,
  mfa_verified  boolean NOT NULL DEFAULT false,
  ip            inet,
  user_agent    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  revoke_reason text
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE login_attempts (
  id         bigserial PRIMARY KEY,
  email      citext NOT NULL,
  ip         inet,
  user_id    uuid,
  success    boolean NOT NULL,
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_attempts_email_idx ON login_attempts(email, at DESC);
CREATE INDEX login_attempts_ip_idx ON login_attempts(ip, at DESC);

-- ---------------------------------------------------------------------
-- Accès support de la plateforme à une école : explicite, motivé,
-- limité dans le temps, en lecture seule, visible par l'école.
-- ---------------------------------------------------------------------
CREATE TABLE support_sessions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  platform_user_id uuid NOT NULL REFERENCES users(id),
  reason           text NOT NULL CHECK (length(reason) BETWEEN 10 AND 1000),
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  revoked_at       timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '4 hours')
);
CREATE INDEX support_sessions_lookup_idx ON support_sessions(platform_user_id, tenant_id, expires_at);

-- ---------------------------------------------------------------------
-- Journal d'audit : ajout seulement (aucune modification, aucune
-- suppression, même par le propriétaire du schéma).
-- ---------------------------------------------------------------------
CREATE TABLE audit_log (
  id            bigserial PRIMARY KEY,
  at            timestamptz NOT NULL DEFAULT now(),
  tenant_id     uuid REFERENCES tenants(id),
  actor_user_id uuid REFERENCES users(id),
  scope         text NOT NULL CHECK (scope IN ('tenant', 'platform', 'auth', 'support', 'system')),
  action        text NOT NULL,
  entity_type   text,
  entity_id     text,
  reason        text,
  details       jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip            inet,
  user_agent    text,
  request_id    text
);
CREATE INDEX audit_log_tenant_idx ON audit_log(tenant_id, at DESC);
CREATE INDEX audit_log_actor_idx ON audit_log(actor_user_id, at DESC);

CREATE FUNCTION audit_log_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_immutable();

-- ---------------------------------------------------------------------
-- Statut d'abonnement d'une école : modifiable uniquement par la plateforme
-- ---------------------------------------------------------------------
CREATE FUNCTION tenants_guard_platform_columns() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.status IS DISTINCT FROM OLD.status
      OR NEW.status_reason IS DISTINCT FROM OLD.status_reason
      OR NEW.trial_ends_at IS DISTINCT FROM OLD.trial_ends_at
      OR NEW.slug IS DISTINCT FROM OLD.slug)
     AND NOT app_is_platform() THEN
    RAISE EXCEPTION 'only the platform can change tenant status or slug'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenants_guard BEFORE UPDATE ON tenants
  FOR EACH ROW EXECUTE FUNCTION tenants_guard_platform_columns();

-- =====================================================================
-- ROW-LEVEL SECURITY
-- =====================================================================
ALTER TABLE tenants             ENABLE ROW LEVEL SECURITY;
ALTER TABLE users               ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships         ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles               ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_permissions    ENABLE ROW LEVEL SECURITY;
ALTER TABLE membership_roles    ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions            ENABLE ROW LEVEL SECURITY;
ALTER TABLE login_attempts      ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_sessions    ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log           ENABLE ROW LEVEL SECURITY;

-- tenants : l'école courante, les écoles dont l'utilisateur est membre
-- actif (sélecteur d'école), ou la plateforme.
CREATE POLICY tenants_select ON tenants FOR SELECT USING (
  id = app_tenant_id()
  OR app_is_platform()
  OR EXISTS (SELECT 1 FROM memberships m
             WHERE m.tenant_id = tenants.id AND m.user_id = app_user_id() AND m.status = 'active')
);
CREATE POLICY tenants_insert ON tenants FOR INSERT WITH CHECK (app_is_platform());
CREATE POLICY tenants_update ON tenants FOR UPDATE
  USING (id = app_tenant_id() OR app_is_platform())
  WITH CHECK (id = app_tenant_id() OR app_is_platform());

-- users : soi-même, les membres de l'école courante, ou la plateforme.
CREATE POLICY users_select ON users FOR SELECT USING (
  id = app_user_id()
  OR app_is_platform()
  OR EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id AND m.tenant_id = app_tenant_id())
);
CREATE POLICY users_update ON users FOR UPDATE
  USING (id = app_user_id() OR app_is_platform())
  WITH CHECK (id = app_user_id() OR app_is_platform());

CREATE POLICY platform_user_roles_select ON platform_user_roles FOR SELECT
  USING (user_id = app_user_id() OR app_is_platform());

CREATE POLICY memberships_select ON memberships FOR SELECT
  USING (tenant_id = app_tenant_id() OR user_id = app_user_id());
CREATE POLICY memberships_insert ON memberships FOR INSERT WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY memberships_update ON memberships FOR UPDATE
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());

CREATE POLICY roles_tenant ON roles FOR ALL
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY role_permissions_tenant ON role_permissions FOR ALL
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY membership_roles_tenant ON membership_roles FOR ALL
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());

CREATE POLICY sessions_own ON sessions FOR ALL
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
-- login_attempts : aucune politique => inaccessible directement à erp_app.

CREATE POLICY support_sessions_select ON support_sessions FOR SELECT
  USING (tenant_id = app_tenant_id() OR app_is_platform() OR platform_user_id = app_user_id());
CREATE POLICY support_sessions_insert ON support_sessions FOR INSERT
  WITH CHECK (app_is_platform() AND platform_user_id = app_user_id());
CREATE POLICY support_sessions_update ON support_sessions FOR UPDATE
  USING (app_is_platform()) WITH CHECK (app_is_platform());

CREATE POLICY audit_select ON audit_log FOR SELECT
  USING (tenant_id = app_tenant_id() OR app_is_platform());
CREATE POLICY audit_insert ON audit_log FOR INSERT WITH CHECK (
  tenant_id = app_tenant_id()
  OR app_is_platform()
  OR (tenant_id IS NULL AND actor_user_id = app_user_id())
);

-- =====================================================================
-- Fonctions SECURITY DEFINER (contournement RLS volontaire et borné)
-- =====================================================================

-- Connexion : lecture des secrets d'un compte par e-mail. Seul usage :
-- vérifier le mot de passe avant qu'aucun contexte n'existe.
CREATE FUNCTION auth_get_credentials_by_email(p_email citext)
RETURNS TABLE (user_id uuid, password_hash text, is_active boolean, mfa_enabled boolean,
               mfa_secret_enc text, locked_until timestamptz, failed_login_count int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id, password_hash, is_active, mfa_enabled, mfa_secret_enc, locked_until, failed_login_count
  FROM users WHERE email = p_email
$$;

-- Secrets de l'utilisateur courant uniquement (changement de mot de passe, MFA).
CREATE FUNCTION auth_get_own_credentials()
RETURNS TABLE (password_hash text, mfa_enabled boolean, mfa_secret_enc text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT password_hash, mfa_enabled, mfa_secret_enc FROM users WHERE id = app_user_id()
$$;

-- Résultat d'une tentative de connexion : compteur d'échecs, verrouillage
-- progressif, journal des tentatives (limitation par e-mail et par IP).
CREATE FUNCTION auth_record_login(p_email citext, p_ip inet, p_user_id uuid, p_success boolean,
                                  p_max_failures int, p_lock_minutes int)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO login_attempts(email, ip, user_id, success) VALUES (p_email, p_ip, p_user_id, p_success);
  IF p_user_id IS NOT NULL THEN
    IF p_success THEN
      UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = now() WHERE id = p_user_id;
    ELSE
      UPDATE users
         SET failed_login_count = failed_login_count + 1,
             locked_until = CASE WHEN failed_login_count + 1 >= p_max_failures
                                 THEN now() + make_interval(mins => p_lock_minutes) ELSE locked_until END
       WHERE id = p_user_id;
    END IF;
  END IF;
END $$;

CREATE FUNCTION auth_recent_failures(p_email citext, p_ip inet, p_window_minutes int)
RETURNS TABLE (by_email bigint, by_ip bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT
    (SELECT count(*) FROM login_attempts
      WHERE email = p_email AND NOT success AND at > now() - make_interval(mins => p_window_minutes)),
    (SELECT count(*) FROM login_attempts
      WHERE ip = p_ip AND NOT success AND at > now() - make_interval(mins => p_window_minutes))
$$;

-- Anti-rejeu TOTP : un code (pas de 30 s) ne peut servir qu'une fois.
CREATE FUNCTION auth_consume_totp_step(p_user_id uuid, p_step bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_count int;
BEGIN
  UPDATE users SET mfa_last_step = p_step WHERE id = p_user_id AND mfa_last_step < p_step;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count = 1;
END $$;

-- Résolution d'un jeton de session (avant que l'utilisateur soit connu).
CREATE FUNCTION auth_resolve_session(p_token_hash bytea)
RETURNS TABLE (session_id uuid, user_id uuid, mfa_verified boolean, expires_at timestamptz,
               email citext, full_name text, mfa_enabled boolean, is_platform boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, u.id, s.mfa_verified, s.expires_at, u.email, u.full_name, u.mfa_enabled,
         EXISTS (SELECT 1 FROM platform_user_roles r WHERE r.user_id = u.id)
  FROM sessions s JOIN users u ON u.id = s.user_id
  WHERE s.token_hash = p_token_hash
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.is_active
$$;

-- Événements d'authentification (avant tout contexte).
CREATE FUNCTION audit_auth_event(p_user_id uuid, p_action text, p_details jsonb, p_ip inet, p_user_agent text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO audit_log(scope, actor_user_id, action, details, ip, user_agent)
  VALUES ('auth', p_user_id, p_action, coalesce(p_details, '{}'::jsonb), p_ip, p_user_agent)
$$;

-- Rattacher une personne à l'école courante : retrouve le compte global
-- par e-mail ou le crée. Exige un contexte d'école (ou la plateforme).
-- Ne modifie JAMAIS le mot de passe ni le nom d'un compte existant :
-- une école ne peut pas prendre le contrôle d'un compte d'une autre école.
CREATE FUNCTION app_find_or_create_user(p_email citext, p_full_name text, p_password_hash text)
RETURNS TABLE (user_id uuid, created boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF app_tenant_id() IS NULL AND NOT app_is_platform() THEN
    RAISE EXCEPTION 'tenant context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT id INTO v_id FROM users WHERE email = p_email;
  IF v_id IS NOT NULL THEN
    RETURN QUERY SELECT v_id, false;
    RETURN;
  END IF;
  INSERT INTO users(email, full_name, password_hash) VALUES (p_email, p_full_name, p_password_hash)
  RETURNING id INTO v_id;
  RETURN QUERY SELECT v_id, true;
END $$;

-- Instancie les rôles par défaut d'une école à partir des modèles.
CREATE FUNCTION app_seed_tenant_roles(p_tenant_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_tenant_id IS DISTINCT FROM app_tenant_id() THEN
    RAISE EXCEPTION 'tenant context mismatch' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO roles(tenant_id, code, name, description, template_code, is_system)
  SELECT p_tenant_id, t.code, t.name, t.description, t.code, true
  FROM role_templates t WHERE t.scope = 'school'
  ON CONFLICT (tenant_id, code) DO NOTHING;

  INSERT INTO role_permissions(tenant_id, role_id, permission_code)
  SELECT p_tenant_id, r.id, tp.permission_code
  FROM roles r JOIN role_template_permissions tp ON tp.template_code = r.template_code
  WHERE r.tenant_id = p_tenant_id
  ON CONFLICT DO NOTHING;
END $$;

-- =====================================================================
-- Droits du rôle d'exécution erp_app (principe du moindre privilège)
-- =====================================================================
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;

GRANT SELECT ON permissions, role_templates, role_template_permissions TO erp_app;
GRANT SELECT, INSERT, UPDATE ON tenants TO erp_app;
-- users : les colonnes secrètes ne sont pas lisibles directement.
GRANT SELECT (id, email, full_name, phone, mfa_enabled, is_active, last_login_at, created_at, updated_at)
  ON users TO erp_app;
GRANT UPDATE (full_name, phone, password_hash, password_changed_at, mfa_secret_enc, mfa_enabled, is_active)
  ON users TO erp_app;
GRANT SELECT, INSERT, DELETE ON platform_user_roles TO erp_app;
GRANT SELECT, INSERT, UPDATE ON memberships TO erp_app;
GRANT SELECT, INSERT, UPDATE ON roles TO erp_app;
GRANT SELECT, INSERT, DELETE ON role_permissions TO erp_app;
GRANT SELECT, INSERT, DELETE ON membership_roles TO erp_app;
GRANT SELECT, INSERT, UPDATE ON sessions TO erp_app;
GRANT SELECT, INSERT, UPDATE ON support_sessions TO erp_app;
GRANT SELECT, INSERT ON audit_log TO erp_app;
GRANT USAGE ON SEQUENCE audit_log_id_seq TO erp_app;

GRANT EXECUTE ON FUNCTION app_tenant_id(), app_user_id(), app_is_platform(), set_updated_at(),
  auth_get_credentials_by_email(citext), auth_get_own_credentials(),
  auth_record_login(citext, inet, uuid, boolean, int, int), auth_recent_failures(citext, inet, int),
  auth_resolve_session(bytea), auth_consume_totp_step(uuid, bigint), audit_auth_event(uuid, text, jsonb, inet, text),
  app_find_or_create_user(citext, text, text), app_seed_tenant_roles(uuid),
  role_permissions_scope_check(), audit_log_immutable(), tenants_guard_platform_columns()
TO erp_app;
