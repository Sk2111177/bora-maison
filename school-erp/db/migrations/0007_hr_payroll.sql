-- =====================================================================
-- Phase 5 : ressources humaines et paie.
--
-- Règles garanties par la base :
--  * personnel jamais supprimé (départ motivé, historique conservé) ;
--  * éléments de rémunération datés, jamais modifiés : un changement de
--    salaire clôt l'ancien élément et en crée un nouveau (pas de
--    chevauchement pour un même code) ;
--  * une paie validée est figée (bulletins, lignes) ; elle n'est validée que
--    par une autre personne que celle qui l'a préparée, et seulement avec
--    son écriture comptable ; elle s'annule par contre-passation motivée ;
--  * une seule paie active par mois et par école ;
--  * chaque versement de salaire et chaque avance a son écriture.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Comptes de paie (ajoutés au plan comptable de chaque école)
-- ---------------------------------------------------------------------
ALTER TABLE ledger_accounts DROP CONSTRAINT ledger_accounts_system_role_check;
ALTER TABLE ledger_accounts ADD CONSTRAINT ledger_accounts_system_role_check CHECK (system_role IN (
  'fees_income', 'fx_gain', 'fx_loss', 'cash_over', 'cash_short',
  'salaries', 'social_charges', 'payroll_payable', 'staff_advances', 'payroll_deductions', 'payroll_tax'));

