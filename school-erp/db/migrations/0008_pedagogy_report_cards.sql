-- =====================================================================
-- Phase 6 : gestion pédagogique et bulletins scolaires.
--
--  * subjects            : catalogue des cours (branches) propre à chaque école ;
--  * grading_schemes     : organisation de l'année (trimestres, semestres…) ;
--  * evaluation_periods  : périodes et examens d'un barème (P1, P2, EX1…) ;
--  * classes.grading_scheme_id : barème suivi par une classe ;
--  * class_courses       : cours d'une classe, maxima, enseignant titulaire ;
--  * grade_sheets        : fiche de cotes (un cours × une période), circuit
--                          brouillon → remise → validée (verrouillée) ;
--  * grades              : cotes des élèves ; modifiables uniquement sur une
--                          fiche en brouillon d'une période ouverte ;
--  * grade_history       : historique automatique (ajout seul) de chaque
--                          changement de cote ;
--  * conduct_marks       : conduite, absences et appréciation par période ;
--  * report_publications : bulletins publiés d'une classe jusqu'à une période,
--                          instantané figé ; annulation motivée seulement.
--
-- Règles garanties par la base :
--  * une cote ne dépasse jamais le maximum du cours pour la période ;
--  * une fiche validée ne bouge plus (réouverture motivée, impossible si un
--    bulletin publié couvre la période) ; le validateur n'est jamais celui
--    qui a remis la fiche ;
--  * une fiche ne peut être validée que si chaque élève de la classe a une
--    cote ou une absence ;
--  * un bulletin ne peut être publié que si toutes les fiches des périodes
--    couvertes sont validées ; son contenu publié est immuable ;
--  * année clôturée : plus aucune écriture pédagogique.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Catalogue des cours
-- ---------------------------------------------------------------------
CREATE TABLE subjects (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  code       text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  name       text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  domain     text CHECK (length(domain) <= 80),
  sort_order int NOT NULL DEFAULT 0,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  UNIQUE (id, tenant_id)
);
CREATE TRIGGER subjects_updated_at BEFORE UPDATE ON subjects FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------
-- Barèmes et périodes d'évaluation (par année scolaire)
-- ---------------------------------------------------------------------
CREATE TABLE grading_schemes (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  academic_year_id uuid NOT NULL,
  name             text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  term_label       text NOT NULL DEFAULT 'Trimestre' CHECK (term_label IN ('Trimestre', 'Semestre', 'Période')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, academic_year_id, name),
  UNIQUE (id, tenant_id),
  UNIQUE (id, academic_year_id, tenant_id),
  FOREIGN KEY (academic_year_id, tenant_id) REFERENCES academic_years(id, tenant_id)
);
CREATE TRIGGER grading_schemes_closed_year BEFORE INSERT OR UPDATE ON grading_schemes FOR EACH ROW EXECUTE FUNCTION guard_closed_year();

CREATE TABLE evaluation_periods (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  scheme_id  uuid NOT NULL,
  code       text NOT NULL CHECK (code ~ '^[A-Z0-9]{1,6}$'),
  name       text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  kind       text NOT NULL CHECK (kind IN ('period', 'exam')),
  term_no    smallint NOT NULL CHECK (term_no BETWEEN 1 AND 4),
  sort_order smallint NOT NULL CHECK (sort_order BETWEEN 1 AND 30),
  starts_on  date,
  ends_on    date,
  status     text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'open', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scheme_id, code),
  UNIQUE (scheme_id, sort_order),
  UNIQUE (id, tenant_id),
  CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on),
  FOREIGN KEY (scheme_id, tenant_id) REFERENCES grading_schemes(id, tenant_id)
);
CREATE TRIGGER evaluation_periods_updated_at BEFORE UPDATE ON evaluation_periods FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Année clôturée → rien ne bouge ; structure figée dès qu'une fiche existe.
CREATE FUNCTION evaluation_periods_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM grading_schemes s JOIN academic_years y ON y.id = s.academic_year_id
              WHERE s.id = NEW.scheme_id AND y.status = 'closed') THEN
    RAISE EXCEPTION 'academic year is closed' USING ERRCODE = 'check_violation', HINT = 'YEAR_CLOSED';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.scheme_id IS DISTINCT FROM OLD.scheme_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
      RAISE EXCEPTION 'period scheme cannot be changed' USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW.kind, NEW.term_no, NEW.sort_order, NEW.code) IS DISTINCT FROM (OLD.kind, OLD.term_no, OLD.sort_order, OLD.code)
       AND EXISTS (SELECT 1 FROM grade_sheets WHERE period_id = OLD.id) THEN
      RAISE EXCEPTION 'period structure is frozen once grades exist' USING ERRCODE = 'check_violation', HINT = 'GRADES_EXIST';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Barème suivi par chaque classe (même année que la classe).
