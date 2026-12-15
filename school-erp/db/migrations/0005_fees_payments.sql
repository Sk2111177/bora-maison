-- =====================================================================
-- Phase 3 : frais scolaires, taux de change, paiements, reçus.
--
-- Règles monétaires (garanties par la base) :
--  * montants en numeric(18,2), jamais de flottant ;
--  * chaque paiement fige : montant et devise d'origine, devise de
--    référence de l'école, montant converti, taux USD/CDF appliqué, date,
--    source et identifiant du taux. Un nouveau taux ne modifie jamais un
--    paiement passé ;
--  * les taux sont historisés en ajout seul (une correction = un nouveau
--    taux, l'ancien reste visible) ;
--  * aucun paiement, frais dû ou réduction n'est supprimé : annulation
--    motivée et datée, l'original reste ;
--  * clé d'idempotence (client_ref) unique par école pour les paiements ;
--  * numéro de reçu unique par école, sans trou (compteur transactionnel).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Taux de change : « 1 USD = rate CDF », historisés par école.
-- ---------------------------------------------------------------------
CREATE TABLE exchange_rates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  rate_date  date NOT NULL,
  base_ccy   currency_code NOT NULL DEFAULT 'USD',
  quote_ccy  currency_code NOT NULL DEFAULT 'CDF',
  rate       numeric(18,6) NOT NULL CHECK (rate > 0 AND rate < 1000000),
  source     text NOT NULL CHECK (length(source) BETWEEN 2 AND 80),
  note       text CHECK (length(note) <= 500),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (base_ccy = 'USD' AND quote_ccy = 'CDF'),
  UNIQUE (id, tenant_id)
);
CREATE INDEX exchange_rates_lookup ON exchange_rates(tenant_id, base_ccy, quote_ccy, rate_date DESC, created_at DESC);
CREATE TRIGGER exchange_rates_append_only BEFORE UPDATE OR DELETE ON exchange_rates
  FOR EACH ROW EXECUTE FUNCTION append_only();

-- ---------------------------------------------------------------------
-- Types de frais (minerval, inscription, bulletin, uniforme…) et tarifs.
-- ---------------------------------------------------------------------
CREATE TABLE fee_types (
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
CREATE TRIGGER fee_types_updated_at BEFORE UPDATE ON fee_types FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Tarif d'une année : un type de frais, éventuellement limité à un niveau
-- et/ou une section, montant dans UNE devise, échéance facultative.
-- Une tranche = un tarif (ex. « Minerval – 1re tranche »).
CREATE TABLE fee_schedules (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  academic_year_id uuid NOT NULL,
  fee_type_id      uuid NOT NULL,
  level_id         uuid,
  section_id       uuid,
  label            text NOT NULL CHECK (length(label) BETWEEN 2 AND 120),
  amount           numeric(18,2) NOT NULL CHECK (amount > 0),
  currency         currency_code NOT NULL,
  due_date         date,
  is_active        boolean NOT NULL DEFAULT true,
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (academic_year_id, tenant_id) REFERENCES academic_years(id, tenant_id),
  FOREIGN KEY (fee_type_id, tenant_id) REFERENCES fee_types(id, tenant_id),
  FOREIGN KEY (level_id, tenant_id) REFERENCES levels(id, tenant_id),
  FOREIGN KEY (section_id, tenant_id) REFERENCES sections(id, tenant_id)
);
CREATE INDEX fee_schedules_year_idx ON fee_schedules(tenant_id, academic_year_id);
CREATE TRIGGER fee_schedules_updated_at BEFORE UPDATE ON fee_schedules FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER fee_schedules_closed_year BEFORE INSERT OR UPDATE ON fee_schedules FOR EACH ROW EXECUTE FUNCTION guard_closed_year();

-- Montant dû par un élève. Copié du tarif au moment de la génération : une
-- modification ultérieure du tarif ne change pas les montants déjà dus.
CREATE TABLE student_charges (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  student_id       uuid NOT NULL,
  enrollment_id    uuid,
  academic_year_id uuid,
  fee_schedule_id  uuid,
  fee_type_id      uuid,
  label            text NOT NULL CHECK (length(label) BETWEEN 2 AND 120),
  amount           numeric(18,2) NOT NULL CHECK (amount > 0),
  currency         currency_code NOT NULL,
  due_date         date,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cancelled')),
  cancel_reason    text,
  cancelled_by     uuid REFERENCES users(id),
  cancelled_at     timestamptz,
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, enrollment_id, fee_schedule_id),
  CHECK (status <> 'cancelled' OR (length(cancel_reason) >= 3 AND cancelled_at IS NOT NULL)),
  FOREIGN KEY (student_id, tenant_id) REFERENCES students(id, tenant_id),
  FOREIGN KEY (enrollment_id, tenant_id) REFERENCES enrollments(id, tenant_id),
  FOREIGN KEY (academic_year_id, tenant_id) REFERENCES academic_years(id, tenant_id),
  FOREIGN KEY (fee_schedule_id, tenant_id) REFERENCES fee_schedules(id, tenant_id),
  FOREIGN KEY (fee_type_id, tenant_id) REFERENCES fee_types(id, tenant_id)
);
CREATE INDEX student_charges_student_idx ON student_charges(tenant_id, student_id);
CREATE TRIGGER student_charges_updated_at BEFORE UPDATE ON student_charges FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Réduction / exonération accordée sur un frais dû (dans la devise du frais).
CREATE TABLE charge_reductions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  charge_id     uuid NOT NULL,
  amount        numeric(18,2) NOT NULL CHECK (amount > 0),
  reason        text NOT NULL CHECK (length(reason) BETWEEN 3 AND 1000),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  cancel_reason text,
  cancelled_by  uuid REFERENCES users(id),
  cancelled_at  timestamptz,
  created_by    uuid NOT NULL REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  CHECK (status <> 'cancelled' OR (length(cancel_reason) >= 3 AND cancelled_at IS NOT NULL)),
  FOREIGN KEY (charge_id, tenant_id) REFERENCES student_charges(id, tenant_id)
);
CREATE INDEX charge_reductions_charge_idx ON charge_reductions(tenant_id, charge_id);

