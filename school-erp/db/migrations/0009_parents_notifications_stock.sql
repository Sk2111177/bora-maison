-- =====================================================================
-- Phase 7 : espace parents, notifications, communiqués et stocks.
--
--  * guardians.user_id (Phase 2) relie un responsable à un compte : le
--    parent ne voit QUE les élèves dont il est responsable (fonction
--    app_my_students(), calculée à partir de l'utilisateur de la session).
--  * notifications       : messages internes, chacun destiné à UN
--                          utilisateur ; la RLS ne laisse lire et marquer
--                          comme lus que ses propres messages ;
--  * announcements       : communiqués de l'école (tous, parents,
--                          personnel, parents d'une classe) ; contenu
--                          immuable, retrait motivé seulement ;
--  * stock_items         : articles (fournitures, uniformes, entretien…) ;
--  * stock_movements     : entrées, sorties, ajustements d'inventaire,
--                          annulations ; en ajout seul ; stock jamais
--                          négatif (contrôlé en base, article verrouillé) ;
--  * stock_counts(+lines): inventaires physiques, validés par une autre
--                          personne que celle qui les a saisis.
--
-- Notifications automatiques (déclencheurs, donc quel que soit le chemin) :
--  * paiement enregistré ou annulé  → parents de l'élève ayant un compte ;
--  * bulletins publiés ou annulés   → parents des élèves concernés ;
--  * article passé sous son seuil   → gestionnaires du stock.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Espace parents
-- ---------------------------------------------------------------------
CREATE INDEX guardians_user_idx ON guardians(tenant_id, user_id) WHERE user_id IS NOT NULL;

-- Élèves dont l'utilisateur de la session est responsable, dans l'école courante.
CREATE FUNCTION app_my_students() RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$
  SELECT DISTINCT sg.student_id
    FROM guardians g JOIN student_guardians sg ON sg.guardian_id = g.id
   WHERE g.tenant_id = app_tenant_id() AND g.user_id = app_user_id() AND app_user_id() IS NOT NULL
$$;

-- ---------------------------------------------------------------------
-- Notifications internes
-- ---------------------------------------------------------------------
CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  user_id    uuid NOT NULL REFERENCES users(id),
  kind       text NOT NULL CHECK (kind IN ('payment', 'payment_cancelled', 'report', 'report_cancelled', 'announcement', 'stock_alert')),
  title      text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body       text CHECK (length(body) <= 2000),
  link       text CHECK (length(link) <= 300 AND link !~ '^[a-z]+:'),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz
);
CREATE INDEX notifications_user_idx ON notifications(tenant_id, user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications(tenant_id, user_id) WHERE read_at IS NULL;

-- Utilisateurs actifs de l'école responsables d'un élève.
CREATE FUNCTION app_guardian_users(p_student uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$
  SELECT DISTINCT g.user_id
    FROM student_guardians sg
    JOIN guardians g ON g.id = sg.guardian_id
    JOIN memberships m ON m.tenant_id = g.tenant_id AND m.user_id = g.user_id AND m.status = 'active'
   WHERE sg.student_id = p_student AND g.user_id IS NOT NULL AND g.tenant_id = app_tenant_id()
$$;

-- Utilisateurs actifs de l'école portant une permission donnée.
CREATE FUNCTION app_users_with_permission(p_code text) RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$
  SELECT DISTINCT m.user_id
    FROM memberships m
    JOIN membership_roles mr ON mr.membership_id = m.id
    JOIN role_permissions rp ON rp.role_id = mr.role_id
   WHERE m.tenant_id = app_tenant_id() AND m.status = 'active' AND rp.permission_code = p_code
$$;

CREATE FUNCTION notify_payment() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_name text;
BEGIN
  IF TG_OP = 'UPDATE' AND NOT (OLD.status = 'valid' AND NEW.status = 'cancelled') THEN
    RETURN NULL;
  END IF;
  SELECT first_name || ' ' || last_name INTO v_name FROM students WHERE id = NEW.student_id;
  INSERT INTO notifications(tenant_id, user_id, kind, title, body, link)
  SELECT NEW.tenant_id, u,
         CASE WHEN TG_OP = 'INSERT' THEN 'payment' ELSE 'payment_cancelled' END,
         CASE WHEN TG_OP = 'INSERT'
              THEN 'Paiement reçu pour ' || v_name
              ELSE 'Paiement annulé pour ' || v_name END,
         CASE WHEN TG_OP = 'INSERT'
              THEN to_char(NEW.amount, 'FM999G999G999G990D00') || ' ' || NEW.currency || ' — reçu n° ' || NEW.receipt_no || ' du ' || to_char(NEW.paid_on, 'DD/MM/YYYY') || '.'
              ELSE 'Le reçu n° ' || NEW.receipt_no || ' (' || to_char(NEW.amount, 'FM999G999G999G990D00') || ' ' || NEW.currency || ') a été annulé. Motif : ' || coalesce(NEW.cancel_reason, '—') END,
         'parent/' || NEW.student_id || '?tab=frais'
    FROM app_guardian_users(NEW.student_id) AS u;
  RETURN NULL;
END $$;
CREATE TRIGGER payments_notify AFTER INSERT OR UPDATE OF status ON payments FOR EACH ROW EXECUTE FUNCTION notify_payment();

CREATE FUNCTION notify_report() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_class text;
  v_period text;
BEGIN
  IF TG_OP = 'UPDATE' AND NOT (OLD.status = 'published' AND NEW.status = 'cancelled') THEN
    RETURN NULL;
  END IF;
  SELECT name INTO v_class FROM classes WHERE id = NEW.class_id;
  SELECT name INTO v_period FROM evaluation_periods WHERE id = NEW.period_id;
  INSERT INTO notifications(tenant_id, user_id, kind, title, body, link)
  SELECT DISTINCT NEW.tenant_id, u.u,
         CASE WHEN TG_OP = 'INSERT' THEN 'report' ELSE 'report_cancelled' END,
         CASE WHEN TG_OP = 'INSERT'
              THEN 'Bulletin disponible : ' || (s.value ->> 'name')
              ELSE 'Bulletin retiré : ' || (s.value ->> 'name') END,
         CASE WHEN TG_OP = 'INSERT'
              THEN 'Classe ' || v_class || ', jusqu''à : ' || v_period || '.'
              ELSE 'Le bulletin (' || v_class || ', ' || v_period || ') a été retiré pour correction ; une version corrigée sera publiée.' END,
         'parent/' || (s.value ->> 'studentId') || '?tab=bulletins'
    FROM jsonb_array_elements(NEW.data -> 'report' -> 'students') AS s(value)
    CROSS JOIN LATERAL app_guardian_users((s.value ->> 'studentId')::uuid) AS u(u);
  RETURN NULL;
END $$;
CREATE TRIGGER report_publications_notify AFTER INSERT OR UPDATE OF status ON report_publications
  FOR EACH ROW EXECUTE FUNCTION notify_report();

-- ---------------------------------------------------------------------
-- Communiqués
-- ---------------------------------------------------------------------
CREATE TABLE announcements (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  title          text NOT NULL CHECK (length(title) BETWEEN 3 AND 150),
  body           text NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  audience       text NOT NULL CHECK (audience IN ('all', 'parents', 'staff', 'class')),
  class_id       uuid,
  status         text NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'withdrawn')),
  recipients     int NOT NULL DEFAULT 0 CHECK (recipients >= 0),
  published_by   uuid NOT NULL REFERENCES users(id),
  published_at   timestamptz NOT NULL DEFAULT now(),
  withdrawn_by   uuid REFERENCES users(id),
  withdrawn_at   timestamptz,
  withdraw_reason text,
  UNIQUE (id, tenant_id),
  CHECK ((audience = 'class') = (class_id IS NOT NULL)),
  CHECK ((status = 'withdrawn') = (withdrawn_at IS NOT NULL AND withdrawn_by IS NOT NULL AND coalesce(length(trim(withdraw_reason)), 0) >= 3)),
  FOREIGN KEY (class_id, tenant_id) REFERENCES classes(id, tenant_id)
);
CREATE INDEX announcements_tenant_idx ON announcements(tenant_id, published_at DESC);