ALTER TABLE classes
  ADD COLUMN grading_scheme_id uuid,
  ADD FOREIGN KEY (grading_scheme_id, academic_year_id, tenant_id) REFERENCES grading_schemes(id, academic_year_id, tenant_id);

-- ---------------------------------------------------------------------
-- Cours d'une classe
-- ---------------------------------------------------------------------
CREATE TABLE class_courses (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id),
  academic_year_id      uuid NOT NULL,
  class_id              uuid NOT NULL,
  subject_id            uuid NOT NULL,
  max_period            numeric(6,2) NOT NULL CHECK (max_period > 0 AND max_period <= 1000),
  max_exam              numeric(6,2) NOT NULL CHECK (max_exam > 0 AND max_exam <= 2000),
  teacher_membership_id uuid,
  sort_order            int NOT NULL DEFAULT 0,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (class_id, subject_id),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (class_id, academic_year_id, tenant_id) REFERENCES classes(id, academic_year_id, tenant_id),
  FOREIGN KEY (subject_id, tenant_id) REFERENCES subjects(id, tenant_id),
  FOREIGN KEY (teacher_membership_id, tenant_id) REFERENCES memberships(id, tenant_id)
);
CREATE INDEX class_courses_teacher_idx ON class_courses(teacher_membership_id);
CREATE TRIGGER class_courses_updated_at BEFORE UPDATE ON class_courses FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER class_courses_closed_year BEFORE INSERT OR UPDATE ON class_courses FOR EACH ROW EXECUTE FUNCTION guard_closed_year();

-- Maxima, classe et cours figés dès qu'une fiche existe ; suppression
-- possible seulement tant qu'aucune fiche n'a été ouverte.
CREATE FUNCTION class_courses_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM grade_sheets WHERE class_course_id = OLD.id) THEN
    IF TG_OP = 'DELETE' OR (NEW.class_id, NEW.subject_id, NEW.max_period, NEW.max_exam, NEW.tenant_id)
         IS DISTINCT FROM (OLD.class_id, OLD.subject_id, OLD.max_period, OLD.max_exam, OLD.tenant_id) THEN
      RAISE EXCEPTION 'course is frozen once grades exist' USING ERRCODE = 'check_violation', HINT = 'GRADES_EXIST';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM academic_years WHERE id = OLD.academic_year_id AND status = 'closed') THEN
      RAISE EXCEPTION 'academic year is closed' USING ERRCODE = 'check_violation', HINT = 'YEAR_CLOSED';
    END IF;
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------
-- Fiches de cotes
-- ---------------------------------------------------------------------
CREATE TABLE grade_sheets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  class_course_id uuid NOT NULL,
  period_id       uuid NOT NULL,
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'validated')),
  submitted_by    uuid REFERENCES users(id),
  submitted_at    timestamptz,
  validated_by    uuid REFERENCES users(id),
  validated_at    timestamptz,
  last_reason     text CHECK (length(last_reason) <= 1000),
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (class_course_id, period_id),
  UNIQUE (id, tenant_id),
  CHECK (status = 'draft' OR (submitted_by IS NOT NULL AND submitted_at IS NOT NULL)),
  CHECK (status <> 'validated' OR (validated_by IS NOT NULL AND validated_at IS NOT NULL AND validated_by <> submitted_by)),
  FOREIGN KEY (class_course_id, tenant_id) REFERENCES class_courses(id, tenant_id),
  FOREIGN KEY (period_id, tenant_id) REFERENCES evaluation_periods(id, tenant_id)
);
CREATE INDEX grade_sheets_period_idx ON grade_sheets(period_id);
CREATE TRIGGER grade_sheets_updated_at BEFORE UPDATE ON grade_sheets FOR EACH ROW EXECUTE FUNCTION set_updated_at();