-- ---------------------------------------------------------------------
-- Paiements
-- ---------------------------------------------------------------------
CREATE TABLE payments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  receipt_no         text NOT NULL CHECK (receipt_no ~ '^[0-9]{4}-[0-9]{6}$'),
  student_id         uuid NOT NULL,
  paid_on            date NOT NULL,
  amount             numeric(18,2) NOT NULL CHECK (amount > 0),
  currency           currency_code NOT NULL,
  method             text NOT NULL CHECK (method IN ('cash', 'mobile_money', 'bank_transfer', 'cheque', 'other')),
  reference          text CHECK (length(reference) <= 120),
  payer_name         text CHECK (length(payer_name) <= 200),
  notes              text CHECK (length(notes) <= 1000),
  -- Conversion figée au moment du paiement
  reference_currency currency_code NOT NULL,
  amount_reference   numeric(18,2) NOT NULL CHECK (amount_reference > 0),
  fx_usd_cdf         numeric(18,6) CHECK (fx_usd_cdf > 0),
  fx_rate_id         uuid,
  fx_rate_date       date,
  fx_rate_source     text,
  -- Cycle de vie
  status             text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'cancelled')),
  cancel_reason      text,
  cancelled_by       uuid REFERENCES users(id),
  cancelled_at       timestamptz,
  client_ref         uuid,
  verify_token       text NOT NULL CHECK (length(verify_token) >= 20),
  print_count        int NOT NULL DEFAULT 0 CHECK (print_count >= 0),
  created_by         uuid NOT NULL REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, receipt_no),
  UNIQUE (tenant_id, client_ref),
  UNIQUE (verify_token),
  -- Sans taux, pas de conversion : le paiement doit être dans la devise de référence.
  CHECK (fx_usd_cdf IS NOT NULL OR (currency = reference_currency AND amount_reference = amount)),
  CHECK (fx_usd_cdf IS NULL OR (fx_rate_date IS NOT NULL AND fx_rate_source IS NOT NULL)),
  CHECK (status <> 'cancelled' OR (length(cancel_reason) >= 3 AND cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL)),
  FOREIGN KEY (student_id, tenant_id) REFERENCES students(id, tenant_id),
  FOREIGN KEY (fx_rate_id, tenant_id) REFERENCES exchange_rates(id, tenant_id)
);
CREATE INDEX payments_student_idx ON payments(tenant_id, student_id);
CREATE INDEX payments_day_idx ON payments(tenant_id, paid_on);

