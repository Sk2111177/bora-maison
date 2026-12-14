-- =====================================================================
-- 0003 — Phase 2 : années scolaires, niveaux, classes, élèves,
--        responsables (parents/tuteurs), inscriptions.
--
-- Mêmes règles qu'en 0001 : tenant_id partout, RLS, clés étrangères
-- composites (id, tenant_id), aucune suppression des données scolaires
-- (statuts + historique), écriture interdite dans une année clôturée.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------------------------------------------------------------------
-- Compteurs par école (numéros matricules, plus tard numéros de reçus)
-- ---------------------------------------------------------------------
CREATE TABLE tenant_counters (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  key       text NOT NULL,
  value     bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, key)
);

-- Incrément atomique : la ligne est verrouillée jusqu'à la fin de la
-- transaction, deux inscriptions simultanées n'obtiennent jamais le même numéro.
CREATE FUNCTION app_next_counter(p_key text) RETURNS bigint
LANGUAGE sql AS $$
  INSERT INTO tenant_counters(tenant_id, key, value) VALUES (app_tenant_id(), p_key, 1)
  ON CONFLICT (tenant_id, key) DO UPDATE SET value = tenant_counters.value + 1
  RETURNING value
$$;

-- ---------------------------------------------------------------------
-- Années scolaires
-- ---------------------------------------------------------------------
CREATE TABLE academic_years (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  name        text NOT NULL CHECK (length(name) BETWEEN 4 AND 40),
  starts_on   date NOT NULL,
  ends_on     date NOT NULL,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('planned', 'open', 'closed')),
  is_current  boolean NOT NULL DEFAULT false,
  closed_at   timestamptz,
  closed_by   uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on > starts_on AND ends_on <= starts_on + interval '18 months'),
  CHECK (NOT (is_current AND status = 'closed')),
  UNIQUE (tenant_id, name),
  UNIQUE (id, tenant_id),
  -- Deux années d'une même école ne peuvent pas se chevaucher.
  EXCLUDE USING gist (tenant_id WITH =, daterange(starts_on, ends_on, '[]') WITH &&)
);
CREATE UNIQUE INDEX academic_years_one_current ON academic_years(tenant_id) WHERE is_current;
CREATE TRIGGER academic_years_updated_at BEFORE UPDATE ON academic_years FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------
-- Niveaux (ex. 1re primaire, 7e EB, 3e humanités) : configurables par école
-- ---------------------------------------------------------------------
CREATE TABLE levels (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  code       text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  name       text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  cycle      text NOT NULL CHECK (cycle IN ('maternelle', 'primaire', 'education_de_base', 'humanites', 'superieur', 'autre')),
  sort_order int NOT NULL DEFAULT 0,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  UNIQUE (id, tenant_id)
);
CREATE TRIGGER levels_updated_at BEFORE UPDATE ON levels FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------
-- Classes (propres à une année scolaire)
-- ---------------------------------------------------------------------
CREATE TABLE classes (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              uuid NOT NULL REFERENCES tenants(id),
  academic_year_id       uuid NOT NULL,
  level_id               uuid NOT NULL,
  name                   text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  option_label           text CHECK (length(option_label) <= 80),
  capacity               int CHECK (capacity BETWEEN 1 AND 500),
  room                   text CHECK (length(room) <= 60),
  homeroom_membership_id uuid,
  is_active              boolean NOT NULL DEFAULT true,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, academic_year_id, name),
  UNIQUE (id, tenant_id),
  UNIQUE (id, academic_year_id, tenant_id),
  FOREIGN KEY (academic_year_id, tenant_id) REFERENCES academic_years(id, tenant_id),
  FOREIGN KEY (level_id, tenant_id) REFERENCES levels(id, tenant_id),
  FOREIGN KEY (homeroom_membership_id, tenant_id) REFERENCES memberships(id, tenant_id)
);
CREATE INDEX classes_year_idx ON classes(tenant_id, academic_year_id);
CREATE TRIGGER classes_updated_at BEFORE UPDATE ON classes FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------
-- Élèves (fiche permanente, indépendante des années)
-- ---------------------------------------------------------------------
CREATE TABLE students (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  matricule       text NOT NULL CHECK (matricule ~ '^[A-Za-z0-9/._-]{1,30}$'),
  last_name       text NOT NULL CHECK (length(last_name) BETWEEN 1 AND 80),   -- nom
  post_name       text CHECK (length(post_name) <= 80),                        -- postnom
  first_name      text CHECK (length(first_name) <= 80),                       -- prénom
  gender          char(1) NOT NULL CHECK (gender IN ('M', 'F')),
  birth_date      date CHECK (birth_date > '1900-01-01'),
  birth_place     text CHECK (length(birth_place) <= 120),
  nationality     char(2) NOT NULL DEFAULT 'CD' CHECK (nationality ~ '^[A-Z]{2}$'),
  address         text CHECK (length(address) <= 500),
  phone           text CHECK (length(phone) <= 40),
  email           citext CHECK (length(email) <= 254),
  previous_school text CHECK (length(previous_school) <= 200),
  medical_notes   text CHECK (length(medical_notes) <= 2000),
  notes           text CHECK (length(notes) <= 2000),
  status          text NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active', 'inactive', 'graduated', 'transferred', 'withdrawn')),
  client_ref      uuid,
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (coalesce(post_name, first_name) IS NOT NULL),
  UNIQUE (tenant_id, matricule),
  UNIQUE (tenant_id, client_ref),
  UNIQUE (id, tenant_id)
);
CREATE INDEX students_search_idx ON students USING gin (
  lower(last_name || ' ' || coalesce(post_name, '') || ' ' || coalesce(first_name, '') || ' ' || matricule) gin_trgm_ops
);
CREATE INDEX students_tenant_name_idx ON students(tenant_id, last_name, post_name, first_name);
CREATE TRIGGER students_updated_at BEFORE UPDATE ON students FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------
-- Responsables (parents, tuteurs) ; user_id servira à l'espace parents (Phase 7)
-- ---------------------------------------------------------------------
CREATE TABLE guardians (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  full_name  text NOT NULL CHECK (length(full_name) BETWEEN 2 AND 200),
  phone      text CHECK (length(phone) <= 40),
  phone2     text CHECK (length(phone2) <= 40),
  email      citext CHECK (length(email) <= 254),
  address    text CHECK (length(address) <= 500),
  profession text CHECK (length(profession) <= 120),
  user_id    uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id)
);
CREATE INDEX guardians_phone_idx ON guardians(tenant_id, phone);
CREATE TRIGGER guardians_updated_at BEFORE UPDATE ON guardians FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE student_guardians (
  tenant_id    uuid NOT NULL,
  student_id   uuid NOT NULL,
  guardian_id  uuid NOT NULL,
  relationship text NOT NULL CHECK (relationship IN ('pere', 'mere', 'tuteur', 'tutrice', 'grand_parent', 'frere_soeur', 'autre')),
  is_primary   boolean NOT NULL DEFAULT false,
  can_pickup   boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, guardian_id),
  FOREIGN KEY (student_id, tenant_id) REFERENCES students(id, tenant_id),
  FOREIGN KEY (guardian_id, tenant_id) REFERENCES guardians(id, tenant_id)
);
CREATE UNIQUE INDEX student_guardians_one_primary ON student_guardians(student_id) WHERE is_primary;
CREATE INDEX student_guardians_guardian_idx ON student_guardians(guardian_id);