-- Le rôle système d'un compte existant peut être attribué une fois (reprise).
CREATE OR REPLACE FUNCTION ledger_accounts_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.code, NEW.kind, NEW.treasury_kind, NEW.currency, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.code, OLD.kind, OLD.treasury_kind, OLD.currency, OLD.created_at)
     OR (OLD.system_role IS NOT NULL AND NEW.system_role IS DISTINCT FROM OLD.system_role) THEN
    RAISE EXCEPTION 'code, nature and currency of an account cannot be modified' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION app_seed_payroll_accounts(p_tenant_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO ledger_accounts(tenant_id, code, name, kind)
  SELECT p_tenant_id, v.code, v.name, v.kind
    FROM (VALUES
      ('4211', 'Personnel, avances et acomptes', 'asset'),
      ('4231', 'Personnel, retenues diverses sur salaires', 'liability'),
      ('431',  'Sécurité sociale (CNSS)', 'liability'),
      ('433',  'Autres organismes sociaux (INPP, ONEM…)', 'liability'),
      ('6641', 'Charges sociales patronales', 'expense')
    ) AS v(code, name, kind)
  ON CONFLICT (tenant_id, code) DO NOTHING;
  UPDATE ledger_accounts a SET system_role = v.role
    FROM (VALUES ('6611', 'salaries'), ('6641', 'social_charges'), ('421', 'payroll_payable'),
                 ('4211', 'staff_advances'), ('4231', 'payroll_deductions'), ('447', 'payroll_tax')) AS v(code, role)
   WHERE a.tenant_id = p_tenant_id AND a.code = v.code AND a.system_role IS NULL
     AND NOT EXISTS (SELECT 1 FROM ledger_accounts x WHERE x.tenant_id = p_tenant_id AND x.system_role = v.role);
END $$;

CREATE OR REPLACE FUNCTION app_seed_tenant_accounts(p_tenant_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO ledger_accounts(tenant_id, code, name, kind, treasury_kind, currency, system_role, is_default_treasury)
  SELECT p_tenant_id, v.code, v.name, v.kind, v.tk, v.ccy::currency_code, v.role, v.tk IS NOT NULL
    FROM (VALUES
      ('101',  'Capital et apports',                           'equity',    NULL, NULL, NULL),
      ('121',  'Report à nouveau',                             'equity',    NULL, NULL, NULL),
      ('401',  'Fournisseurs',                                 'liability', NULL, NULL, NULL),
      ('421',  'Personnel, rémunérations dues',                'liability', NULL, NULL, NULL),
      ('447',  'État, impôts retenus à la source',             'liability', NULL, NULL, NULL),
      ('471',  'Compte d''attente',                            'asset',     NULL, NULL, NULL),
      ('5211', 'Banque — USD',                                 'asset',     'bank', 'USD', NULL),
      ('5212', 'Banque — CDF',                                 'asset',     'bank', 'CDF', NULL),
      ('5551', 'Mobile money — USD',                           'asset',     'mobile_money', 'USD', NULL),
      ('5552', 'Mobile money — CDF',                           'asset',     'mobile_money', 'CDF', NULL),
      ('5711', 'Caisse principale — USD',                      'asset',     'cash', 'USD', NULL),
      ('5712', 'Caisse principale — CDF',                      'asset',     'cash', 'CDF', NULL),
      ('6041', 'Fournitures scolaires et pédagogiques',        'expense',   NULL, NULL, NULL),
      ('6047', 'Fournitures de bureau',                        'expense',   NULL, NULL, NULL),
      ('6051', 'Eau',                                          'expense',   NULL, NULL, NULL),
      ('6052', 'Électricité',                                  'expense',   NULL, NULL, NULL),
      ('6053', 'Carburant et lubrifiants',                     'expense',   NULL, NULL, NULL),
      ('6181', 'Transports et déplacements',                   'expense',   NULL, NULL, NULL),
      ('6221', 'Loyers',                                       'expense',   NULL, NULL, NULL),
      ('6241', 'Entretien et réparations',                     'expense',   NULL, NULL, NULL),
      ('6251', 'Assurances',                                   'expense',   NULL, NULL, NULL),
      ('6281', 'Téléphone et internet',                        'expense',   NULL, NULL, NULL),
      ('6311', 'Frais bancaires et de mobile money',           'expense',   NULL, NULL, NULL),
      ('6324', 'Honoraires',                                   'expense',   NULL, NULL, NULL),
      ('6381', 'Réceptions, cérémonies, activités',            'expense',   NULL, NULL, NULL),
      ('6411', 'Impôts et taxes',                              'expense',   NULL, NULL, NULL),
      ('6611', 'Salaires et appointements',                    'expense',   NULL, NULL, NULL),
      ('6581', 'Manquants de caisse et charges diverses',      'expense',   NULL, NULL, 'cash_short'),
      ('676',  'Pertes de change',                             'expense',   NULL, NULL, 'fx_loss'),
      ('7061', 'Frais d''inscription',                         'income',    NULL, NULL, NULL),
      ('7062', 'Minerval',                                     'income',    NULL, NULL, NULL),
      ('7068', 'Autres frais scolaires',                       'income',    NULL, NULL, 'fees_income'),
      ('7581', 'Excédents de caisse et produits divers',       'income',    NULL, NULL, 'cash_over'),
      ('776',  'Gains de change',                              'income',    NULL, NULL, 'fx_gain')
    ) AS v(code, name, kind, tk, ccy, role)
  ON CONFLICT (tenant_id, code) DO NOTHING;
  UPDATE fee_types ft SET revenue_account_id = a.id
    FROM ledger_accounts a
   WHERE ft.tenant_id = p_tenant_id AND a.tenant_id = p_tenant_id AND ft.revenue_account_id IS NULL
     AND a.code = CASE ft.code WHEN 'INSCR' THEN '7061' WHEN 'MINERVAL' THEN '7062' END;
  INSERT INTO accounting_settings(tenant_id) VALUES (p_tenant_id) ON CONFLICT DO NOTHING;
  PERFORM app_seed_payroll_accounts(p_tenant_id);
END $$;

-- ---------------------------------------------------------------------
-- Personnel
-- ---------------------------------------------------------------------
CREATE TABLE employees (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  employee_no     text NOT NULL CHECK (employee_no ~ '^[A-Z]{1,4}[0-9]{3,8}$'),
  last_name       text NOT NULL CHECK (length(last_name) BETWEEN 1 AND 80),
  post_name       text CHECK (length(post_name) <= 80),
  first_name      text CHECK (length(first_name) <= 80),
  gender          text NOT NULL CHECK (gender IN ('M', 'F')),
  birth_date      date,
  phone           text CHECK (length(phone) <= 40),
  email           citext CHECK (length(email) <= 254),
  address         text CHECK (length(address) <= 300),
  national_id     text CHECK (length(national_id) <= 60),
  social_security_no text CHECK (length(social_security_no) <= 60),
  job_title       text NOT NULL CHECK (length(job_title) BETWEEN 2 AND 120),
  department      text NOT NULL CHECK (department IN ('teaching', 'administration', 'support')),
  contract_type   text NOT NULL CHECK (contract_type IN ('cdi', 'cdd', 'part_time', 'temporary')),
  hire_date       date NOT NULL,
  contract_end    date,
  pay_currency    currency_code NOT NULL,
  payment_method  text NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'bank_transfer', 'mobile_money')),
  payment_account text CHECK (length(payment_account) <= 80),
  user_id         uuid REFERENCES users(id),
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'left')),
  end_date        date,
  end_reason      text CHECK (length(end_reason) <= 1000),
  notes           text CHECK (length(notes) <= 2000),
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, employee_no),
  CHECK (contract_end IS NULL OR contract_end >= hire_date),
  CHECK ((status = 'left') = (end_date IS NOT NULL)),
  CHECK (status <> 'left' OR (end_date >= hire_date AND length(end_reason) >= 3))
);
CREATE UNIQUE INDEX employees_user_once ON employees(tenant_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX employees_name_idx ON employees(tenant_id, last_name, first_name);
CREATE TRIGGER employees_updated_at BEFORE UPDATE ON employees FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE FUNCTION employees_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.employee_no, NEW.created_at, NEW.created_by) IS DISTINCT FROM (OLD.tenant_id, OLD.employee_no, OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'employee number cannot be modified' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.pay_currency IS DISTINCT FROM OLD.pay_currency
     AND EXISTS (SELECT 1 FROM employee_pay_components WHERE employee_id = OLD.id) THEN
    RAISE EXCEPTION 'pay currency is fixed once pay components exist' USING ERRCODE = 'check_violation', HINT = 'PAY_CURRENCY_LOCKED';
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------
-- Éléments de rémunération récurrents (datés, jamais modifiés)
-- ---------------------------------------------------------------------
CREATE TABLE employee_pay_components (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  employee_id     uuid NOT NULL,
  code            text NOT NULL CHECK (code ~ '^[A-Z][A-Z0-9_]{1,19}$'),
  label           text NOT NULL CHECK (length(label) BETWEEN 2 AND 120),
  kind            text NOT NULL CHECK (kind IN ('earning', 'deduction')),
  amount          numeric(18,2) NOT NULL CHECK (amount > 0),
  currency        currency_code NOT NULL,
  -- Soumis aux cotisations (gains) ; impôt (retenue IPR, versée à l'État).
  contributable   boolean NOT NULL DEFAULT true,
  is_tax          boolean NOT NULL DEFAULT false,
  effective_from  date NOT NULL,
  effective_to    date,
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  ended_by        uuid REFERENCES users(id),
  UNIQUE (id, tenant_id),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CHECK (kind = 'earning' OR NOT contributable),
  CHECK (kind = 'deduction' OR NOT is_tax),
  FOREIGN KEY (employee_id, tenant_id) REFERENCES employees(id, tenant_id),
  EXCLUDE USING gist (employee_id WITH =, code WITH =, daterange(effective_from, effective_to, '[]') WITH &&)
);
CREATE TRIGGER employees_guard BEFORE UPDATE ON employees FOR EACH ROW EXECUTE FUNCTION employees_guard();

CREATE FUNCTION pay_components_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE ccy currency_code;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT pay_currency INTO ccy FROM employees WHERE id = NEW.employee_id;
    -- Employé introuvable (ou d'une autre école) : la clé étrangère refusera.
    IF ccy IS NOT NULL AND ccy <> NEW.currency THEN
      RAISE EXCEPTION 'pay components must be in the employee pay currency (%)', ccy USING ERRCODE = 'check_violation', HINT = 'CURRENCY_MISMATCH';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.employee_id, NEW.code, NEW.label, NEW.kind, NEW.amount, NEW.currency, NEW.contributable, NEW.is_tax,
      NEW.effective_from, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.employee_id, OLD.code, OLD.label, OLD.kind, OLD.amount, OLD.currency, OLD.contributable, OLD.is_tax,
      OLD.effective_from, OLD.created_by, OLD.created_at)
     OR OLD.effective_to IS NOT NULL THEN
    RAISE EXCEPTION 'a pay component cannot be modified; end it and create a new one' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pay_components_guard BEFORE INSERT OR UPDATE ON employee_pay_components FOR EACH ROW EXECUTE FUNCTION pay_components_guard();

-- ---------------------------------------------------------------------
-- Cotisations et prélèvements calculés en pourcentage (paramétrables)
-- ---------------------------------------------------------------------
CREATE TABLE payroll_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^[A-Z][A-Z0-9_]{1,19}$'),
  label              text NOT NULL CHECK (length(label) BETWEEN 2 AND 120),
  -- employee : retenue sur le salaire ; employer : charge patronale.
  kind               text NOT NULL CHECK (kind IN ('employee', 'employer')),
  rate_percent       numeric(7,4) NOT NULL CHECK (rate_percent > 0 AND rate_percent <= 100),
  liability_account_id uuid NOT NULL,
  is_active          boolean NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (liability_account_id, tenant_id) REFERENCES ledger_accounts(id, tenant_id)
);
CREATE TRIGGER payroll_rules_updated_at BEFORE UPDATE ON payroll_rules FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------
-- Avances sur salaire (récupérées par retenue sur les paies suivantes)
-- ---------------------------------------------------------------------
CREATE TABLE salary_advances (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id),
  advance_no          text NOT NULL CHECK (advance_no ~ '^[0-9]{4}-[0-9]{6}$'),
  employee_id         uuid NOT NULL,
  granted_on          date NOT NULL,
  amount              numeric(18,2) NOT NULL CHECK (amount > 0),
  currency            currency_code NOT NULL,
  installment         numeric(18,2) NOT NULL CHECK (installment > 0),
  treasury_account_id uuid NOT NULL,
  reason              text NOT NULL CHECK (length(reason) BETWEEN 3 AND 1000),
  fx_usd_cdf          numeric(18,6),
  status              text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'cancelled')),
  cancel_reason       text,
  cancelled_by        uuid REFERENCES users(id),
  cancelled_at        timestamptz,
  client_ref          uuid,
  created_by          uuid NOT NULL REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, advance_no),
  UNIQUE (tenant_id, client_ref),
  CHECK (installment <= amount),
  CHECK (status <> 'cancelled' OR (length(cancel_reason) >= 3 AND cancelled_at IS NOT NULL)),
  FOREIGN KEY (employee_id, tenant_id) REFERENCES employees(id, tenant_id),
  FOREIGN KEY (treasury_account_id, tenant_id) REFERENCES ledger_accounts(id, tenant_id)
);
CREATE FUNCTION advances_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.advance_no, NEW.employee_id, NEW.granted_on, NEW.amount, NEW.currency, NEW.installment, NEW.treasury_account_id,
      NEW.reason, NEW.fx_usd_cdf, NEW.client_ref, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.advance_no, OLD.employee_id, OLD.granted_on, OLD.amount, OLD.currency, OLD.installment, OLD.treasury_account_id,
      OLD.reason, OLD.fx_usd_cdf, OLD.client_ref, OLD.created_by, OLD.created_at)
     OR OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'an advance can only be cancelled once' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER salary_advances_guard BEFORE UPDATE ON salary_advances FOR EACH ROW EXECUTE FUNCTION advances_guard();