CREATE FUNCTION grade_sheets_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  cc record;
  per record;
  missing int;
BEGIN
  SELECT c.class_id, c.academic_year_id, cl.grading_scheme_id INTO cc
    FROM class_courses c JOIN classes cl ON cl.id = c.class_id WHERE c.id = NEW.class_course_id;
  SELECT scheme_id, status INTO per FROM evaluation_periods WHERE id = NEW.period_id;
  IF EXISTS (SELECT 1 FROM academic_years WHERE id = cc.academic_year_id AND status = 'closed') THEN
    RAISE EXCEPTION 'academic year is closed' USING ERRCODE = 'check_violation', HINT = 'YEAR_CLOSED';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF cc.grading_scheme_id IS DISTINCT FROM per.scheme_id THEN
      RAISE EXCEPTION 'period does not belong to the class grading scheme' USING ERRCODE = 'check_violation', HINT = 'SCHEME_MISMATCH';
    END IF;
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'a grade sheet starts as draft' USING ERRCODE = 'check_violation', HINT = 'SHEET_STATE';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.class_course_id, NEW.period_id, NEW.tenant_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.class_course_id, OLD.period_id, OLD.tenant_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'grade sheet keys are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = OLD.status THEN
    IF (NEW.submitted_by, NEW.validated_by, NEW.last_reason) IS DISTINCT FROM (OLD.submitted_by, OLD.validated_by, OLD.last_reason) THEN
      RAISE EXCEPTION 'grade sheet workflow fields only change with the status' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'draft' AND NEW.status = 'submitted' THEN
    NULL;
  ELSIF OLD.status = 'submitted' AND NEW.status = 'validated' THEN
    SELECT count(*) INTO missing
      FROM enrollments e
     WHERE e.class_id = cc.class_id AND e.status IN ('active', 'completed')
       AND NOT EXISTS (SELECT 1 FROM grades g WHERE g.sheet_id = NEW.id AND g.enrollment_id = e.id
                         AND (g.score IS NOT NULL OR g.absence IS NOT NULL));
    IF missing > 0 THEN
      RAISE EXCEPTION '% student(s) without grade', missing USING ERRCODE = 'check_violation', HINT = 'SHEET_INCOMPLETE';
    END IF;
  ELSIF NEW.status = 'draft' AND OLD.status IN ('submitted', 'validated') THEN
    IF NEW.last_reason IS NULL OR length(trim(NEW.last_reason)) < 3 THEN
      RAISE EXCEPTION 'a reason is required to send a sheet back to draft' USING ERRCODE = 'check_violation', HINT = 'REASON_REQUIRED';
    END IF;
    IF OLD.status = 'validated' AND app_period_published(cc.class_id, NEW.period_id) THEN
      RAISE EXCEPTION 'a published report card covers this period' USING ERRCODE = 'check_violation', HINT = 'PUBLISHED';
    END IF;
    IF NEW.submitted_by IS NOT NULL OR NEW.validated_by IS NOT NULL THEN
      RAISE EXCEPTION 'workflow fields must be cleared' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    RAISE EXCEPTION 'grade sheet cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation', HINT = 'SHEET_STATE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER grade_sheets_guard BEFORE INSERT OR UPDATE ON grade_sheets FOR EACH ROW EXECUTE FUNCTION grade_sheets_guard();