-- Répartition d'un paiement sur les frais dus.
--   amount         : part du paiement, dans la devise du paiement ;
--   applied_amount : montant imputé sur le frais, dans la devise du frais
--                    (converti avec le taux figé du paiement si besoin).
CREATE TABLE payment_allocations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  payment_id     uuid NOT NULL,
  charge_id      uuid NOT NULL,
  amount         numeric(18,2) NOT NULL CHECK (amount > 0),
  applied_amount numeric(18,2) NOT NULL CHECK (applied_amount > 0),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payment_id, charge_id),
  FOREIGN KEY (payment_id, tenant_id) REFERENCES payments(id, tenant_id),
  FOREIGN KEY (charge_id, tenant_id) REFERENCES student_charges(id, tenant_id)
);
CREATE INDEX payment_allocations_charge_idx ON payment_allocations(tenant_id, charge_id);
CREATE TRIGGER payment_allocations_append_only BEFORE UPDATE OR DELETE ON payment_allocations
  FOR EACH ROW EXECUTE FUNCTION append_only();

-- ---------------------------------------------------------------------
-- Immuabilité : seuls les champs d'annulation (et le compteur
-- d'impressions) peuvent changer, et l'annulation est définitive.
-- ---------------------------------------------------------------------
CREATE FUNCTION payments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.receipt_no, NEW.student_id, NEW.paid_on, NEW.amount, NEW.currency, NEW.method,
      NEW.reference, NEW.payer_name, NEW.reference_currency, NEW.amount_reference, NEW.fx_usd_cdf,
      NEW.fx_rate_id, NEW.fx_rate_date, NEW.fx_rate_source, NEW.client_ref, NEW.verify_token,
      NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.receipt_no, OLD.student_id, OLD.paid_on, OLD.amount, OLD.currency, OLD.method,
      OLD.reference, OLD.payer_name, OLD.reference_currency, OLD.amount_reference, OLD.fx_usd_cdf,
      OLD.fx_rate_id, OLD.fx_rate_date, OLD.fx_rate_source, OLD.client_ref, OLD.verify_token,
      OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'a recorded payment cannot be modified; cancel it with a reason' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'cancelled' AND (NEW.status <> 'cancelled' OR NEW.cancel_reason IS DISTINCT FROM OLD.cancel_reason
     OR NEW.cancelled_by IS DISTINCT FROM OLD.cancelled_by OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at) THEN
    RAISE EXCEPTION 'a cancelled payment stays cancelled' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.print_count < OLD.print_count THEN
    RAISE EXCEPTION 'print counter cannot decrease' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payments_guard BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION payments_guard();

CREATE FUNCTION charges_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.student_id, NEW.enrollment_id, NEW.fee_schedule_id, NEW.amount, NEW.currency, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.student_id, OLD.enrollment_id, OLD.fee_schedule_id, OLD.amount, OLD.currency, OLD.created_at) THEN
    RAISE EXCEPTION 'amount, currency and student of a charge cannot be modified' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'cancelled' AND NEW.status <> 'cancelled' THEN
    RAISE EXCEPTION 'a cancelled charge stays cancelled' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER student_charges_guard BEFORE UPDATE ON student_charges FOR EACH ROW EXECUTE FUNCTION charges_guard();

CREATE FUNCTION reductions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.charge_id, NEW.amount, NEW.reason, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.charge_id, OLD.amount, OLD.reason, OLD.created_by, OLD.created_at)
     OR (OLD.status = 'cancelled' AND NEW.status <> 'cancelled') THEN
    RAISE EXCEPTION 'a reduction can only be cancelled' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER charge_reductions_guard BEFORE UPDATE ON charge_reductions FOR EACH ROW EXECUTE FUNCTION reductions_guard();