-- ---------------------------------------------------------------------
-- Paies mensuelles, bulletins et lignes
-- ---------------------------------------------------------------------
CREATE TABLE payroll_runs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  period         date NOT NULL CHECK (extract(day FROM period) = 1),
  label          text NOT NULL CHECK (length(label) BETWEEN 2 AND 120),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'validated', 'cancelled')),
  created_by     uuid NOT NULL REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  computed_at    timestamptz NOT NULL DEFAULT now(),
  validated_by   uuid REFERENCES users(id),
  validated_at   timestamptz,
  entry_date     date,
  fx_usd_cdf     numeric(18,6),
  fx_rate_id     uuid,
  fx_rate_date   date,
  cancel_reason  text,
  cancelled_by   uuid REFERENCES users(id),
  cancelled_at   timestamptz,
  UNIQUE (id, tenant_id),
  -- Séparation des tâches : celui qui prépare ne valide pas.
  CHECK (validated_by IS NULL OR validated_by <> created_by),
  CHECK (status = 'draft' OR status = 'cancelled' OR (validated_by IS NOT NULL AND validated_at IS NOT NULL AND entry_date IS NOT NULL)),
  CHECK (status <> 'cancelled' OR (length(cancel_reason) >= 3 AND cancelled_at IS NOT NULL)),
  FOREIGN KEY (fx_rate_id, tenant_id) REFERENCES exchange_rates(id, tenant_id)
);
CREATE UNIQUE INDEX payroll_runs_one_per_period ON payroll_runs(tenant_id, period) WHERE status <> 'cancelled';