-- ---------------------------------------------------------------------
-- Cotes
-- ---------------------------------------------------------------------
CREATE TABLE grades (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  sheet_id      uuid NOT NULL,
  enrollment_id uuid NOT NULL,
  score         numeric(6,2) CHECK (score >= 0),
  absence       text CHECK (absence IN ('justified', 'unjustified')),
  comment       text CHECK (length(comment) <= 200),
  updated_by    uuid REFERENCES users(id),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sheet_id, enrollment_id),
  CHECK (score IS NULL OR absence IS NULL),
  FOREIGN KEY (sheet_id, tenant_id) REFERENCES grade_sheets(id, tenant_id),
  FOREIGN KEY (enrollment_id, tenant_id) REFERENCES enrollments(id, tenant_id)
);
CREATE INDEX grades_enrollment_idx ON grades(enrollment_id);

CREATE FUNCTION grades_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  r record;
  mx numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'grades are never deleted (clear the score instead)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.sheet_id, NEW.enrollment_id, NEW.tenant_id) IS DISTINCT FROM (OLD.sheet_id, OLD.enrollment_id, OLD.tenant_id) THEN
    RAISE EXCEPTION 'grade keys are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT gs.status AS sheet_status, p.status AS period_status, p.kind, c.max_period, c.max_exam, c.class_id, y.status AS year_status
    INTO r
    FROM grade_sheets gs
    JOIN evaluation_periods p ON p.id = gs.period_id
    JOIN class_courses c ON c.id = gs.class_course_id
    JOIN academic_years y ON y.id = c.academic_year_id
   WHERE gs.id = NEW.sheet_id;
  IF NOT FOUND THEN
    RETURN NEW; -- fiche invisible (autre école) : la clé étrangère refusera l'écriture
  END IF;
  IF r.year_status = 'closed' THEN
    RAISE EXCEPTION 'academic year is closed' USING ERRCODE = 'check_violation', HINT = 'YEAR_CLOSED';
  END IF;
  IF r.sheet_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'grade sheet is %', r.sheet_status USING ERRCODE = 'check_violation', HINT = 'SHEET_LOCKED';
  END IF;
  IF r.period_status IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION 'evaluation period is not open' USING ERRCODE = 'check_violation', HINT = 'PERIOD_NOT_OPEN';
  END IF;
  mx := CASE WHEN r.kind = 'exam' THEN r.max_exam ELSE r.max_period END;
  IF NEW.score IS NOT NULL AND NEW.score > mx THEN
    RAISE EXCEPTION 'score % above maximum %', NEW.score, mx USING ERRCODE = 'check_violation', HINT = 'SCORE_ABOVE_MAX';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM enrollments WHERE id = NEW.enrollment_id AND class_id = r.class_id AND status IN ('active', 'completed')) THEN
    RAISE EXCEPTION 'student is not enrolled in this class' USING ERRCODE = 'check_violation', HINT = 'NOT_IN_CLASS';
  END IF;
  NEW.updated_at := now();
  NEW.updated_by := app_user_id();
  RETURN NEW;
END $$;
CREATE TRIGGER grades_guard BEFORE INSERT OR UPDATE OR DELETE ON grades FOR EACH ROW EXECUTE FUNCTION grades_guard();

-- Historique automatique : toute création ou modification de cote est tracée.
CREATE TABLE grade_history (
  id            bigserial PRIMARY KEY,
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  sheet_id      uuid NOT NULL,
  enrollment_id uuid NOT NULL,
  old_score     numeric(6,2),
  new_score     numeric(6,2),
  old_absence   text,
  new_absence   text,
  actor_user_id uuid REFERENCES users(id),
  at            timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (sheet_id, tenant_id) REFERENCES grade_sheets(id, tenant_id)
);
CREATE INDEX grade_history_sheet_idx ON grade_history(sheet_id, at);
CREATE TRIGGER grade_history_append_only BEFORE UPDATE OR DELETE ON grade_history FOR EACH ROW EXECUTE FUNCTION append_only();