CREATE FUNCTION announcements_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'announcements are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'published' THEN
      RAISE EXCEPTION 'announcement must start published' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.title, NEW.body, NEW.audience, NEW.class_id, NEW.published_by, NEW.published_at, NEW.tenant_id)
     IS DISTINCT FROM (OLD.title, OLD.body, OLD.audience, OLD.class_id, OLD.published_by, OLD.published_at, OLD.tenant_id) THEN
    RAISE EXCEPTION 'published announcement is immutable' USING ERRCODE = 'check_violation', HINT = 'ANNOUNCEMENT_IMMUTABLE';
  END IF;
  IF OLD.status = 'withdrawn' AND (NEW.status, NEW.withdrawn_at, NEW.withdraw_reason) IS DISTINCT FROM (OLD.status, OLD.withdrawn_at, OLD.withdraw_reason) THEN
    RAISE EXCEPTION 'announcement already withdrawn' USING ERRCODE = 'check_violation', HINT = 'ALREADY_WITHDRAWN';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER announcements_guard BEFORE INSERT OR UPDATE OR DELETE ON announcements FOR EACH ROW EXECUTE FUNCTION announcements_guard();

-- ---------------------------------------------------------------------
-- Stocks
-- ---------------------------------------------------------------------
CREATE TABLE stock_items (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  code       text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  name       text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  category   text CHECK (length(category) <= 60),
  unit       text NOT NULL CHECK (length(unit) BETWEEN 1 AND 20),
  min_qty    numeric(14,3) NOT NULL DEFAULT 0 CHECK (min_qty >= 0),
  is_active  boolean NOT NULL DEFAULT true,
  notes      text CHECK (length(notes) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  UNIQUE (id, tenant_id)
);
CREATE TRIGGER stock_items_updated_at BEFORE UPDATE ON stock_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE stock_counts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  counted_on    date NOT NULL,
  notes         text CHECK (length(notes) <= 500),
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'validated', 'cancelled')),
  created_by    uuid NOT NULL REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  validated_by  uuid REFERENCES users(id),
  validated_at  timestamptz,
  cancelled_by  uuid REFERENCES users(id),
  cancelled_at  timestamptz,
  cancel_reason text,
  UNIQUE (id, tenant_id),
  CHECK (validated_by IS NULL OR validated_by <> created_by),
  CHECK ((status = 'validated') = (validated_by IS NOT NULL AND validated_at IS NOT NULL)),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL AND coalesce(length(trim(cancel_reason)), 0) >= 3))
);