CREATE TABLE payslips (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  run_id          uuid NOT NULL,
  employee_id     uuid NOT NULL,
  currency        currency_code NOT NULL,
  worked_days     smallint NOT NULL CHECK (worked_days >= 0),
  period_days     smallint NOT NULL CHECK (period_days BETWEEN 28 AND 31),
  gross           numeric(18,2) NOT NULL CHECK (gross >= 0),
  contributable   numeric(18,2) NOT NULL CHECK (contributable >= 0),
  deductions      numeric(18,2) NOT NULL CHECK (deductions >= 0),
  net             numeric(18,2) NOT NULL CHECK (net >= 0),
  employer_cost   numeric(18,2) NOT NULL CHECK (employer_cost >= 0),
  -- Copie de la fiche au moment de la paie (le bulletin reste exact si la fiche change).
  snapshot        jsonb NOT NULL,
  UNIQUE (id, tenant_id),
  UNIQUE (run_id, employee_id),
  CHECK (net = gross - deductions),
  CHECK (worked_days <= period_days),
  FOREIGN KEY (run_id, tenant_id) REFERENCES payroll_runs(id, tenant_id),
  FOREIGN KEY (employee_id, tenant_id) REFERENCES employees(id, tenant_id)
);
CREATE INDEX payslips_employee_idx ON payslips(tenant_id, employee_id);

