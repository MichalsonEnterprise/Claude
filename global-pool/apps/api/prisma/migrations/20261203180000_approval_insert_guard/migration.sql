-- fx14 (wave-3 verification pass 3, runner#9): the four-eyes decision record is also guarded on INSERT.
-- ADDITIVE: the guard function of 20261203170000_approval_payout_guards is replaced with the SAME update / delete rules plus an INSERT branch, and
-- its trigger is re-created to fire on INSERT as well. No column, row or applied migration is touched.
--
-- Before: the trigger fired on UPDATE and DELETE only, so a stray INSERT could create a row that was already `approved` with
-- decided_by = requested_by (a "decision" nobody took) — the UPDATE rules never saw it. Now a request is ALWAYS created `pending` with no
-- decision columns (every service and seed already does exactly that: they insert pending rows and move them with an UPDATE). A row
-- inserted already decided, with a decider at all, or with the requester as decider is refused. As for every guard in this programme the
-- honest scope is TAMPER-EVIDENT, not tamper-proof: the application role owns the table and could disable a trigger; the hash chain of
-- audit_logs is what exposes that.
CREATE OR REPLACE FUNCTION gp_admin_approval_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending'
       OR NEW.decided_by_admin_id IS NOT NULL
       OR NEW.decision_reason IS NOT NULL
       OR NEW.decided_at IS NOT NULL THEN
      RAISE EXCEPTION 'GP_APPEND_ONLY: a four-eyes request is created pending, with no decision (status %): it is decided later by a different admin', NEW.status USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: DELETE on admin_approvals is not allowed (a four-eyes request is a record)' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.action IS DISTINCT FROM OLD.action
     OR NEW.target_type IS DISTINCT FROM OLD.target_type
     OR NEW.target_id IS DISTINCT FROM OLD.target_id
     OR NEW.requested_by_admin_id IS DISTINCT FROM OLD.requested_by_admin_id
     OR NEW.request_reason IS DISTINCT FROM OLD.request_reason
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: the identity of a four-eyes request (action, target, requester, reason, created_at) can never change' USING ERRCODE = 'check_violation';
  END IF;
  -- payload: keys may be ADDED, an existing key keeps its value (expiresAt, versionId, reasonCategory … are what was approved)
  IF EXISTS (SELECT 1 FROM jsonb_each(OLD.payload) o WHERE NEW.payload -> o.key IS DISTINCT FROM o.value) THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: the payload of a four-eyes request can only grow (an existing key cannot change or be removed)' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'pending' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.decided_by_admin_id IS DISTINCT FROM OLD.decided_by_admin_id
       OR NEW.decision_reason IS DISTINCT FROM OLD.decision_reason
       OR NEW.decided_at IS DISTINCT FROM OLD.decided_at THEN
      RAISE EXCEPTION 'GP_APPEND_ONLY: a decided four-eyes request is final (status %)', OLD.status USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- OLD.status = 'pending'
  IF NEW.status = 'pending' THEN
    IF NEW.decided_by_admin_id IS NOT NULL OR NEW.decision_reason IS NOT NULL OR NEW.decided_at IS NOT NULL THEN
      RAISE EXCEPTION 'GP_APPEND_ONLY: decision columns are written only with a decision' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'approved' AND (NEW.decided_by_admin_id IS NULL OR NEW.decided_by_admin_id = NEW.requested_by_admin_id) THEN
    RAISE EXCEPTION 'four-eyes: an approval needs a decider who is not the requester' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "admin_approvals_guard" ON "admin_approvals";
CREATE TRIGGER "admin_approvals_guard" BEFORE INSERT OR UPDATE OR DELETE ON "admin_approvals"
  FOR EACH ROW EXECUTE FUNCTION gp_admin_approval_guard();