CREATE FUNCTION grades_log() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.score, NEW.absence) IS NOT DISTINCT FROM (OLD.score, OLD.absence) THEN
    RETURN NULL;
  END IF;
  INSERT INTO grade_history(tenant_id, sheet_id, enrollment_id, old_score, new_score, old_absence, new_absence, actor_user_id)
  VALUES (NEW.tenant_id, NEW.sheet_id, NEW.enrollment_id,
          CASE WHEN TG_OP = 'UPDATE' THEN OLD.score END, NEW.score,
          CASE WHEN TG_OP = 'UPDATE' THEN OLD.absence END, NEW.absence, app_user_id());
  RETURN NULL;
END $$;
CREATE TRIGGER grades_log AFTER INSERT OR UPDATE ON grades FOR EACH ROW EXECUTE FUNCTION grades_log();

-- ---------------------------------------------------------------------
-- Conduite, absences et appréciation (par élève et par période)
-- ---------------------------------------------------------------------
CREATE TABLE conduct_marks (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  enrollment_id uuid NOT NULL,
  period_id     uuid NOT NULL,
  conduct       text CHECK (conduct IN ('E', 'TB', 'B', 'AB', 'M', 'MA')),
  absences      smallint CHECK (absences BETWEEN 0 AND 200),
  remark        text CHECK (length(remark) <= 300),
  updated_by    uuid REFERENCES users(id),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (enrollment_id, period_id),
  FOREIGN KEY (enrollment_id, tenant_id) REFERENCES enrollments(id, tenant_id),
  FOREIGN KEY (period_id, tenant_id) REFERENCES evaluation_periods(id, tenant_id)
);

CREATE FUNCTION conduct_marks_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  e record;
  p record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'conduct marks are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.enrollment_id, NEW.period_id, NEW.tenant_id) IS DISTINCT FROM (OLD.enrollment_id, OLD.period_id, OLD.tenant_id) THEN
    RAISE EXCEPTION 'conduct keys are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT en.class_id, en.status, cl.grading_scheme_id, y.status AS year_status INTO e
    FROM enrollments en JOIN classes cl ON cl.id = en.class_id JOIN academic_years y ON y.id = en.academic_year_id
   WHERE en.id = NEW.enrollment_id;
  SELECT scheme_id, status INTO p FROM evaluation_periods WHERE id = NEW.period_id;
  IF e.year_status = 'closed' THEN
    RAISE EXCEPTION 'academic year is closed' USING ERRCODE = 'check_violation', HINT = 'YEAR_CLOSED';
  END IF;
  IF e.grading_scheme_id IS DISTINCT FROM p.scheme_id OR e.status NOT IN ('active', 'completed') THEN
    RAISE EXCEPTION 'student is not enrolled in a class following this period' USING ERRCODE = 'check_violation', HINT = 'NOT_IN_CLASS';
  END IF;
  IF p.status IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION 'evaluation period is not open' USING ERRCODE = 'check_violation', HINT = 'PERIOD_NOT_OPEN';
  END IF;
  IF app_period_published(e.class_id, NEW.period_id) THEN
    RAISE EXCEPTION 'a published report card covers this period' USING ERRCODE = 'check_violation', HINT = 'PUBLISHED';
  END IF;
  NEW.updated_at := now();
  NEW.updated_by := app_user_id();
  RETURN NEW;
END $$;
CREATE TRIGGER conduct_marks_guard BEFORE INSERT OR UPDATE OR DELETE ON conduct_marks FOR EACH ROW EXECUTE FUNCTION conduct_marks_guard();

-- ---------------------------------------------------------------------
-- Bulletins publiés (instantané figé d'une classe jusqu'à une période)
-- ---------------------------------------------------------------------
CREATE TABLE report_publications (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  academic_year_id uuid NOT NULL,
  class_id         uuid NOT NULL,
  period_id        uuid NOT NULL,
  status           text NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'cancelled')),
  data             jsonb NOT NULL,
  published_by     uuid NOT NULL REFERENCES users(id),
  published_at     timestamptz NOT NULL DEFAULT now(),
  cancelled_by     uuid REFERENCES users(id),
  cancelled_at     timestamptz,
  cancel_reason    text CHECK (length(cancel_reason) <= 1000),
  UNIQUE (id, tenant_id),
  CHECK (status <> 'cancelled' OR (length(trim(cancel_reason)) >= 3 AND cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL)),
  FOREIGN KEY (class_id, academic_year_id, tenant_id) REFERENCES classes(id, academic_year_id, tenant_id),
  FOREIGN KEY (period_id, tenant_id) REFERENCES evaluation_periods(id, tenant_id)
);
CREATE UNIQUE INDEX report_publications_one_active ON report_publications(class_id, period_id) WHERE status = 'published';