CREATE TABLE payslip_lines (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  payslip_id   uuid NOT NULL,
  line_no      smallint NOT NULL CHECK (line_no > 0),
  -- earning : gain (négatif pour une retenue d'absence) ; deduction : retenue salariale ; employer : charge patronale.
  kind         text NOT NULL CHECK (kind IN ('earning', 'deduction', 'employer')),
  source       text NOT NULL CHECK (source IN ('component', 'adjustment', 'rule', 'advance')),
  code         text NOT NULL,
  label        text NOT NULL,
  base         numeric(18,2),
  rate_percent numeric(7,4),
  amount       numeric(18,2) NOT NULL CHECK (amount <> 0),
  contributable boolean NOT NULL DEFAULT false,
  account_id   uuid NOT NULL,
  advance_id   uuid,
  UNIQUE (payslip_id, line_no),
  CHECK (kind = 'earning' OR amount > 0),
  CHECK ((source = 'advance') = (advance_id IS NOT NULL)),
  FOREIGN KEY (payslip_id, tenant_id) REFERENCES payslips(id, tenant_id),
  FOREIGN KEY (account_id, tenant_id) REFERENCES ledger_accounts(id, tenant_id),
  FOREIGN KEY (advance_id, tenant_id) REFERENCES salary_advances(id, tenant_id)
);
CREATE INDEX payslip_lines_advance_idx ON payslip_lines(advance_id) WHERE advance_id IS NOT NULL;

-- Éléments ponctuels du mois (prime, retenue pour absence, autre retenue), modifiables tant que la paie est en brouillon.
CREATE TABLE payroll_adjustments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  run_id        uuid NOT NULL,
  employee_id   uuid NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('bonus', 'absence', 'deduction')),
  label         text NOT NULL CHECK (length(label) BETWEEN 2 AND 120),
  amount        numeric(18,2) NOT NULL CHECK (amount > 0),
  contributable boolean NOT NULL DEFAULT true,
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  CHECK (kind <> 'deduction' OR NOT contributable),
  FOREIGN KEY (run_id, tenant_id) REFERENCES payroll_runs(id, tenant_id),
  FOREIGN KEY (employee_id, tenant_id) REFERENCES employees(id, tenant_id)
);

