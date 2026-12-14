-- =====================================================================
-- Phase 4 : comptabilité en partie double, caisses, dépenses.
--
-- Règles garanties par la base :
--  * chaque écriture est équilibrée (total débit = total crédit dans la
--    devise de référence de l'école), vérifié à la validation de la
--    transaction par un déclencheur différé : aucune écriture bancale ne
--    peut être enregistrée, quel que soit le code appelant ;
--  * chaque ligne garde son montant d'origine, sa devise et le taux
--    utilisé ; un compte de trésorerie n'accepte que sa propre devise ;
--  * écritures et lignes en ajout seul : une erreur se corrige par une
--    contre-passation (écriture inverse liée à l'originale, motif) ;
--  * chaque paiement valide a son écriture, chaque annulation sa
--    contre-passation (contrôlé à la validation de la transaction) ;
--  * période clôturée : aucune écriture datée de cette période ;
--  * la devise de référence d'une école ne change plus dès qu'il existe
--    un paiement ou une écriture.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Plan comptable (inspiré du SYSCOHADA révisé), propre à chaque école.
-- Les comptes de trésorerie (caisses, banques, mobile money) sont des
-- comptes de classe 5 avec une devise unique.
-- ---------------------------------------------------------------------
CREATE TABLE ledger_accounts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id),
  code                text NOT NULL CHECK (code ~ '^[1-9][0-9]{1,9}$'),
  name                text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  class               smallint GENERATED ALWAYS AS (substr(code, 1, 1)::smallint) STORED,
  kind                text NOT NULL CHECK (kind IN ('asset', 'liability', 'equity', 'income', 'expense')),
  treasury_kind       text CHECK (treasury_kind IN ('cash', 'bank', 'mobile_money')),
  currency            currency_code,
  system_role         text CHECK (system_role IN ('fees_income', 'fx_gain', 'fx_loss', 'cash_over', 'cash_short')),
  is_default_treasury boolean NOT NULL DEFAULT false,
  is_active           boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, system_role),
  CHECK (treasury_kind IS NULL OR (currency IS NOT NULL AND kind = 'asset' AND code LIKE '5%')),
  CHECK (treasury_kind IS NOT NULL OR currency IS NULL),
  CHECK (NOT is_default_treasury OR treasury_kind IS NOT NULL),
  CHECK (kind <> 'expense' OR code LIKE '6%'),
  CHECK (kind <> 'income' OR code LIKE '7%')
);
CREATE UNIQUE INDEX ledger_accounts_default_treasury ON ledger_accounts(tenant_id, treasury_kind, currency) WHERE is_default_treasury;

CREATE FUNCTION ledger_accounts_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.code, NEW.kind, NEW.treasury_kind, NEW.currency, NEW.system_role, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.code, OLD.kind, OLD.treasury_kind, OLD.currency, OLD.system_role, OLD.created_at) THEN
    RAISE EXCEPTION 'code, nature and currency of an account cannot be modified' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_accounts_guard BEFORE UPDATE ON ledger_accounts FOR EACH ROW EXECUTE FUNCTION ledger_accounts_guard();

-- Compte de produits de chaque type de frais (sinon : « Autres frais scolaires »).
ALTER TABLE fee_types ADD COLUMN revenue_account_id uuid;
ALTER TABLE fee_types ADD FOREIGN KEY (revenue_account_id, tenant_id) REFERENCES ledger_accounts(id, tenant_id);

-- Caisse choisie à l'encaissement (sinon : caisse par défaut du mode et de la devise).
ALTER TABLE payments ADD COLUMN treasury_account_id uuid;
ALTER TABLE payments ADD FOREIGN KEY (treasury_account_id, tenant_id) REFERENCES ledger_accounts(id, tenant_id);

CREATE OR REPLACE FUNCTION payments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.receipt_no, NEW.student_id, NEW.paid_on, NEW.amount, NEW.currency, NEW.method,
      NEW.reference, NEW.payer_name, NEW.reference_currency, NEW.amount_reference, NEW.fx_usd_cdf,
      NEW.fx_rate_id, NEW.fx_rate_date, NEW.fx_rate_source, NEW.client_ref, NEW.verify_token,
      NEW.created_by, NEW.created_at, NEW.treasury_account_id)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.receipt_no, OLD.student_id, OLD.paid_on, OLD.amount, OLD.currency, OLD.method,
      OLD.reference, OLD.payer_name, OLD.reference_currency, OLD.amount_reference, OLD.fx_usd_cdf,
      OLD.fx_rate_id, OLD.fx_rate_date, OLD.fx_rate_source, OLD.client_ref, OLD.verify_token,
      OLD.created_by, OLD.created_at, OLD.treasury_account_id) THEN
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