-- ---------------------------------------------------------------------
-- Inscriptions : une seule inscription (non annulée) par élève et par année
-- ---------------------------------------------------------------------
CREATE TABLE enrollments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  student_id       uuid NOT NULL,
  academic_year_id uuid NOT NULL,
  class_id         uuid NOT NULL,
  kind             text NOT NULL DEFAULT 'new' CHECK (kind IN ('new', 'reenrollment', 'transfer_in')),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'withdrawn', 'completed', 'cancelled')),
  enrolled_on      date NOT NULL DEFAULT current_date,
  left_on          date,
  leave_reason     text CHECK (length(leave_reason) <= 1000),
  client_ref       uuid,
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, client_ref),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (student_id, tenant_id) REFERENCES students(id, tenant_id),
  -- La classe doit appartenir à la même année ET à la même école.
  FOREIGN KEY (class_id, academic_year_id, tenant_id) REFERENCES classes(id, academic_year_id, tenant_id),
  CHECK (status NOT IN ('withdrawn', 'cancelled') OR (leave_reason IS NOT NULL AND length(leave_reason) >= 3)),
  CHECK (status <> 'withdrawn' OR left_on IS NOT NULL),
  CHECK (left_on IS NULL OR left_on >= enrolled_on)
);
CREATE UNIQUE INDEX enrollments_one_per_year ON enrollments(student_id, academic_year_id) WHERE status <> 'cancelled';
CREATE INDEX enrollments_class_idx ON enrollments(class_id) WHERE status = 'active';
CREATE INDEX enrollments_tenant_year_idx ON enrollments(tenant_id, academic_year_id);
CREATE TRIGGER enrollments_updated_at BEFORE UPDATE ON enrollments FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Historique des mouvements (ajout seul) : inscription, changement de classe, départ...
CREATE TABLE enrollment_events (
  id            bigserial PRIMARY KEY,
  tenant_id     uuid NOT NULL,
  enrollment_id uuid NOT NULL,
  event         text NOT NULL CHECK (event IN ('enrolled', 'transferred', 'withdrawn', 'cancelled', 'completed', 'reactivated')),
  from_class_id uuid,
  to_class_id   uuid,
  reason        text,
  actor_user_id uuid REFERENCES users(id),
  at            timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (enrollment_id, tenant_id) REFERENCES enrollments(id, tenant_id)
);
CREATE INDEX enrollment_events_enrollment_idx ON enrollment_events(enrollment_id, at);

