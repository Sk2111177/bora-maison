-- =====================================================================
-- 0002 — Catalogue des permissions et modèles de rôles (Phase 1)
--
-- Seules les permissions des modules RÉELLEMENT livrés figurent ici.
-- Chaque phase suivante ajoute ses permissions dans sa propre migration
-- (élèves, paiements, comptabilité, paie...).
-- =====================================================================

INSERT INTO permissions(code, scope, module, action, description) VALUES
  -- Établissement
  ('school.profile.read',    'school', 'school', 'read',   'Consulter la fiche de l''établissement'),
  ('school.profile.update',  'school', 'school', 'update', 'Modifier la fiche et les paramètres de l''établissement'),
  ('school.users.read',      'school', 'users',  'read',   'Consulter les utilisateurs de l''établissement'),
  ('school.users.create',    'school', 'users',  'create', 'Ajouter un utilisateur à l''établissement'),
  ('school.users.update',    'school', 'users',  'update', 'Activer, désactiver un utilisateur, attribuer des rôles'),
  ('school.roles.read',      'school', 'roles',  'read',   'Consulter les rôles et leurs permissions'),
  ('school.roles.create',    'school', 'roles',  'create', 'Créer un rôle personnalisé'),
  ('school.roles.update',    'school', 'roles',  'update', 'Modifier les permissions d''un rôle'),
  ('school.audit.read',      'school', 'audit',  'read',   'Consulter le journal d''audit de l''établissement'),
  ('school.data.export',     'school', 'data',   'export', 'Exporter toutes les données de l''établissement'),
  -- Plateforme
  ('platform.tenants.read',    'platform', 'tenants', 'read',   'Consulter les établissements abonnés'),
  ('platform.tenants.create',  'platform', 'tenants', 'create', 'Créer un établissement'),
  ('platform.tenants.update',  'platform', 'tenants', 'update', 'Modifier la fiche d''un établissement'),
  ('platform.tenants.status',  'platform', 'tenants', 'manage', 'Changer le statut (essai, actif, suspendu...)'),
  ('platform.tenants.export',  'platform', 'tenants', 'export', 'Exporter les données d''un établissement'),
  ('platform.support.access',  'platform', 'support', 'read',   'Ouvrir un accès support (lecture seule, motivé, limité)'),
  ('platform.audit.read',      'platform', 'audit',   'read',   'Consulter le journal d''audit global'),
  ('platform.staff.manage',    'platform', 'staff',   'manage', 'Attribuer les rôles de la plateforme');

INSERT INTO role_templates(code, scope, name, description, sort_order) VALUES
  ('platform_super_admin',   'platform', 'Super administrateur',      'Accès complet à l''administration centrale', 1),
  ('platform_tech_admin',    'platform', 'Administrateur technique',  'Exploitation technique, exports', 2),
  ('platform_sales',         'platform', 'Responsable commercial',    'Établissements et abonnements', 3),
  ('platform_support',       'platform', 'Support technique',         'Assistance aux établissements (accès motivé)', 4),
  ('platform_auditor',       'platform', 'Auditeur de la plateforme', 'Lecture seule et journal d''audit', 5),
  ('owner',              'school', 'Propriétaire de l''école', 'Tous les droits sur l''établissement', 1),
  ('director',           'school', 'Directeur',                'Direction de l''établissement', 2),
  ('accountant',         'school', 'Comptable',                'Comptabilité et rapports financiers', 3),
  ('cashier',            'school', 'Caissier',                 'Encaissements et caisse', 4),
  ('secretary',          'school', 'Secrétaire',               'Secrétariat, inscriptions', 5),
  ('academic_manager',   'school', 'Responsable pédagogique',  'Organisation pédagogique', 6),
  ('prefect',            'school', 'Préfet des études',        'Suivi des études et discipline', 7),
  ('teacher',            'school', 'Enseignant',               'Cours, notes, présences', 8),
  ('hr_manager',         'school', 'Responsable RH',           'Personnel et paie', 9),
  ('parent',             'school', 'Parent',                   'Suivi de ses enfants', 10);