-- ---------------------------------------------------------------------
-- Clôture des périodes
-- ---------------------------------------------------------------------
CREATE TABLE accounting_settings (
  tenant_id     uuid PRIMARY KEY REFERENCES tenants(id),
  locked_until  date,
  updated_by    uuid REFERENCES users(id),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Écritures
-- ---------------------------------------------------------------------
CREATE TABLE journal_entries (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  entry_no      text NOT NULL CHECK (entry_no ~ '^[0-9]{4}-[0-9]{6}$'),
  entry_date    date NOT NULL,
  journal       text NOT NULL CHECK (journal IN ('CA', 'BQ', 'MM', 'VI', 'OD')),
  label         text NOT NULL CHECK (length(label) BETWEEN 2 AND 300),
  base_currency currency_code NOT NULL,
  source_type   text NOT NULL CHECK (source_type IN ('payment', 'payment_cancel', 'expense', 'expense_cancel',
                  'transfer', 'transfer_cancel', 'cash_count', 'manual', 'manual_reversal')),
  source_id     uuid,
  reversal_of   uuid,
  reason        text CHECK (length(reason) <= 1000),
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, entry_no),
  CHECK ((reversal_of IS NULL) = (source_type NOT IN ('payment_cancel', 'expense_cancel', 'transfer_cancel', 'manual_reversal'))),
  FOREIGN KEY (reversal_of, tenant_id) REFERENCES journal_entries(id, tenant_id)
);
CREATE UNIQUE INDEX journal_entries_reversed_once ON journal_entries(reversal_of) WHERE reversal_of IS NOT NULL;
CREATE UNIQUE INDEX journal_entries_source_once ON journal_entries(tenant_id, source_type, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX journal_entries_date_idx ON journal_entries(tenant_id, entry_date);

CREATE TABLE journal_lines (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  entry_id    uuid NOT NULL,
  line_no     smallint NOT NULL CHECK (line_no > 0),
  account_id  uuid NOT NULL,
  label       text CHECK (length(label) <= 300),
  debit       numeric(18,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit      numeric(18,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  currency    currency_code NOT NULL,
  fx_usd_cdf  numeric(18,6) CHECK (fx_usd_cdf > 0),
  debit_base  numeric(18,2) NOT NULL DEFAULT 0 CHECK (debit_base >= 0),
  credit_base numeric(18,2) NOT NULL DEFAULT 0 CHECK (credit_base >= 0),
  UNIQUE (entry_id, line_no),
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)),
  CHECK ((debit > 0 OR debit_base = 0) AND (credit > 0 OR credit_base = 0)),
  FOREIGN KEY (entry_id, tenant_id) REFERENCES journal_entries(id, tenant_id),
  FOREIGN KEY (account_id, tenant_id) REFERENCES ledger_accounts(id, tenant_id)
);
CREATE INDEX journal_lines_account_idx ON journal_lines(tenant_id, account_id);
CREATE INDEX journal_lines_entry_idx ON journal_lines(entry_id);

CREATE TRIGGER journal_entries_append_only BEFORE UPDATE OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION append_only();
CREATE TRIGGER journal_lines_append_only BEFORE UPDATE OR DELETE ON journal_lines FOR EACH ROW EXECUTE FUNCTION append_only();

-- Date dans une période clôturée → refus.
CREATE FUNCTION journal_entries_check_period() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE lock date;
BEGIN
  SELECT locked_until INTO lock FROM accounting_settings WHERE tenant_id = NEW.tenant_id;
  IF lock IS NOT NULL AND NEW.entry_date <= lock THEN
    RAISE EXCEPTION 'accounting period closed until %', lock USING ERRCODE = 'check_violation', HINT = 'PERIOD_LOCKED';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER journal_entries_period BEFORE INSERT ON journal_entries FOR EACH ROW EXECUTE FUNCTION journal_entries_check_period();

-- Ligne : devise du compte de trésorerie, contre-valeur cohérente.
CREATE FUNCTION journal_lines_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE acc_ccy currency_code; base currency_code;
BEGIN
  SELECT currency INTO acc_ccy FROM ledger_accounts WHERE id = NEW.account_id;
  IF acc_ccy IS NOT NULL AND acc_ccy <> NEW.currency THEN
    RAISE EXCEPTION 'treasury account in % cannot receive a line in %', acc_ccy, NEW.currency
      USING ERRCODE = 'check_violation', HINT = 'CURRENCY_MISMATCH';
  END IF;
  SELECT base_currency INTO base FROM journal_entries WHERE id = NEW.entry_id;
  IF NEW.currency = base AND (NEW.debit_base <> NEW.debit OR NEW.credit_base <> NEW.credit) THEN
    RAISE EXCEPTION 'a line in the base currency must have identical base amounts' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.currency <> base AND NEW.fx_usd_cdf IS NULL THEN
    RAISE EXCEPTION 'a converted line must keep its exchange rate' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER journal_lines_check BEFORE INSERT ON journal_lines FOR EACH ROW EXECUTE FUNCTION journal_lines_check();

-- Équilibre vérifié à la validation de la transaction (toutes les lignes sont là).
CREATE FUNCTION journal_check_balance() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE eid uuid; d numeric; cr numeric; n int;
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN
    eid := NEW.id;
  ELSE
    eid := NEW.entry_id;
  END IF;
  SELECT coalesce(sum(debit_base), 0), coalesce(sum(credit_base), 0), count(*) INTO d, cr, n FROM journal_lines WHERE entry_id = eid;
  IF n < 2 OR d <> cr OR d = 0 THEN
    RAISE EXCEPTION 'journal entry % is not balanced (debit %, credit %, % lines)', eid, d, cr, n
      USING ERRCODE = 'check_violation', HINT = 'UNBALANCED';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER journal_entries_balanced AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_check_balance();
CREATE CONSTRAINT TRIGGER journal_lines_balanced AFTER INSERT ON journal_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_check_balance();

-- ---------------------------------------------------------------------
-- Création d'une écriture (numéro sans trou par école et par année).
-- p_lines : [{account_id, label, debit, credit, currency, fx, debit_base, credit_base}]
-- ---------------------------------------------------------------------
CREATE FUNCTION acc_create_entry(p_tenant uuid, p_date date, p_journal text, p_label text, p_source_type text,
                                 p_source_id uuid, p_reversal_of uuid, p_reason text, p_user uuid, p_lines jsonb)
RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE n bigint; eid uuid; base currency_code;
BEGIN
  SELECT base_currency INTO base FROM tenants WHERE id = p_tenant;
  INSERT INTO tenant_counters(tenant_id, key, value) VALUES (p_tenant, 'entry:' || to_char(p_date, 'YYYY'), 1)
  ON CONFLICT (tenant_id, key) DO UPDATE SET value = tenant_counters.value + 1
  RETURNING value INTO n;
  INSERT INTO journal_entries(tenant_id, entry_no, entry_date, journal, label, base_currency, source_type, source_id, reversal_of, reason, created_by)
  VALUES (p_tenant, to_char(p_date, 'YYYY') || '-' || lpad(n::text, 6, '0'), p_date, p_journal, left(p_label, 300), base,
          p_source_type, p_source_id, p_reversal_of, p_reason, p_user)
  RETURNING id INTO eid;
  INSERT INTO journal_lines(tenant_id, entry_id, line_no, account_id, label, debit, credit, currency, fx_usd_cdf, debit_base, credit_base)
  SELECT p_tenant, eid, l.ord, (l.v->>'account_id')::uuid, left(l.v->>'label', 300),
         coalesce((l.v->>'debit')::numeric, 0), coalesce((l.v->>'credit')::numeric, 0), (l.v->>'currency')::currency_code,
         (l.v->>'fx')::numeric, coalesce((l.v->>'debit_base')::numeric, 0), coalesce((l.v->>'credit_base')::numeric, 0)
    FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS l(v, ord);
  RETURN eid;
END $$;

-- Contre-passation : mêmes lignes, débit et crédit inversés.
CREATE FUNCTION acc_reverse_entry(p_entry uuid, p_date date, p_source_type text, p_source_id uuid, p_reason text, p_user uuid)
RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE e journal_entries%ROWTYPE; lines jsonb;
BEGIN
  SELECT * INTO e FROM journal_entries WHERE id = p_entry;
  IF NOT FOUND THEN RAISE EXCEPTION 'entry not found' USING ERRCODE = 'no_data_found'; END IF;
  SELECT jsonb_agg(jsonb_build_object('account_id', account_id, 'label', label, 'debit', credit, 'credit', debit,
           'currency', currency, 'fx', fx_usd_cdf, 'debit_base', credit_base, 'credit_base', debit_base) ORDER BY line_no)
    INTO lines FROM journal_lines WHERE entry_id = p_entry;
  RETURN acc_create_entry(e.tenant_id, p_date, e.journal, 'Contre-passation ' || e.entry_no || ' — ' || e.label,
                          p_source_type, p_source_id, p_entry, p_reason, p_user, lines);
END $$;

-- Arrondi « demi vers le haut » (identique à apps/api/src/finance/money.ts).
CREATE FUNCTION acc_convert(p_amount numeric, p_from currency_code, p_to currency_code, p_fx numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_from = p_to THEN p_amount
              WHEN p_from = 'USD' THEN round(p_amount * p_fx, 2)
              ELSE round(p_amount / p_fx, 2) END
$$;

-- Comptes à rôle fixe (produits scolaires, change, écarts de caisse).
CREATE FUNCTION acc_role_account(p_tenant uuid, p_role text) RETURNS uuid
LANGUAGE plpgsql STABLE AS $$
DECLARE a uuid;
BEGIN
  SELECT id INTO a FROM ledger_accounts WHERE tenant_id = p_tenant AND system_role = p_role;
  IF a IS NULL THEN
    RAISE EXCEPTION 'missing system account %', p_role USING ERRCODE = 'check_violation', HINT = 'MISSING_ACCOUNT';
  END IF;
  RETURN a;
END $$;

-- Caisse d'un paiement : celle choisie, sinon la caisse par défaut du mode et de la devise.
CREATE FUNCTION acc_payment_treasury(p payments) RETURNS ledger_accounts
LANGUAGE plpgsql STABLE AS $$
DECLARE t ledger_accounts; k text;
BEGIN
  IF p.treasury_account_id IS NOT NULL THEN
    SELECT * INTO t FROM ledger_accounts WHERE id = p.treasury_account_id;
    RETURN t;
  END IF;
  k := CASE p.method WHEN 'mobile_money' THEN 'mobile_money' WHEN 'bank_transfer' THEN 'bank' WHEN 'cheque' THEN 'bank' ELSE 'cash' END;
  SELECT * INTO t FROM ledger_accounts
   WHERE tenant_id = p.tenant_id AND treasury_kind = k AND currency = p.currency AND is_active
   ORDER BY is_default_treasury DESC, code LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no active % account in %', k, p.currency USING ERRCODE = 'check_violation', HINT = 'NO_TREASURY_ACCOUNT';
  END IF;
  RETURN t;
END $$;

-- Écriture d'un paiement : débit trésorerie (contre-valeur figée du
-- paiement), crédit produits par frais réglé ; l'écart d'arrondi éventuel
-- de conversion va en gain ou perte de change.
CREATE FUNCTION acc_post_payment(p_payment uuid) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE p payments; t ledger_accounts; r record; lines jsonb; b numeric; total numeric := 0; diff numeric; base currency_code;
BEGIN
  SELECT * INTO p FROM payments WHERE id = p_payment;
  IF NOT FOUND THEN RAISE EXCEPTION 'payment not found' USING ERRCODE = 'no_data_found'; END IF;
  base := p.reference_currency;
  t := acc_payment_treasury(p);
  lines := jsonb_build_array(jsonb_build_object('account_id', t.id, 'label', 'Reçu ' || p.receipt_no, 'debit', p.amount,
             'currency', p.currency, 'fx', p.fx_usd_cdf, 'debit_base', p.amount_reference));
  FOR r IN
    SELECT pa.amount, ch.label, coalesce(ft.revenue_account_id, acc_role_account(p.tenant_id, 'fees_income')) AS account_id
      FROM payment_allocations pa
      JOIN student_charges ch ON ch.id = pa.charge_id
      LEFT JOIN fee_types ft ON ft.id = ch.fee_type_id
     WHERE pa.payment_id = p.id
     ORDER BY ch.due_date NULLS LAST, ch.created_at, ch.id
  LOOP
    b := acc_convert(r.amount, p.currency, base, p.fx_usd_cdf);
    total := total + b;
    lines := lines || jsonb_build_object('account_id', r.account_id, 'label', r.label || ' — reçu ' || p.receipt_no, 'credit', r.amount,
               'currency', p.currency, 'fx', p.fx_usd_cdf, 'credit_base', b);
  END LOOP;
  IF total = 0 THEN RAISE EXCEPTION 'payment % has no allocation', p.receipt_no USING ERRCODE = 'check_violation'; END IF;
  diff := p.amount_reference - total;
  IF diff > 0 THEN
    lines := lines || jsonb_build_object('account_id', acc_role_account(p.tenant_id, 'fx_gain'), 'label', 'Écart d''arrondi de change',
               'credit', diff, 'currency', base, 'credit_base', diff);
  ELSIF diff < 0 THEN
    lines := lines || jsonb_build_object('account_id', acc_role_account(p.tenant_id, 'fx_loss'), 'label', 'Écart d''arrondi de change',
               'debit', -diff, 'currency', base, 'debit_base', -diff);
  END IF;
  RETURN acc_create_entry(p.tenant_id, p.paid_on,
           CASE t.treasury_kind WHEN 'bank' THEN 'BQ' WHEN 'mobile_money' THEN 'MM' ELSE 'CA' END,
           'Encaissement reçu ' || p.receipt_no, 'payment', p.id, NULL, NULL, p.created_by, lines);
END $$;

CREATE FUNCTION acc_post_payment_cancel(p_payment uuid) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE p payments; e uuid; d date;
BEGIN
  SELECT * INTO p FROM payments WHERE id = p_payment;
  IF p.status <> 'cancelled' THEN RAISE EXCEPTION 'payment is not cancelled' USING ERRCODE = 'check_violation'; END IF;
  SELECT id INTO e FROM journal_entries WHERE tenant_id = p.tenant_id AND source_type = 'payment' AND source_id = p.id;
  IF e IS NULL THEN e := acc_post_payment(p.id); END IF;
  d := (p.cancelled_at AT TIME ZONE coalesce((SELECT timezone FROM tenants WHERE id = p.tenant_id), 'Africa/Kinshasa'))::date;
  RETURN acc_reverse_entry(e, greatest(d, p.paid_on), 'payment_cancel', p.id, p.cancel_reason, p.cancelled_by);
END $$;

-- Garde-fou : à la validation de la transaction, tout paiement a son écriture
-- (et toute annulation sa contre-passation).
CREATE FUNCTION payments_check_posted() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM journal_entries WHERE tenant_id = NEW.tenant_id AND source_type = 'payment' AND source_id = NEW.id) THEN
    RAISE EXCEPTION 'payment % has no journal entry', NEW.receipt_no USING ERRCODE = 'check_violation', HINT = 'NOT_POSTED';
  END IF;
  IF NEW.status = 'cancelled' AND NOT EXISTS (
       SELECT 1 FROM journal_entries WHERE tenant_id = NEW.tenant_id AND source_type = 'payment_cancel' AND source_id = NEW.id) THEN
    RAISE EXCEPTION 'cancelled payment % has no reversal entry', NEW.receipt_no USING ERRCODE = 'check_violation', HINT = 'NOT_POSTED';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER payments_posted AFTER INSERT OR UPDATE OF status ON payments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION payments_check_posted();

