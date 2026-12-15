-- =====================================================================
-- Phase 8 : saisie hors ligne et politique MFA des établissements.
--
-- 1. Un paiement ou un mouvement de stock saisi hors ligne garde l'heure
--    de saisie déclarée par l'appareil (offline_captured_at). Il n'existe
--    côté serveur qu'à partir de sa synchronisation (created_at) : avant,
--    il n'est PAS encaissé. L'heure de l'appareil n'est qu'une déclaration,
--    bornée par l'API (pas dans le futur, pas plus de 7 jours).
-- 2. Une école peut exiger la MFA pour les comptes sensibles (finances,
--    paie, utilisateurs, validations, annulations).
-- =====================================================================

ALTER TABLE payments ADD COLUMN offline_captured_at timestamptz;
ALTER TABLE payments ADD CONSTRAINT payments_offline_before_sync
  CHECK (offline_captured_at IS NULL OR offline_captured_at <= created_at + interval '10 minutes');

ALTER TABLE stock_movements ADD COLUMN offline_captured_at timestamptz;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_offline_before_sync
  CHECK (offline_captured_at IS NULL OR offline_captured_at <= created_at + interval '10 minutes');

-- Le paiement enregistré reste immuable, y compris son heure de saisie hors ligne.
CREATE OR REPLACE FUNCTION payments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.receipt_no, NEW.student_id, NEW.paid_on, NEW.amount, NEW.currency, NEW.method,
      NEW.reference, NEW.payer_name, NEW.reference_currency, NEW.amount_reference, NEW.fx_usd_cdf,
      NEW.fx_rate_id, NEW.fx_rate_date, NEW.fx_rate_source, NEW.client_ref, NEW.verify_token,
      NEW.created_by, NEW.created_at, NEW.offline_captured_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.receipt_no, OLD.student_id, OLD.paid_on, OLD.amount, OLD.currency, OLD.method,
      OLD.reference, OLD.payer_name, OLD.reference_currency, OLD.amount_reference, OLD.fx_usd_cdf,
      OLD.fx_rate_id, OLD.fx_rate_date, OLD.fx_rate_source, OLD.client_ref, OLD.verify_token,
      OLD.created_by, OLD.created_at, OLD.offline_captured_at) THEN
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
-- MFA exigée par l'école pour les comptes sensibles.
-- ---------------------------------------------------------------------
ALTER TABLE tenants ADD COLUMN mfa_required boolean NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN mfa_required_changed_at timestamptz;
ALTER TABLE tenants ADD COLUMN mfa_required_changed_by uuid REFERENCES users(id);