-- ---------------------------------------------------------------------
-- Solde de chaque frais dû, dans SA devise (jamais d'addition USD + CDF).
-- security_invoker : la vue applique la RLS de l'utilisateur appelant.
-- ---------------------------------------------------------------------
CREATE VIEW charge_balances WITH (security_invoker = true) AS
SELECT ch.id AS charge_id, ch.tenant_id, ch.student_id, ch.currency, ch.amount, ch.status,
       coalesce(r.total, 0)::numeric(18,2) AS reduced,
       coalesce(a.total, 0)::numeric(18,2) AS paid,
       CASE WHEN ch.status = 'cancelled' THEN 0
            ELSE ch.amount - coalesce(r.total, 0) - coalesce(a.total, 0) END::numeric(18,2) AS balance
  FROM student_charges ch
  LEFT JOIN LATERAL (SELECT sum(amount) AS total FROM charge_reductions
                      WHERE charge_id = ch.id AND status = 'active') r ON true
  LEFT JOIN LATERAL (SELECT sum(pa.applied_amount) AS total FROM payment_allocations pa
                       JOIN payments p ON p.id = pa.payment_id
                      WHERE pa.charge_id = ch.id AND p.status = 'valid') a ON true;

-- ---------------------------------------------------------------------
-- Vérification publique d'un reçu (QR code imprimé sur le reçu).
-- Jeton aléatoire non devinable ; ne renvoie que le strict nécessaire
-- (nom de l'élève abrégé, aucun autre paiement ni donnée de l'école).
-- ---------------------------------------------------------------------
CREATE FUNCTION public_verify_receipt(p_token text)
RETURNS TABLE (school_name text, receipt_no text, paid_on date, amount numeric, currency currency_code,
               student text, status text, cancelled_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.name, p.receipt_no, p.paid_on, p.amount, p.currency,
         left(s.last_name, 1) || '. ' || coalesce(s.first_name, s.post_name, ''),
         p.status, p.cancelled_at
    FROM payments p
    JOIN tenants t ON t.id = p.tenant_id
    JOIN students s ON s.id = p.student_id
   WHERE length(p_token) BETWEEN 20 AND 64 AND p.verify_token = p_token
$$;

-- ---------------------------------------------------------------------
-- RLS et droits
-- ---------------------------------------------------------------------
ALTER TABLE exchange_rates      ENABLE ROW LEVEL SECURITY;
ALTER TABLE fee_types           ENABLE ROW LEVEL SECURITY;
ALTER TABLE fee_schedules       ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_charges     ENABLE ROW LEVEL SECURITY;
ALTER TABLE charge_reductions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments            ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_allocations ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON exchange_rates      FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON fee_types           FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON fee_schedules       FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON student_charges     FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON charge_reductions   FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON payments            FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON payment_allocations FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());

-- Aucun DELETE : annulations motivées uniquement.
GRANT SELECT, INSERT ON exchange_rates, payment_allocations TO erp_app;
GRANT SELECT, INSERT, UPDATE ON fee_types, fee_schedules, student_charges, charge_reductions, payments TO erp_app;
GRANT SELECT ON charge_balances TO erp_app;
GRANT EXECUTE ON FUNCTION public_verify_receipt(text), payments_guard(), charges_guard(), reductions_guard() TO erp_app;

-- ---------------------------------------------------------------------
-- Permissions de la Phase 3
-- ---------------------------------------------------------------------
INSERT INTO permissions(code, scope, module, action, description) VALUES
  ('school.fees.read',        'school', 'frais',     'read',     'Consulter les frais, tarifs et comptes des élèves'),
  ('school.fees.create',      'school', 'frais',     'create',   'Créer types de frais, tarifs et frais dus'),
  ('school.fees.update',      'school', 'frais',     'update',   'Modifier les tarifs, appliquer les frais aux élèves'),
  ('school.fees.validate',    'school', 'frais',     'validate', 'Accorder ou retirer une réduction / exonération'),
  ('school.fees.cancel',      'school', 'frais',     'cancel',   'Annuler un frais dû (motif obligatoire)'),
  ('school.rates.read',       'school', 'taux',      'read',     'Consulter les taux de change'),
  ('school.rates.create',     'school', 'taux',      'create',   'Saisir un taux de change'),
  ('school.payments.read',    'school', 'paiements', 'read',     'Consulter paiements, reçus, impayés et journal de caisse'),
  ('school.payments.create',  'school', 'paiements', 'create',   'Encaisser un paiement et imprimer le reçu'),
  ('school.payments.cancel',  'school', 'paiements', 'cancel',   'Annuler un paiement (motif obligatoire, jamais le sien)'),
  ('school.payments.export',  'school', 'paiements', 'export',   'Exporter le journal de caisse et les impayés');

INSERT INTO role_template_permissions(template_code, permission_code)
SELECT t, p FROM (
  SELECT t, p FROM unnest(ARRAY['owner', 'director', 'accountant']) AS t,
                   unnest(ARRAY['school.fees.read', 'school.fees.create', 'school.fees.update', 'school.fees.validate',
                                'school.fees.cancel', 'school.rates.read', 'school.rates.create', 'school.payments.read',
                                'school.payments.create', 'school.payments.cancel', 'school.payments.export']) AS p
  UNION ALL
  SELECT 'cashier', p FROM unnest(ARRAY['school.fees.read', 'school.rates.read', 'school.payments.read', 'school.payments.create']) AS p
  UNION ALL
  SELECT 'secretary', p FROM unnest(ARRAY['school.fees.read', 'school.payments.read']) AS p
) AS v(t, p);

INSERT INTO role_permissions(tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, tp.permission_code
FROM roles r
JOIN role_template_permissions tp ON tp.template_code = r.template_code
WHERE r.is_system AND tp.permission_code LIKE ANY (ARRAY['school.fees.%', 'school.rates.%', 'school.payments.%'])
ON CONFLICT DO NOTHING;