-- Bulletins, lignes et éléments ponctuels : modifiables seulement en brouillon.
CREATE FUNCTION payroll_draft_only() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE rid uuid; st text;
BEGIN
  IF TG_TABLE_NAME = 'payslip_lines' THEN
    SELECT p.run_id INTO rid FROM payslips p WHERE p.id = (CASE WHEN TG_OP = 'DELETE' THEN OLD.payslip_id ELSE NEW.payslip_id END);
  ELSIF TG_OP = 'DELETE' THEN
    rid := OLD.run_id;
  ELSE
    rid := NEW.run_id;
  END IF;
  SELECT status INTO st FROM payroll_runs WHERE id = rid;
  IF st IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'payroll run is % : payslips are frozen', st USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER payslips_draft_only BEFORE INSERT OR UPDATE OR DELETE ON payslips FOR EACH ROW EXECUTE FUNCTION payroll_draft_only();
CREATE TRIGGER payslip_lines_draft_only BEFORE INSERT OR UPDATE OR DELETE ON payslip_lines FOR EACH ROW EXECUTE FUNCTION payroll_draft_only();
CREATE TRIGGER payroll_adjustments_draft_only BEFORE INSERT OR UPDATE OR DELETE ON payroll_adjustments FOR EACH ROW EXECUTE FUNCTION payroll_draft_only();

CREATE FUNCTION payroll_runs_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.period, NEW.created_by, NEW.created_at) IS DISTINCT FROM (OLD.tenant_id, OLD.period, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'payroll period cannot be modified' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'cancelled'
     OR (OLD.status = 'validated' AND (NEW.status <> 'cancelled' OR (NEW.validated_by, NEW.validated_at, NEW.entry_date, NEW.fx_usd_cdf, NEW.label, NEW.computed_at)
          IS DISTINCT FROM (OLD.validated_by, OLD.validated_at, OLD.entry_date, OLD.fx_usd_cdf, OLD.label, OLD.computed_at))) THEN
    RAISE EXCEPTION 'a validated payroll is frozen; it can only be cancelled' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payroll_runs_guard BEFORE UPDATE ON payroll_runs FOR EACH ROW EXECUTE FUNCTION payroll_runs_guard();

-- Contrôle à la validation de la transaction : bulletins cohérents avec leurs lignes, écriture présente.
CREATE FUNCTION payroll_runs_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE bad int;
BEGIN
  IF NEW.status = 'draft' THEN RETURN NULL; END IF;
  IF NEW.status = 'validated' THEN
    SELECT count(*) INTO bad FROM payslips p
     WHERE p.run_id = NEW.id AND (
       p.gross <> coalesce((SELECT sum(amount) FROM payslip_lines WHERE payslip_id = p.id AND kind = 'earning'), 0)
       OR p.deductions <> coalesce((SELECT sum(amount) FROM payslip_lines WHERE payslip_id = p.id AND kind = 'deduction'), 0)
       OR p.employer_cost <> coalesce((SELECT sum(amount) FROM payslip_lines WHERE payslip_id = p.id AND kind = 'employer'), 0));
    IF bad > 0 THEN
      RAISE EXCEPTION '% payslip(s) inconsistent with their lines', bad USING ERRCODE = 'check_violation', HINT = 'PAYSLIP_INCONSISTENT';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM payslips WHERE run_id = NEW.id) THEN
      RAISE EXCEPTION 'a payroll run needs at least one payslip' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM journal_entries WHERE tenant_id = NEW.tenant_id AND source_type = 'payroll' AND source_id = NEW.id) THEN
      RAISE EXCEPTION 'validated payroll has no journal entry' USING ERRCODE = 'check_violation', HINT = 'NOT_POSTED';
    END IF;
  END IF;
  IF NEW.status = 'cancelled' AND OLD.status = 'validated' AND NOT EXISTS (
       SELECT 1 FROM journal_entries WHERE tenant_id = NEW.tenant_id AND source_type = 'payroll_cancel' AND source_id = NEW.id) THEN
    RAISE EXCEPTION 'cancelled payroll has no reversal entry' USING ERRCODE = 'check_violation', HINT = 'NOT_POSTED';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER payroll_runs_checked AFTER UPDATE OF status ON payroll_runs
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION payroll_runs_check();