-- Un bulletin publié (non annulé) de la classe couvre-t-il cette période ?
CREATE FUNCTION app_period_published(p_class_id uuid, p_period_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM report_publications rp
      JOIN evaluation_periods up ON up.id = rp.period_id
      JOIN evaluation_periods p ON p.id = p_period_id AND p.scheme_id = up.scheme_id
     WHERE rp.class_id = p_class_id AND rp.status = 'published' AND up.sort_order >= p.sort_order)
$$;

CREATE FUNCTION report_publications_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  scheme uuid;
  upto smallint;
  pscheme uuid;
  missing int;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'report publications are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'cancelled' OR NEW.status <> 'cancelled'
       OR (NEW.tenant_id, NEW.academic_year_id, NEW.class_id, NEW.period_id, NEW.data, NEW.published_by, NEW.published_at)
          IS DISTINCT FROM (OLD.tenant_id, OLD.academic_year_id, OLD.class_id, OLD.period_id, OLD.data, OLD.published_by, OLD.published_at) THEN
      RAISE EXCEPTION 'a published report card is frozen; it can only be cancelled once' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status <> 'published' THEN
    RAISE EXCEPTION 'a publication starts as published' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM academic_years WHERE id = NEW.academic_year_id AND status = 'closed') THEN
    RAISE EXCEPTION 'academic year is closed' USING ERRCODE = 'check_violation', HINT = 'YEAR_CLOSED';
  END IF;
  SELECT grading_scheme_id INTO scheme FROM classes WHERE id = NEW.class_id;
  SELECT scheme_id, sort_order INTO pscheme, upto FROM evaluation_periods WHERE id = NEW.period_id;
  IF scheme IS DISTINCT FROM pscheme THEN
    RAISE EXCEPTION 'period does not belong to the class grading scheme' USING ERRCODE = 'check_violation', HINT = 'SCHEME_MISMATCH';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM class_courses WHERE class_id = NEW.class_id) THEN
    RAISE EXCEPTION 'class has no course' USING ERRCODE = 'check_violation', HINT = 'NOT_READY';
  END IF;
  SELECT count(*) INTO missing
    FROM class_courses c
    CROSS JOIN evaluation_periods p
   WHERE c.class_id = NEW.class_id AND p.scheme_id = scheme AND p.sort_order <= upto
     AND NOT EXISTS (SELECT 1 FROM grade_sheets gs WHERE gs.class_course_id = c.id AND gs.period_id = p.id AND gs.status = 'validated');
  IF missing > 0 THEN
    RAISE EXCEPTION '% grade sheet(s) not validated', missing USING ERRCODE = 'check_violation', HINT = 'NOT_READY';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER report_publications_guard BEFORE INSERT OR UPDATE OR DELETE ON report_publications
  FOR EACH ROW EXECUTE FUNCTION report_publications_guard();

-- Déclencheurs différés à la création des fonctions dépendantes
CREATE TRIGGER evaluation_periods_guard BEFORE INSERT OR UPDATE ON evaluation_periods FOR EACH ROW EXECUTE FUNCTION evaluation_periods_guard();
CREATE TRIGGER class_courses_guard BEFORE UPDATE OR DELETE ON class_courses FOR EACH ROW EXECUTE FUNCTION class_courses_guard();