-- ---------------------------------------------------------------------
-- Dépenses : demande → validation (par une autre personne) → écriture.
-- ---------------------------------------------------------------------
CREATE TABLE expenses (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id),
  expense_no          text NOT NULL CHECK (expense_no ~ '^[0-9]{4}-[0-9]{6}$'),
  expense_date        date NOT NULL,
  account_id          uuid NOT NULL,
  treasury_account_id uuid NOT NULL,
  amount              numeric(18,2) NOT NULL CHECK (amount > 0),
  currency            currency_code NOT NULL,
  beneficiary         text NOT NULL CHECK (length(beneficiary) BETWEEN 2 AND 200),
  reference           text CHECK (length(reference) <= 120),
  description         text NOT NULL CHECK (length(description) BETWEEN 3 AND 1000),
  status              text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'validated', 'rejected', 'cancelled')),
  requested_by        uuid NOT NULL REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  client_ref          uuid,
  decided_by          uuid REFERENCES users(id),
  decided_at          timestamptz,
  decision_note       text CHECK (length(decision_note) <= 1000),
  reference_currency  currency_code,
  amount_base         numeric(18,2),
  fx_usd_cdf          numeric(18,6),
  fx_rate_id          uuid,
  fx_rate_date        date,
  cancel_reason       text,
  cancelled_by        uuid REFERENCES users(id),
  cancelled_at        timestamptz,
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, expense_no),
  UNIQUE (tenant_id, client_ref),
  -- Séparation des tâches : on ne valide jamais sa propre demande.
  CHECK (decided_by IS NULL OR decided_by <> requested_by),
  CHECK (status = 'pending' OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)),
  CHECK (status NOT IN ('validated', 'cancelled') OR (amount_base IS NOT NULL AND reference_currency IS NOT NULL)),
  CHECK (status <> 'rejected' OR length(decision_note) >= 3),
  CHECK (status <> 'cancelled' OR (length(cancel_reason) >= 3 AND cancelled_at IS NOT NULL)),
  FOREIGN KEY (account_id, tenant_id) REFERENCES ledger_accounts(id, tenant_id),
  FOREIGN KEY (treasury_account_id, tenant_id) REFERENCES ledger_accounts(id, tenant_id),
  FOREIGN KEY (fx_rate_id, tenant_id) REFERENCES exchange_rates(id, tenant_id)
);
CREATE INDEX expenses_date_idx ON expenses(tenant_id, expense_date);

