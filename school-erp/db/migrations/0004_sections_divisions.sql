-- =====================================================================
-- Phase 2 (complément) : sections et classes parallèles.
--
--  * sections : filières propres à chaque école (ex. Scientifique,
--    Pédagogique, Commerciale…), ajoutées librement, désactivables, jamais
--    supprimées (des classes passées peuvent y faire référence) ;
--  * classes.section_id : section facultative d'une classe ;
--  * classes.division  : lettre de la classe parallèle (A, B, C… AA) ; un
--    même niveau + section ne peut pas avoir deux fois la même lettre dans
--    une année.
-- =====================================================================

CREATE TABLE sections (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  code       text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  name       text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  sort_order int NOT NULL DEFAULT 0,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  UNIQUE (id, tenant_id)
);
CREATE TRIGGER sections_updated_at BEFORE UPDATE ON sections FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE classes
  ADD COLUMN section_id uuid,
  ADD COLUMN division   text CHECK (division ~ '^[A-Z]{1,2}$'),
  ADD FOREIGN KEY (section_id, tenant_id) REFERENCES sections(id, tenant_id);

CREATE UNIQUE INDEX classes_division_unique ON classes (
  tenant_id, academic_year_id, level_id,
  coalesce(section_id, '00000000-0000-0000-0000-000000000000'::uuid), division
) WHERE division IS NOT NULL;

-- Classes existantes nommées « … A » : on renseigne la lettre quand il n'y a
-- pas d'ambiguïté (aide à créer ensuite la classe parallèle suivante).
-- Reprise de données uniquement : le verrou des années clôturées est
-- suspendu le temps de cette instruction, dans la transaction de migration.
ALTER TABLE classes DISABLE TRIGGER classes_closed_year;
UPDATE classes c SET division = substring(c.name from ' ([A-Z])$')
 WHERE c.division IS NULL AND c.name ~ ' [A-Z]$'
   AND NOT EXISTS (
     SELECT 1 FROM classes o
      WHERE o.id <> c.id AND o.tenant_id = c.tenant_id AND o.academic_year_id = c.academic_year_id
        AND o.level_id = c.level_id AND o.section_id IS NULL
        AND substring(o.name from ' ([A-Z])$') = substring(c.name from ' ([A-Z])$'));
ALTER TABLE classes ENABLE TRIGGER classes_closed_year;

ALTER TABLE sections ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sections FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
GRANT SELECT, INSERT, UPDATE ON sections TO erp_app;