CREATE TABLE stock_count_lines (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  count_id    uuid NOT NULL,
  item_id     uuid NOT NULL,
  counted_qty numeric(14,3) NOT NULL CHECK (counted_qty >= 0),
  system_qty  numeric(14,3),
  PRIMARY KEY (count_id, item_id),
  FOREIGN KEY (count_id, tenant_id) REFERENCES stock_counts(id, tenant_id),
  FOREIGN KEY (item_id, tenant_id) REFERENCES stock_items(id, tenant_id)
);

CREATE TABLE stock_movements (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  item_id     uuid NOT NULL,
  moved_on    date NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('in', 'out', 'adjust', 'reversal')),
  category    text NOT NULL CHECK (category IN ('purchase', 'donation', 'return', 'issue', 'loss', 'other', 'inventory', 'reversal')),
  qty         numeric(14,3) NOT NULL CHECK (qty <> 0),
  qty_after   numeric(14,3) NOT NULL CHECK (qty_after >= 0),
  unit_cost   numeric(18,2) CHECK (unit_cost >= 0),
  currency    currency_code,
  party       text CHECK (length(party) <= 160),
  reference   text CHECK (length(reference) <= 80),
  notes       text CHECK (length(notes) <= 500),
  expense_id  uuid,
  count_id    uuid,
  reversal_of uuid UNIQUE,
  client_ref  uuid,
  created_by  uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, client_ref),
  CHECK ((unit_cost IS NULL) = (currency IS NULL)),
  CHECK (unit_cost IS NULL OR kind = 'in'),
  CHECK (kind <> 'in'       OR (qty > 0 AND category IN ('purchase', 'donation', 'return', 'other'))),
  CHECK (kind <> 'out'      OR (qty < 0 AND category IN ('issue', 'loss', 'other'))),
  CHECK (kind <> 'adjust'   OR (count_id IS NOT NULL AND category = 'inventory')),
  CHECK (kind <> 'reversal' OR (reversal_of IS NOT NULL AND category = 'reversal' AND coalesce(length(trim(notes)), 0) >= 3)),
  CHECK (kind = 'reversal' OR reversal_of IS NULL),
  CHECK (kind = 'adjust' OR count_id IS NULL),
  CHECK (expense_id IS NULL OR kind = 'in'),
  FOREIGN KEY (item_id, tenant_id) REFERENCES stock_items(id, tenant_id),
  FOREIGN KEY (expense_id, tenant_id) REFERENCES expenses(id, tenant_id),
  FOREIGN KEY (count_id, tenant_id) REFERENCES stock_counts(id, tenant_id),
  FOREIGN KEY (reversal_of, tenant_id) REFERENCES stock_movements(id, tenant_id)
);
CREATE INDEX stock_movements_item_idx ON stock_movements(item_id, created_at);
CREATE INDEX stock_movements_date_idx ON stock_movements(tenant_id, moved_on);
CREATE TRIGGER stock_movements_append_only BEFORE UPDATE OR DELETE ON stock_movements FOR EACH ROW EXECUTE FUNCTION append_only();