CREATE FUNCTION expenses_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.expense_no, NEW.expense_date, NEW.account_id, NEW.treasury_account_id, NEW.amount, NEW.currency,
      NEW.beneficiary, NEW.reference, NEW.description, NEW.requested_by, NEW.created_at, NEW.client_ref)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.expense_no, OLD.expense_date, OLD.account_id, OLD.treasury_account_id, OLD.amount, OLD.currency,
      OLD.beneficiary, OLD.reference, OLD.description, OLD.requested_by, OLD.created_at, OLD.client_ref) THEN
    RAISE EXCEPTION 'an expense cannot be modified; reject or cancel it' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status <> 'pending' AND (NEW.decided_by, NEW.decided_at, NEW.decision_note, NEW.reference_currency, NEW.amount_base,
       NEW.fx_usd_cdf, NEW.fx_rate_id, NEW.fx_rate_date) IS DISTINCT FROM (OLD.decided_by, OLD.decided_at, OLD.decision_note,
       OLD.reference_currency, OLD.amount_base, OLD.fx_usd_cdf, OLD.fx_rate_id, OLD.fx_rate_date) THEN
    RAISE EXCEPTION 'a decided expense keeps its decision' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT ((OLD.status = NEW.status AND OLD.status <> 'cancelled' AND OLD.status <> 'rejected'
           AND (NEW.cancel_reason, NEW.cancelled_by, NEW.cancelled_at) IS NOT DISTINCT FROM (OLD.cancel_reason, OLD.cancelled_by, OLD.cancelled_at))
          OR (OLD.status = 'pending' AND NEW.status IN ('validated', 'rejected'))
          OR (OLD.status = 'validated' AND NEW.status = 'cancelled')) THEN
    RAISE EXCEPTION 'invalid expense status change % → %', OLD.status, NEW.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER expenses_guard BEFORE UPDATE ON expenses FOR EACH ROW EXECUTE FUNCTION expenses_guard();