-- ---------------------------------------------------------------------
-- Année clôturée : plus aucune création ni modification de classe ou d'inscription.
-- ---------------------------------------------------------------------
CREATE FUNCTION guard_closed_year() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM academic_years WHERE id = NEW.academic_year_id AND status = 'closed') THEN
    RAISE EXCEPTION 'academic year is closed' USING ERRCODE = 'check_violation', HINT = 'YEAR_CLOSED';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.academic_year_id IS DISTINCT FROM OLD.academic_year_id THEN
    RAISE EXCEPTION 'academic year cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER classes_closed_year BEFORE INSERT OR UPDATE ON classes FOR EACH ROW EXECUTE FUNCTION guard_closed_year();
CREATE TRIGGER enrollments_closed_year BEFORE INSERT OR UPDATE ON enrollments FOR EACH ROW EXECUTE FUNCTION guard_closed_year();

-- L'élève et l'année d'une inscription sont immuables (on annule et on recrée).
CREATE FUNCTION enrollments_immutable_keys() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.student_id IS DISTINCT FROM OLD.student_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'enrollment student cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER enrollments_keys BEFORE UPDATE ON enrollments FOR EACH ROW EXECUTE FUNCTION enrollments_immutable_keys();

CREATE FUNCTION append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER enrollment_events_append_only BEFORE UPDATE OR DELETE ON enrollment_events
  FOR EACH ROW EXECUTE FUNCTION append_only();

-- =====================================================================
-- RLS
-- =====================================================================
ALTER TABLE tenant_counters   ENABLE ROW LEVEL SECURITY;
ALTER TABLE academic_years    ENABLE ROW LEVEL SECURITY;
ALTER TABLE levels            ENABLE ROW LEVEL SECURITY;
ALTER TABLE classes           ENABLE ROW LEVEL SECURITY;
ALTER TABLE students          ENABLE ROW LEVEL SECURITY;
ALTER TABLE guardians         ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_guardians ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollments       ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollment_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON tenant_counters   FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON academic_years    FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON levels            FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON classes           FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON students          FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON guardians         FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON student_guardians FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON enrollments       FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON enrollment_events FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());

-- =====================================================================
-- Droits : pas de DELETE sur les données scolaires (statuts + historique),
-- sauf le lien élève ↔ responsable qui peut être retiré.
-- =====================================================================
GRANT SELECT, INSERT, UPDATE ON tenant_counters, academic_years, levels, classes, students, guardians, enrollments TO erp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON student_guardians TO erp_app;
GRANT SELECT, INSERT ON enrollment_events TO erp_app;
GRANT USAGE ON SEQUENCE enrollment_events_id_seq TO erp_app;
GRANT EXECUTE ON FUNCTION app_next_counter(text), guard_closed_year(), enrollments_immutable_keys(), append_only() TO erp_app;