-- Applique un mouvement : article verrouillé, solde recalculé, jamais négatif.
CREATE FUNCTION stock_movements_apply() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  it record;
  cur numeric;
  orig record;
BEGIN
  NEW.created_by := coalesce(app_user_id(), NEW.created_by);
  SELECT * INTO it FROM stock_items WHERE id = NEW.item_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NEW; -- la clé étrangère répondra
  END IF;
  IF NOT it.is_active AND NEW.kind IN ('in', 'out') THEN
    RAISE EXCEPTION 'stock item is inactive' USING ERRCODE = 'check_violation', HINT = 'ITEM_INACTIVE';
  END IF;
  IF NEW.kind = 'reversal' THEN
    SELECT * INTO orig FROM stock_movements WHERE id = NEW.reversal_of;
    IF NOT FOUND THEN
      RETURN NEW;
    END IF;
    IF orig.kind NOT IN ('in', 'out') THEN
      RAISE EXCEPTION 'only entries and issues can be reversed' USING ERRCODE = 'check_violation', HINT = 'NOT_REVERSIBLE';
    END IF;
    IF orig.item_id <> NEW.item_id OR orig.qty <> -NEW.qty THEN
      RAISE EXCEPTION 'reversal must mirror the original movement' USING ERRCODE = 'check_violation';
    END IF;
    IF orig.created_by = NEW.created_by THEN
      RAISE EXCEPTION 'a movement is reversed by someone else' USING ERRCODE = 'check_violation', HINT = 'SELF_REVERSAL_FORBIDDEN';
    END IF;
  END IF;
  IF NEW.kind = 'adjust' AND NOT EXISTS (SELECT 1 FROM stock_counts WHERE id = NEW.count_id AND status = 'draft') THEN
    RAISE EXCEPTION 'adjustments come from a count being validated' USING ERRCODE = 'check_violation', HINT = 'COUNT_STATE';
  END IF;
  SELECT coalesce(sum(qty), 0) INTO cur FROM stock_movements WHERE item_id = NEW.item_id;
  IF cur + NEW.qty < 0 THEN
    RAISE EXCEPTION 'insufficient stock: % available', cur USING ERRCODE = 'check_violation', HINT = 'STOCK_INSUFFICIENT';
  END IF;
  NEW.qty_after := cur + NEW.qty;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_movements_apply BEFORE INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION stock_movements_apply();