-- ---------------------------------------------------------------------
-- Versements des salaires nets (par lot, depuis une caisse / un compte)
-- ---------------------------------------------------------------------
CREATE TABLE payroll_payments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id),
  run_id              uuid NOT NULL,
  paid_on             date NOT NULL,
  treasury_account_id uuid NOT NULL,
  amount              numeric(18,2) NOT NULL CHECK (amount > 0),
  currency            currency_code NOT NULL,
  status              text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'cancelled')),
  cancel_reason       text,
  cancelled_by        uuid REFERENCES users(id),
  cancelled_at        timestamptz,
  client_ref          uuid,
  created_by          uuid NOT NULL REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, client_ref),
  CHECK (status <> 'cancelled' OR (length(cancel_reason) >= 3 AND cancelled_at IS NOT NULL)),
  FOREIGN KEY (run_id, tenant_id) REFERENCES payroll_runs(id, tenant_id),
  FOREIGN KEY (treasury_account_id, tenant_id) REFERENCES ledger_accounts(id, tenant_id)
);
CREATE TABLE payroll_payment_items (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  payment_id  uuid NOT NULL,
  payslip_id  uuid NOT NULL,
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (payment_id, payslip_id),
  FOREIGN KEY (payment_id, tenant_id) REFERENCES payroll_payments(id, tenant_id),
  FOREIGN KEY (payslip_id, tenant_id) REFERENCES payslips(id, tenant_id)
);
CREATE INDEX payroll_payment_items_payslip_idx ON payroll_payment_items(payslip_id);

CREATE FUNCTION payroll_payments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.run_id, NEW.paid_on, NEW.treasury_account_id, NEW.amount, NEW.currency, NEW.client_ref, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.run_id, OLD.paid_on, OLD.treasury_account_id, OLD.amount, OLD.currency, OLD.client_ref, OLD.created_by, OLD.created_at)
     OR OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'a salary payment can only be cancelled once' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payroll_payments_guard BEFORE UPDATE ON payroll_payments FOR EACH ROW EXECUTE FUNCTION payroll_payments_guard();
CREATE TRIGGER payroll_payment_items_append_only BEFORE UPDATE OR DELETE ON payroll_payment_items FOR EACH ROW EXECUTE FUNCTION append_only();

-- Nouvelles origines d'écritures.
ALTER TABLE journal_entries DROP CONSTRAINT journal_entries_source_type_check;
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_source_type_check CHECK (source_type IN (
  'payment', 'payment_cancel', 'expense', 'expense_cancel', 'transfer', 'transfer_cancel', 'cash_count', 'manual', 'manual_reversal',
  'payroll', 'payroll_cancel', 'payroll_payment', 'payroll_payment_cancel', 'advance', 'advance_cancel'));
ALTER TABLE journal_entries DROP CONSTRAINT journal_entries_check;
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_reversal_check CHECK ((reversal_of IS NULL) = (source_type NOT IN (
  'payment_cancel', 'expense_cancel', 'transfer_cancel', 'manual_reversal', 'payroll_cancel', 'payroll_payment_cancel', 'advance_cancel')));
ALTER TABLE journal_entries DROP CONSTRAINT journal_entries_journal_check;
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_journal_check CHECK (journal IN ('CA', 'BQ', 'MM', 'VI', 'OD', 'PA'));