INSERT INTO role_template_permissions(template_code, permission_code)
SELECT t, p FROM (VALUES
  ('platform_super_admin', 'platform.tenants.read'), ('platform_super_admin', 'platform.tenants.create'),
  ('platform_super_admin', 'platform.tenants.update'), ('platform_super_admin', 'platform.tenants.status'),
  ('platform_super_admin', 'platform.tenants.export'), ('platform_super_admin', 'platform.support.access'),
  ('platform_super_admin', 'platform.audit.read'), ('platform_super_admin', 'platform.staff.manage'),
  ('platform_tech_admin', 'platform.tenants.read'), ('platform_tech_admin', 'platform.tenants.export'),
  ('platform_tech_admin', 'platform.support.access'), ('platform_tech_admin', 'platform.audit.read'),
  ('platform_sales', 'platform.tenants.read'), ('platform_sales', 'platform.tenants.create'),
  ('platform_sales', 'platform.tenants.update'), ('platform_sales', 'platform.tenants.status'),
  ('platform_support', 'platform.tenants.read'), ('platform_support', 'platform.support.access'),
  ('platform_auditor', 'platform.tenants.read'), ('platform_auditor', 'platform.audit.read'),

  ('owner', 'school.profile.read'), ('owner', 'school.profile.update'), ('owner', 'school.users.read'),
  ('owner', 'school.users.create'), ('owner', 'school.users.update'), ('owner', 'school.roles.read'),
  ('owner', 'school.roles.create'), ('owner', 'school.roles.update'), ('owner', 'school.audit.read'),
  ('owner', 'school.data.export'),
  ('director', 'school.profile.read'), ('director', 'school.profile.update'), ('director', 'school.users.read'),
  ('director', 'school.users.create'), ('director', 'school.users.update'), ('director', 'school.roles.read'),
  ('director', 'school.audit.read'),
  ('accountant', 'school.profile.read'), ('accountant', 'school.audit.read'),
  ('cashier', 'school.profile.read'),
  ('secretary', 'school.profile.read'), ('secretary', 'school.users.read'),
  ('academic_manager', 'school.profile.read'),
  ('prefect', 'school.profile.read'),
  ('teacher', 'school.profile.read'),
  ('hr_manager', 'school.profile.read'), ('hr_manager', 'school.users.read'),
  ('parent', 'school.profile.read')
) AS v(t, p);

-- Les permissions plateforme ne peuvent être portées que par des modèles plateforme,
-- et inversement (contrôle d'intégrité du catalogue).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM role_template_permissions tp
             JOIN role_templates t ON t.code = tp.template_code
             JOIN permissions p ON p.code = tp.permission_code
             WHERE t.scope <> p.scope) THEN
    RAISE EXCEPTION 'role template / permission scope mismatch';
  END IF;
END $$;

-- Un rôle plateforme attribué doit correspondre à un modèle « platform ».
CREATE FUNCTION platform_user_roles_scope_check() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT scope FROM role_templates WHERE code = NEW.role_code) <> 'platform' THEN
    RAISE EXCEPTION 'role % is not a platform role', NEW.role_code USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER platform_user_roles_scope BEFORE INSERT OR UPDATE ON platform_user_roles
  FOR EACH ROW EXECUTE FUNCTION platform_user_roles_scope_check();
GRANT EXECUTE ON FUNCTION platform_user_roles_scope_check() TO erp_app;

-- Écriture dans platform_user_roles : uniquement depuis le périmètre plateforme.
CREATE POLICY platform_user_roles_write ON platform_user_roles FOR INSERT WITH CHECK (app_is_platform());
CREATE POLICY platform_user_roles_delete ON platform_user_roles FOR DELETE USING (app_is_platform());