-- ---------------------------------------------------------------------
-- Virements entre caisses / comptes, y compris le change USD ↔ CDF.
-- ---------------------------------------------------------------------
CREATE TABLE treasury_transfers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  transfer_date    date NOT NULL,
  from_account_id  uuid NOT NULL,
  to_account_id    uuid NOT NULL,
  amount_out       numeric(18,2) NOT NULL CHECK (amount_out > 0),
  currency_out     currency_code NOT NULL,
  amount_in        numeric(18,2) NOT NULL CHECK (amount_in > 0),
  currency_in      currency_code NOT NULL,
  note             text CHECK (length(note) <= 500),
  status           text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'cancelled')),
  cancel_reason    text,
  cancelled_by     uuid REFERENCES users(id),
  cancelled_at     timestamptz,
  client_ref       uuid,
  created_by       uuid NOT NULL REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, client_ref),
  CHECK (from_account_id <> to_account_id),
  CHECK (currency_out <> currency_in OR amount_in = amount_out),
  CHECK (status <> 'cancelled' OR (length(cancel_reason) >= 3 AND cancelled_at IS NOT NULL)),
  FOREIGN KEY (from_account_id, tenant_id) REFERENCES ledger_accounts(id, tenant_id),
  FOREIGN KEY (to_account_id, tenant_id) REFERENCES ledger_accounts(id, tenant_id)
);
CREATE FUNCTION transfers_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.transfer_date, NEW.from_account_id, NEW.to_account_id, NEW.amount_out, NEW.currency_out,
      NEW.amount_in, NEW.currency_in, NEW.note, NEW.client_ref, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.transfer_date, OLD.from_account_id, OLD.to_account_id, OLD.amount_out, OLD.currency_out,
      OLD.amount_in, OLD.currency_in, OLD.note, OLD.client_ref, OLD.created_by, OLD.created_at)
     OR OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'a transfer can only be cancelled once' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER treasury_transfers_guard BEFORE UPDATE ON treasury_transfers FOR EACH ROW EXECUTE FUNCTION transfers_guard();