-- ---------------------------------------------------------------------
-- RLS et droits
-- ---------------------------------------------------------------------
ALTER TABLE subjects            ENABLE ROW LEVEL SECURITY;
ALTER TABLE grading_schemes     ENABLE ROW LEVEL SECURITY;
ALTER TABLE evaluation_periods  ENABLE ROW LEVEL SECURITY;
ALTER TABLE class_courses       ENABLE ROW LEVEL SECURITY;
ALTER TABLE grade_sheets        ENABLE ROW LEVEL SECURITY;
ALTER TABLE grades              ENABLE ROW LEVEL SECURITY;
ALTER TABLE grade_history       ENABLE ROW LEVEL SECURITY;
ALTER TABLE conduct_marks       ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_publications ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON subjects            FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON grading_schemes     FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON evaluation_periods  FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON class_courses       FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON grade_sheets        FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON grades              FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON grade_history       FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON conduct_marks       FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON report_publications FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());

GRANT SELECT, INSERT, UPDATE ON subjects, grading_schemes, evaluation_periods, grade_sheets, grades, conduct_marks, report_publications TO erp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON class_courses TO erp_app;
GRANT SELECT, INSERT ON grade_history TO erp_app;
GRANT USAGE ON SEQUENCE grade_history_id_seq TO erp_app;
GRANT EXECUTE ON FUNCTION evaluation_periods_guard(), class_courses_guard(), app_period_published(uuid, uuid), grade_sheets_guard(),
  grades_guard(), grades_log(), conduct_marks_guard(), report_publications_guard() TO erp_app;

-- ---------------------------------------------------------------------
-- Permissions de la Phase 6
-- ---------------------------------------------------------------------
INSERT INTO permissions(code, scope, module, action, description) VALUES
  ('school.pedagogy.read',    'school', 'pedagogie', 'read',     'Consulter cours, barèmes et périodes d''évaluation'),
  ('school.pedagogy.manage',  'school', 'pedagogie', 'update',   'Gérer le catalogue des cours, les cours des classes, les barèmes et les enseignants'),
  ('school.grades.read',      'school', 'notes',     'read',     'Consulter toutes les fiches de cotes et leur historique'),
  ('school.grades.enter',     'school', 'notes',     'create',   'Saisir les cotes de ses cours (ou de sa classe pour la conduite)'),
  ('school.grades.validate',  'school', 'notes',     'validate', 'Valider, renvoyer ou rouvrir une fiche ; ouvrir et clôturer une période'),
  ('school.grades.export',    'school', 'notes',     'export',   'Exporter les résultats d''une classe (CSV)'),
  ('school.reports.read',     'school', 'bulletins', 'read',     'Consulter et imprimer les bulletins'),
  ('school.reports.publish',  'school', 'bulletins', 'create',   'Publier les bulletins d''une classe'),
  ('school.reports.cancel',   'school', 'bulletins', 'cancel',   'Annuler une publication de bulletins (motif obligatoire)');

INSERT INTO role_template_permissions(template_code, permission_code)
SELECT t, p FROM (
  SELECT t, p FROM unnest(ARRAY['owner', 'director']) AS t,
                   unnest(ARRAY['school.pedagogy.read', 'school.pedagogy.manage', 'school.grades.read', 'school.grades.enter',
                                'school.grades.validate', 'school.grades.export', 'school.reports.read', 'school.reports.publish',
                                'school.reports.cancel']) AS p
  UNION ALL
  SELECT t, p FROM unnest(ARRAY['academic_manager', 'prefect']) AS t,
                   unnest(ARRAY['school.pedagogy.read', 'school.pedagogy.manage', 'school.grades.read', 'school.grades.enter',
                                'school.grades.validate', 'school.grades.export', 'school.reports.read', 'school.reports.publish']) AS p
  UNION ALL
  SELECT 'teacher', p FROM unnest(ARRAY['school.pedagogy.read', 'school.grades.enter']) AS p
  UNION ALL
  SELECT 'secretary', p FROM unnest(ARRAY['school.pedagogy.read', 'school.reports.read']) AS p
) AS v(t, p);

INSERT INTO role_permissions(tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, tp.permission_code
FROM roles r
JOIN role_template_permissions tp ON tp.template_code = r.template_code
WHERE r.is_system AND tp.permission_code LIKE ANY (ARRAY['school.pedagogy.%', 'school.grades.%', 'school.reports.%'])
ON CONFLICT DO NOTHING;
