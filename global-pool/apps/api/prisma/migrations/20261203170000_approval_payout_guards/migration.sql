-- fx12 (wave-3 verification pass 2, power#7): database guards for the four-eyes decision record and for the referral payout status.
-- ADDITIVE: new trigger functions and triggers; no column, row or applied migration is touched. As for every guard in this
-- programme the honest scope is TAMPER-EVIDENT, not tamper-proof: the application role owns the table and could disable a trigger;
-- the hash chain of audit_logs is what exposes that. These triggers make every ordinary write path (the API, a script, a stray psql
-- UPDATE / DELETE / TRUNCATE) fail loudly instead of silently rewriting a decision.

-- ── 1. admin_approvals ─────────────────────────────────────────────────────────────────────────────────────────────────
-- A request is a record. DELETE and TRUNCATE are refused. An UPDATE may only:
--   · move a PENDING request to approved | rejected | cancelled | expired (never back, never between decided states);
--   · set the decision columns together with that move (approved ALWAYS names a decider who is not the requester: the second
--     pair of eyes is checked by the database too);
--   · ADD keys to the payload (the services append `ref` and `execution`) — an existing key never changes its value;
--   · touch updated_at.
-- Frozen always: id, action, target_type, target_id, requested_by_admin_id, request_reason, created_at. A decided row is final.
CREATE OR REPLACE FUNCTION gp_admin_approval_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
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
CREATE TRIGGER "admin_approvals_guard" BEFORE UPDATE OR DELETE ON "admin_approvals"
  FOR EACH ROW EXECUTE FUNCTION gp_admin_approval_guard();
CREATE TRIGGER "admin_approvals_no_truncate" BEFORE TRUNCATE ON "admin_approvals"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();

-- ── 2. referral_payout_requests: `paid` is unreachable unless a session explicitly opts in ──────────────────────────────
-- 20261201120000_referrals allowed approved → paid ("for the real-money build behind its own approval") and the service comment
-- said "the database allows requested → approved | rejected only", which overstated the guard: only the absence of any writer
-- stopped a UPDATE … SET status = 'paid'. The guard now refuses `paid` unless the transaction sets gp.real_money_payouts = 'on'
-- (the same kind of explicit opt-in as gp.allow_truncate). NOTHING in the API, the seeds or the jobs sets it, and
-- REAL_MONEY_ENABLED=false stays the authoritative switch of the platform; this only stops a stray UPDATE.
CREATE OR REPLACE FUNCTION gp_referral_payout_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'referral_payout_requests rows cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.reference IS DISTINCT FROM OLD.reference
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.kyc_level_at_request IS DISTINCT FROM OLD.kyc_level_at_request THEN
    RAISE EXCEPTION 'a payout request cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'requested' AND NEW.status IN ('approved', 'rejected', 'cancelled'))
    OR (OLD.status = 'approved' AND NEW.status = 'rejected')
    OR (OLD.status = 'approved' AND NEW.status = 'paid' AND coalesce(current_setting('gp.real_money_payouts', true), '') = 'on')
  ) THEN
    RAISE EXCEPTION 'payout request status % → % is not allowed (paid needs the explicit real-money opt-in, which nothing in this build sets)', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