-- ---------------------------------------------------------------------
-- RLS et droits
-- ---------------------------------------------------------------------
ALTER TABLE employees               ENABLE ROW LEVEL SECURITY;
ALTER TABLE employee_pay_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_rules           ENABLE ROW LEVEL SECURITY;
ALTER TABLE salary_advances         ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_runs            ENABLE ROW LEVEL SECURITY;
ALTER TABLE payslips                ENABLE ROW LEVEL SECURITY;
ALTER TABLE payslip_lines           ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_adjustments     ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_payments        ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_payment_items   ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON employees               FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON employee_pay_components FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON payroll_rules           FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON salary_advances         FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON payroll_runs            FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON payslips                FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON payslip_lines           FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON payroll_adjustments     FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON payroll_payments        FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON payroll_payment_items   FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());

GRANT SELECT, INSERT, UPDATE ON employees, employee_pay_components, payroll_rules, salary_advances, payroll_runs, payroll_payments TO erp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON payslips, payslip_lines, payroll_adjustments TO erp_app;
GRANT SELECT, INSERT ON payroll_payment_items TO erp_app;
GRANT EXECUTE ON FUNCTION app_seed_payroll_accounts(uuid), employees_guard(), pay_components_guard(), advances_guard(), payroll_draft_only(),
  payroll_runs_guard(), payroll_runs_check(), payroll_payments_guard() TO erp_app;

-- ---------------------------------------------------------------------
-- Permissions de la Phase 5
-- ---------------------------------------------------------------------
INSERT INTO permissions(code, scope, module, action, description) VALUES
  ('school.hr.read',           'school', 'personnel', 'read',     'Consulter le registre du personnel (sans les salaires)'),
  ('school.hr.create',         'school', 'personnel', 'create',   'Ajouter un membre du personnel'),
  ('school.hr.update',         'school', 'personnel', 'update',   'Modifier une fiche, enregistrer un départ'),
  ('school.hr.export',         'school', 'personnel', 'export',   'Exporter le registre du personnel'),
  ('school.payroll.read',      'school', 'paie',      'read',     'Consulter salaires, paies, bulletins et avances'),
  ('school.payroll.prepare',   'school', 'paie',      'create',   'Gérer les éléments de salaire, préparer une paie, accorder une avance'),
  ('school.payroll.validate',  'school', 'paie',      'validate', 'Valider une paie (jamais celle que l''on a préparée)'),
  ('school.payroll.pay',       'school', 'paie',      'update',   'Verser les salaires nets depuis une caisse ou un compte'),
  ('school.payroll.cancel',    'school', 'paie',      'cancel',   'Annuler une paie, un versement ou une avance (contre-passation)'),
  ('school.payroll.export',    'school', 'paie',      'export',   'Exporter journal de paie et état des cotisations');

INSERT INTO role_template_permissions(template_code, permission_code)
SELECT t, p FROM (
  SELECT t, p FROM unnest(ARRAY['owner', 'director']) AS t,
                   unnest(ARRAY['school.hr.read', 'school.hr.create', 'school.hr.update', 'school.hr.export',
                                'school.payroll.read', 'school.payroll.prepare', 'school.payroll.validate', 'school.payroll.pay',
                                'school.payroll.cancel', 'school.payroll.export']) AS p
  UNION ALL
  SELECT 'hr_manager', p FROM unnest(ARRAY['school.hr.read', 'school.hr.create', 'school.hr.update', 'school.hr.export',
                                           'school.payroll.read', 'school.payroll.prepare', 'school.payroll.export']) AS p
  UNION ALL
  SELECT 'accountant', p FROM unnest(ARRAY['school.hr.read', 'school.payroll.read', 'school.payroll.validate', 'school.payroll.pay',
                                           'school.payroll.cancel', 'school.payroll.export']) AS p
  UNION ALL
  SELECT 'secretary', 'school.hr.read'
) AS v(t, p);

INSERT INTO role_permissions(tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, tp.permission_code
FROM roles r
JOIN role_template_permissions tp ON tp.template_code = r.template_code
WHERE r.is_system AND tp.permission_code LIKE ANY (ARRAY['school.hr.%', 'school.payroll.%'])
ON CONFLICT DO NOTHING;

-- Comptes de paie des écoles existantes.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenants LOOP
    PERFORM app_seed_payroll_accounts(t.id);
  END LOOP;
END $$;