-- ---------------------------------------------------------------------
-- Arrêtés de caisse : solde théorique, montant compté, écart constaté.
-- ---------------------------------------------------------------------
CREATE TABLE cash_counts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id),
  treasury_account_id uuid NOT NULL,
  count_date          date NOT NULL,
  currency            currency_code NOT NULL,
  expected            numeric(18,2) NOT NULL,
  counted             numeric(18,2) NOT NULL CHECK (counted >= 0),
  difference          numeric(18,2) GENERATED ALWAYS AS (counted - expected) STORED,
  note                text CHECK (length(note) <= 1000),
  entry_id            uuid,
  created_by          uuid NOT NULL REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  CHECK (counted = expected OR length(note) >= 3),
  CHECK ((counted = expected) = (entry_id IS NULL)),
  FOREIGN KEY (treasury_account_id, tenant_id) REFERENCES ledger_accounts(id, tenant_id),
  FOREIGN KEY (entry_id, tenant_id) REFERENCES journal_entries(id, tenant_id)
);
CREATE TRIGGER cash_counts_append_only BEFORE UPDATE OR DELETE ON cash_counts FOR EACH ROW EXECUTE FUNCTION append_only();

-- ---------------------------------------------------------------------
-- Devise de référence figée dès le premier paiement ou la première écriture.
-- ---------------------------------------------------------------------
CREATE FUNCTION tenants_lock_base_currency() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.base_currency IS DISTINCT FROM OLD.base_currency AND (
       EXISTS (SELECT 1 FROM payments WHERE tenant_id = OLD.id) OR EXISTS (SELECT 1 FROM journal_entries WHERE tenant_id = OLD.id)) THEN
    RAISE EXCEPTION 'base currency is locked once payments or entries exist' USING ERRCODE = 'check_violation', HINT = 'BASE_CURRENCY_LOCKED';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenants_base_currency BEFORE UPDATE OF base_currency ON tenants FOR EACH ROW EXECUTE FUNCTION tenants_lock_base_currency();