-- Alerte : l'article vient de passer sous son seuil.
CREATE FUNCTION stock_movements_alert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  it record;
BEGIN
  SELECT * INTO it FROM stock_items WHERE id = NEW.item_id;
  IF it.min_qty > 0 AND NEW.qty_after < it.min_qty AND NEW.qty_after - NEW.qty >= it.min_qty THEN
    INSERT INTO notifications(tenant_id, user_id, kind, title, body, link)
    SELECT NEW.tenant_id, u, 'stock_alert', 'Stock bas : ' || it.name,
           'Reste ' || rtrim(rtrim(NEW.qty_after::text, '0'), '.') || ' ' || it.unit || ' (seuil : ' || rtrim(rtrim(it.min_qty::text, '0'), '.') || ').',
           'stocks/' || it.id
      FROM app_users_with_permission('school.stock.manage') AS u;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER stock_movements_alert AFTER INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION stock_movements_alert();

CREATE FUNCTION stock_counts_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'stock counts are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'count must start as draft' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'count is closed' USING ERRCODE = 'check_violation', HINT = 'COUNT_STATE';
  END IF;
  IF (NEW.created_by, NEW.created_at, NEW.tenant_id) IS DISTINCT FROM (OLD.created_by, OLD.created_at, OLD.tenant_id) THEN
    RAISE EXCEPTION 'count author is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.validated_by IS NOT NULL AND NEW.validated_by = NEW.created_by THEN
    RAISE EXCEPTION 'a count is validated by someone else' USING ERRCODE = 'check_violation', HINT = 'SELF_VALIDATE_FORBIDDEN';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_counts_guard BEFORE INSERT OR UPDATE OR DELETE ON stock_counts FOR EACH ROW EXECUTE FUNCTION stock_counts_guard();

CREATE FUNCTION stock_count_lines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_status text;
BEGIN
  SELECT status INTO v_status FROM stock_counts WHERE id = coalesce(NEW.count_id, OLD.count_id) FOR UPDATE;
  IF NOT FOUND THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  IF v_status <> 'draft' THEN
    RAISE EXCEPTION 'count is closed' USING ERRCODE = 'check_violation', HINT = 'COUNT_STATE';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER stock_count_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON stock_count_lines FOR EACH ROW EXECUTE FUNCTION stock_count_lines_guard();

-- ---------------------------------------------------------------------
-- RLS et droits
-- ---------------------------------------------------------------------
ALTER TABLE notifications     ENABLE ROW LEVEL SECURITY;
ALTER TABLE announcements     ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_items       ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_counts      ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_count_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements   ENABLE ROW LEVEL SECURITY;

-- Chacun ne lit et ne marque que SES notifications ; l'école peut en créer pour ses membres.
CREATE POLICY notifications_own_select ON notifications FOR SELECT
  USING (tenant_id = app_tenant_id() AND user_id = app_user_id());
CREATE POLICY notifications_own_update ON notifications FOR UPDATE
  USING (tenant_id = app_tenant_id() AND user_id = app_user_id())
  WITH CHECK (tenant_id = app_tenant_id() AND user_id = app_user_id());
CREATE POLICY notifications_insert ON notifications FOR INSERT
  WITH CHECK (tenant_id = app_tenant_id());

CREATE POLICY tenant_isolation ON announcements     FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON stock_items       FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON stock_counts      FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON stock_count_lines FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON stock_movements   FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());

GRANT SELECT, INSERT ON notifications TO erp_app;
GRANT UPDATE (read_at) ON notifications TO erp_app;
GRANT SELECT, INSERT, UPDATE ON announcements, stock_items, stock_counts TO erp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON stock_count_lines TO erp_app;
GRANT SELECT, INSERT ON stock_movements TO erp_app;
GRANT EXECUTE ON FUNCTION app_my_students(), app_guardian_users(uuid), app_users_with_permission(text), notify_payment(), notify_report(),
  announcements_guard(), stock_movements_apply(), stock_movements_alert(), stock_counts_guard(), stock_count_lines_guard() TO erp_app;