-- =====================================================================
-- Permissions de la Phase 2 et rattachement aux modèles de rôles
-- =====================================================================
INSERT INTO permissions(code, scope, module, action, description) VALUES
  ('school.years.read',         'school', 'annees',      'read',   'Consulter les années scolaires et niveaux'),
  ('school.years.create',       'school', 'annees',      'create', 'Créer une année scolaire ou un niveau'),
  ('school.years.update',       'school', 'annees',      'update', 'Modifier, ouvrir, clôturer une année ; gérer les niveaux'),
  ('school.classes.read',       'school', 'classes',     'read',   'Consulter les classes'),
  ('school.classes.create',     'school', 'classes',     'create', 'Créer des classes'),
  ('school.classes.update',     'school', 'classes',     'update', 'Modifier des classes'),
  ('school.students.read',      'school', 'eleves',      'read',   'Consulter les fiches élèves et responsables'),
  ('school.students.create',    'school', 'eleves',      'create', 'Créer une fiche élève'),
  ('school.students.update',    'school', 'eleves',      'update', 'Modifier une fiche élève et ses responsables'),
  ('school.students.export',    'school', 'eleves',      'export', 'Exporter les listes d''élèves (CSV)'),
  ('school.enrollments.read',   'school', 'inscriptions','read',   'Consulter les inscriptions et effectifs'),
  ('school.enrollments.create', 'school', 'inscriptions','create', 'Inscrire ou réinscrire un élève'),
  ('school.enrollments.update', 'school', 'inscriptions','update', 'Changer un élève de classe'),
  ('school.enrollments.cancel', 'school', 'inscriptions','cancel', 'Enregistrer un départ ou annuler une inscription');

INSERT INTO role_template_permissions(template_code, permission_code)
SELECT t, p FROM (VALUES
  ('owner', 'school.years.read'), ('owner', 'school.years.create'), ('owner', 'school.years.update'),
  ('owner', 'school.classes.read'), ('owner', 'school.classes.create'), ('owner', 'school.classes.update'),
  ('owner', 'school.students.read'), ('owner', 'school.students.create'), ('owner', 'school.students.update'),
  ('owner', 'school.students.export'), ('owner', 'school.enrollments.read'), ('owner', 'school.enrollments.create'),
  ('owner', 'school.enrollments.update'), ('owner', 'school.enrollments.cancel'),
  ('director', 'school.years.read'), ('director', 'school.years.create'), ('director', 'school.years.update'),
  ('director', 'school.classes.read'), ('director', 'school.classes.create'), ('director', 'school.classes.update'),
  ('director', 'school.students.read'), ('director', 'school.students.create'), ('director', 'school.students.update'),
  ('director', 'school.students.export'), ('director', 'school.enrollments.read'), ('director', 'school.enrollments.create'),
  ('director', 'school.enrollments.update'), ('director', 'school.enrollments.cancel'),
  ('secretary', 'school.years.read'), ('secretary', 'school.classes.read'),
  ('secretary', 'school.students.read'), ('secretary', 'school.students.create'), ('secretary', 'school.students.update'),
  ('secretary', 'school.students.export'), ('secretary', 'school.enrollments.read'), ('secretary', 'school.enrollments.create'),
  ('secretary', 'school.enrollments.update'), ('secretary', 'school.enrollments.cancel'),
  ('academic_manager', 'school.years.read'), ('academic_manager', 'school.classes.read'),
  ('academic_manager', 'school.classes.create'), ('academic_manager', 'school.classes.update'),
  ('academic_manager', 'school.students.read'), ('academic_manager', 'school.students.export'),
  ('academic_manager', 'school.enrollments.read'), ('academic_manager', 'school.enrollments.update'),
  ('prefect', 'school.years.read'), ('prefect', 'school.classes.read'), ('prefect', 'school.classes.update'),
  ('prefect', 'school.students.read'), ('prefect', 'school.students.export'),
  ('prefect', 'school.enrollments.read'), ('prefect', 'school.enrollments.update'),
  ('teacher', 'school.years.read'), ('teacher', 'school.classes.read'), ('teacher', 'school.students.read'),
  ('teacher', 'school.enrollments.read'),
  ('accountant', 'school.years.read'), ('accountant', 'school.classes.read'), ('accountant', 'school.students.read'),
  ('accountant', 'school.enrollments.read'), ('accountant', 'school.students.export'),
  ('cashier', 'school.years.read'), ('cashier', 'school.classes.read'), ('cashier', 'school.students.read'),
  ('cashier', 'school.enrollments.read')
  -- parent : aucun accès aux listes d'élèves (espace parents limité à ses enfants en Phase 7)
  -- hr_manager : aucun besoin des fiches élèves
) AS v(t, p);

-- Propagation aux écoles existantes : les rôles système reçoivent les nouvelles
-- permissions de leur modèle (les permissions déjà personnalisées ne sont pas retirées).
INSERT INTO role_permissions(tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, tp.permission_code
FROM roles r
JOIN role_template_permissions tp ON tp.template_code = r.template_code
JOIN permissions p ON p.code = tp.permission_code
WHERE r.is_system AND p.code LIKE ANY (ARRAY['school.years.%', 'school.classes.%', 'school.students.%', 'school.enrollments.%'])
ON CONFLICT DO NOTHING;