-- ---------------------------------------------------------------------
-- Plan comptable par défaut d'une école (inspiré du SYSCOHADA révisé).
-- ---------------------------------------------------------------------
CREATE FUNCTION app_seed_tenant_accounts(p_tenant_id uuid) RETURNS void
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
  -- Types de frais déjà créés : inscription et minerval vers leurs comptes.
  UPDATE fee_types ft SET revenue_account_id = a.id
    FROM ledger_accounts a
   WHERE ft.tenant_id = p_tenant_id AND a.tenant_id = p_tenant_id AND ft.revenue_account_id IS NULL
     AND a.code = CASE ft.code WHEN 'INSCR' THEN '7061' WHEN 'MINERVAL' THEN '7062' END;
  INSERT INTO accounting_settings(tenant_id) VALUES (p_tenant_id) ON CONFLICT DO NOTHING;
END $$;

-- Toute nouvelle école reçoit son plan comptable avec ses rôles.
CREATE OR REPLACE FUNCTION app_seed_tenant_roles(p_tenant_id uuid) RETURNS void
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

  PERFORM app_seed_tenant_accounts(p_tenant_id);
END $$;

-- ---------------------------------------------------------------------
-- RLS et droits
-- ---------------------------------------------------------------------
ALTER TABLE ledger_accounts     ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounting_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE journal_entries     ENABLE ROW LEVEL SECURITY;
ALTER TABLE journal_lines       ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses            ENABLE ROW LEVEL SECURITY;
ALTER TABLE treasury_transfers  ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_counts         ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ledger_accounts     FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON accounting_settings FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON journal_entries     FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON journal_lines       FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON expenses            FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON treasury_transfers  FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY tenant_isolation ON cash_counts         FOR ALL USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());