-- ---------------------------------------------------------------------
-- Rôle « Économe » et permissions de la Phase 7
-- ---------------------------------------------------------------------
INSERT INTO role_templates(code, scope, name, description, sort_order) VALUES
  ('storekeeper', 'school', 'Économe', 'Stocks : articles, entrées, sorties, inventaires', 11);

INSERT INTO permissions(code, scope, module, action, description) VALUES
  ('school.portal.access',          'school', 'portail',     'read',     'Espace parent : suivre ses propres enfants (frais, reçus, bulletins publiés, communiqués)'),
  ('school.parents.manage',         'school', 'portail',     'update',   'Ouvrir ou retirer l''accès à l''espace parent d''un responsable'),
  ('school.announcements.read',     'school', 'communiques', 'read',     'Consulter les communiqués de l''école'),
  ('school.announcements.publish',  'school', 'communiques', 'create',   'Publier ou retirer un communiqué'),
  ('school.stock.read',             'school', 'stocks',      'read',     'Consulter les articles, les niveaux de stock et les mouvements'),
  ('school.stock.manage',           'school', 'stocks',      'update',   'Créer et modifier les articles ; recevoir les alertes de stock bas'),
  ('school.stock.move',             'school', 'stocks',      'create',   'Enregistrer des entrées et des sorties de stock'),
  ('school.stock.count',            'school', 'stocks',      'create',   'Préparer un inventaire physique'),
  ('school.stock.validate',         'school', 'stocks',      'validate', 'Valider un inventaire, annuler un mouvement (jamais le sien)'),
  ('school.stock.export',           'school', 'stocks',      'export',   'Exporter l''état des stocks et les mouvements');

INSERT INTO role_template_permissions(template_code, permission_code)
SELECT t, p FROM (
  SELECT 'parent' AS t, 'school.portal.access' AS p
  UNION ALL
  SELECT t, 'school.parents.manage' FROM unnest(ARRAY['owner', 'director', 'secretary']) AS t
  UNION ALL
  SELECT t, 'school.announcements.read'
    FROM unnest(ARRAY['owner', 'director', 'accountant', 'cashier', 'secretary', 'academic_manager', 'prefect', 'teacher', 'hr_manager', 'storekeeper']) AS t
  UNION ALL
  SELECT t, 'school.announcements.publish' FROM unnest(ARRAY['owner', 'director', 'secretary', 'academic_manager', 'prefect']) AS t
  UNION ALL
  SELECT t, p FROM unnest(ARRAY['owner', 'director']) AS t,
                   unnest(ARRAY['school.stock.read', 'school.stock.manage', 'school.stock.move', 'school.stock.count',
                                'school.stock.validate', 'school.stock.export']) AS p
  UNION ALL
  SELECT 'storekeeper', p FROM unnest(ARRAY['school.profile.read', 'school.stock.read', 'school.stock.manage', 'school.stock.move',
                                             'school.stock.count', 'school.stock.export']) AS p
  UNION ALL
  SELECT 'accountant', p FROM unnest(ARRAY['school.stock.read', 'school.stock.validate', 'school.stock.export']) AS p
) AS v(t, p);

-- Rôle Économe pour les écoles existantes, puis propagation des nouvelles permissions.
INSERT INTO roles(tenant_id, code, name, description, template_code, is_system)
SELECT t.id, rt.code, rt.name, rt.description, rt.code, true
  FROM tenants t CROSS JOIN role_templates rt
 WHERE rt.code = 'storekeeper'
ON CONFLICT (tenant_id, code) DO NOTHING;

INSERT INTO role_permissions(tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, tp.permission_code
FROM roles r
JOIN role_template_permissions tp ON tp.template_code = r.template_code
WHERE r.is_system AND (r.template_code = 'storekeeper'
   OR tp.permission_code LIKE ANY (ARRAY['school.portal.%', 'school.parents.%', 'school.announcements.%', 'school.stock.%']))
ON CONFLICT DO NOTHING;