GRANT SELECT, INSERT ON journal_entries, journal_lines, cash_counts TO erp_app;
GRANT SELECT, INSERT, UPDATE ON ledger_accounts, accounting_settings, expenses, treasury_transfers TO erp_app;
GRANT EXECUTE ON FUNCTION acc_create_entry(uuid, date, text, text, text, uuid, uuid, text, uuid, jsonb),
  acc_reverse_entry(uuid, date, text, uuid, text, uuid), acc_convert(numeric, currency_code, currency_code, numeric),
  acc_role_account(uuid, text), acc_payment_treasury(payments), acc_post_payment(uuid), acc_post_payment_cancel(uuid),
  app_seed_tenant_accounts(uuid), journal_check_balance(), journal_lines_check(), journal_entries_check_period(),
  payments_check_posted(), expenses_guard(), transfers_guard(), ledger_accounts_guard(), tenants_lock_base_currency()
  TO erp_app;

-- ---------------------------------------------------------------------
-- Permissions de la Phase 4
-- ---------------------------------------------------------------------
INSERT INTO permissions(code, scope, module, action, description) VALUES
  ('school.accounting.read',   'school', 'comptabilite', 'read',     'Consulter journal, grand livre, balance, compte de résultat, plan comptable'),
  ('school.accounting.create', 'school', 'comptabilite', 'create',   'Passer et contre-passer des écritures manuelles (opérations diverses)'),
  ('school.accounting.manage', 'school', 'comptabilite', 'update',   'Gérer le plan comptable, les caisses et la clôture des périodes'),
  ('school.accounting.export', 'school', 'comptabilite', 'export',   'Exporter journal, grand livre et balance'),
  ('school.treasury.read',     'school', 'tresorerie',   'read',     'Consulter les soldes des caisses, banques et mobile money'),
  ('school.treasury.transfer', 'school', 'tresorerie',   'create',   'Virements entre caisses et opérations de change'),
  ('school.treasury.count',    'school', 'tresorerie',   'validate', 'Arrêté de caisse (comptage, écart constaté)'),
  ('school.expenses.read',     'school', 'depenses',     'read',     'Consulter les dépenses'),
  ('school.expenses.create',   'school', 'depenses',     'create',   'Saisir une demande de dépense'),
  ('school.expenses.validate', 'school', 'depenses',     'validate', 'Valider ou rejeter une dépense (jamais sa propre demande)'),
  ('school.expenses.cancel',   'school', 'depenses',     'cancel',   'Annuler une dépense validée (contre-passation, motif obligatoire)');

INSERT INTO role_template_permissions(template_code, permission_code)
SELECT t, p FROM (
  SELECT t, p FROM unnest(ARRAY['owner', 'director', 'accountant']) AS t,
                   unnest(ARRAY['school.accounting.read', 'school.accounting.create', 'school.accounting.manage', 'school.accounting.export',
                                'school.treasury.read', 'school.treasury.transfer', 'school.treasury.count', 'school.expenses.read',
                                'school.expenses.create', 'school.expenses.validate', 'school.expenses.cancel']) AS p
  UNION ALL
  SELECT 'cashier', p FROM unnest(ARRAY['school.treasury.read', 'school.treasury.count', 'school.expenses.read', 'school.expenses.create']) AS p
) AS v(t, p);

INSERT INTO role_permissions(tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, tp.permission_code
FROM roles r
JOIN role_template_permissions tp ON tp.template_code = r.template_code
WHERE r.is_system AND tp.permission_code LIKE ANY (ARRAY['school.accounting.%', 'school.treasury.%', 'school.expenses.%'])
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- Reprise de l'existant : plan comptable de chaque école, puis écritures
-- de tous les paiements déjà enregistrés (et de leurs annulations).
-- ---------------------------------------------------------------------
DO $$
DECLARE t record; p record;
BEGIN
  FOR t IN SELECT id FROM tenants LOOP
    PERFORM app_seed_tenant_accounts(t.id);
  END LOOP;
  FOR p IN SELECT id, status FROM payments ORDER BY created_at, receipt_no LOOP
    PERFORM acc_post_payment(p.id);
    IF p.status = 'cancelled' THEN PERFORM acc_post_payment_cancel(p.id); END IF;
  END LOOP;
END $$;
