-- fx8 (wave-3 verification, power#4 / power#12 / runner#13): append-only hardening of the wave-3 record tables. Additive: new
-- triggers and replaced trigger FUNCTION bodies only; no column, row or applied migration is touched.
--
-- What this does and does not give (honest scope): the application role owns these tables, so a superuser-grade session could
-- still DISABLE a trigger or DROP it; the hash chain of `audit_logs` is what makes that tamper-EVIDENT (GET /admin/audit-logs/verify
-- and S5's "verify audit chain" recompute it). These triggers make every ordinary write path — the API, a script, a stray
-- `psql` UPDATE / DELETE / TRUNCATE — fail loudly instead of silently succeeding.

-- ── 1. TRUNCATE guards (row triggers do not fire on TRUNCATE) ─────────────────────────────────────────────────────────
-- Reuses gp_reject_truncate() (the one pre-existing opt-in `gp.allow_truncate = 'on'` still applies; nothing in the API sets it).
-- Already guarded by their own migrations: game_config_versions / game_config_activations / game_status_events (20261203090000),
-- aml_case_notes (110000), affiliate_admin_events / affiliate_fraud_notes / marketing_comments / marketing_dispatches (120000).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'system_settings', 'platform_incidents', 'sanctions_screenings',
    'marketing_versions', 'marketing_items', 'affiliate_admin_states', 'affiliate_fraud_cases'
  ]
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate()', t || '_no_truncate', t);
  END LOOP;
END $$;

-- ── 2. A screening is a record: never deleted; only its review decision may be written, once ─────────────────────────────
-- Identity and result columns never change. status moves needs_review → dismissed | confirmed only, and the decision columns
-- are written exactly with that move (dismiss and confirm are the only two writers, sanctions.service.ts).
CREATE OR REPLACE FUNCTION gp_sanctions_screening_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: DELETE on % is not allowed (a sanctions screening is a record)', TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.number IS DISTINCT FROM OLD.number
     OR NEW.subject_type IS DISTINCT FROM OLD.subject_type
     OR NEW.subject_value IS DISTINCT FROM OLD.subject_value
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.user_label IS DISTINCT FROM OLD.user_label
     OR NEW.provider IS DISTINCT FROM OLD.provider
     OR NEW.provider_live IS DISTINCT FROM OLD.provider_live
     OR NEW.list_name IS DISTINCT FROM OLD.list_name
     OR NEW.list_version IS DISTINCT FROM OLD.list_version
     OR NEW.matched_entry IS DISTINCT FROM OLD.matched_entry
     OR NEW.basis IS DISTINCT FROM OLD.basis
     OR NEW.score IS DISTINCT FROM OLD.score
     OR NEW.outcome IS DISTINCT FROM OLD.outcome
     OR NEW.requested_by_admin_id IS DISTINCT FROM OLD.requested_by_admin_id
     OR NEW.requested_by_name IS DISTINCT FROM OLD.requested_by_name
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.is_demo IS DISTINCT FROM OLD.is_demo
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: the identity and result of a sanctions screening can never change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IS DISTINCT FROM 'needs_review' AND (
        NEW.status IS DISTINCT FROM OLD.status
     OR NEW.decision_reason IS DISTINCT FROM OLD.decision_reason
     OR NEW.decided_by_admin_id IS DISTINCT FROM OLD.decided_by_admin_id
     OR NEW.decided_at IS DISTINCT FROM OLD.decided_at) THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: a decided sanctions screening is final' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'needs_review' AND NEW.status IN ('dismissed', 'confirmed')) THEN
    RAISE EXCEPTION 'sanctions screening status % → % is not allowed', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "sanctions_screenings_guard" BEFORE UPDATE OR DELETE ON "sanctions_screenings"
  FOR EACH ROW EXECUTE FUNCTION gp_sanctions_screening_guard();

-- ── 3. marketing_versions: the decision is frozen once the version leaves in_review ──────────────────────────────────────
-- (the author-cannot-approve rule used to hold only at the moment of the transition: decided_by_admin_id could be rewritten to
-- the author afterwards.) Same function as 20261203120000 plus the frozen decision columns.
CREATE OR REPLACE FUNCTION gp_marketing_version_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'marketing versions cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.item_id IS DISTINCT FROM OLD.item_id
     OR NEW.version IS DISTINCT FROM OLD.version
     OR NEW.author_admin_id IS DISTINCT FROM OLD.author_admin_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a marketing version identity can never change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'draft' AND (
        NEW.content IS DISTINCT FROM OLD.content
     OR NEW.change_note IS DISTINCT FROM OLD.change_note
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.author_name IS DISTINCT FROM OLD.author_name
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.submit_note IS DISTINCT FROM OLD.submit_note) THEN
    RAISE EXCEPTION 'a submitted marketing version is immutable — save a new version' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status NOT IN ('draft', 'in_review') AND (
        NEW.decided_by_admin_id IS DISTINCT FROM OLD.decided_by_admin_id
     OR NEW.decided_by_name IS DISTINCT FROM OLD.decided_by_name
     OR NEW.decided_at IS DISTINCT FROM OLD.decided_at
     OR NEW.decision_reason IS DISTINCT FROM OLD.decision_reason
     OR NEW.checklist IS DISTINCT FROM OLD.checklist
     OR NEW.findings IS DISTINCT FROM OLD.findings) THEN
    RAISE EXCEPTION 'the decision of a marketing version is final (decider, reason, checklist and findings are frozen)' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
        (OLD.status = 'draft' AND NEW.status = 'in_review')
     OR (OLD.status = 'in_review' AND NEW.status IN ('approved', 'changes_requested'))
     OR (OLD.status = 'approved' AND NEW.status = 'superseded')
  ) THEN
    RAISE EXCEPTION 'marketing version status % → % is not allowed', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved'
     AND (NEW.decided_by_admin_id IS NULL OR NEW.decided_by_admin_id = NEW.author_admin_id) THEN
    RAISE EXCEPTION 'the author cannot approve their own marketing version' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ── 4. The deferred "audit row required" triggers also check WHO: the audit row's actor must be the row's actor ───────────
-- (a forged audit row for another actor no longer satisfies the trigger). Still tamper-EVIDENT, not tamper-proof: whoever can
-- write audit_logs and disable triggers can fake both, and the hash chain verification is what exposes it.
CREATE OR REPLACE FUNCTION gp_require_setting_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  k text;
  v int;
  by_admin text;
  ok boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    k := OLD.key;
    v := NULL;
    by_admin := NULL;
  ELSE
    k := NEW.key;
    v := NEW.version;
    by_admin := NEW.updated_by;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM audit_logs a
    WHERE a.target_type = 'system_setting'
      AND a.target_id = k
      AND a.action IN ('system.setting.updated', 'system.setting.removed')
      AND a.actor_type::text = 'admin'
      AND a.xmin::text = (txid_current() % 4294967296)::text
      AND (TG_OP = 'DELETE' OR ((a.metadata ->> 'version')::int = v AND a.actor_id = by_admin))
      AND EXISTS (SELECT 1 FROM admin_users u WHERE u.id::text = a.actor_id)
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'system_settings "%" changed without a matching audit row (same actor, same transaction)', k
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION gp_require_incident_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  i text;
  creator text;
  ok boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    i := OLD.id::text;
    creator := NULL;
  ELSE
    i := NEW.id::text;
    creator := CASE WHEN TG_OP = 'INSERT' THEN NEW.created_by ELSE NULL END;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM audit_logs a
    WHERE a.target_type = 'platform_incident'
      AND a.target_id = i
      AND a.action IN ('platform.incident.created', 'platform.incident.updated', 'platform.incident.resolved', 'platform.incident.removed')
      AND a.actor_type::text = 'admin'
      AND a.xmin::text = (txid_current() % 4294967296)::text
      AND (TG_OP <> 'INSERT' OR a.actor_id = creator)
      AND EXISTS (SELECT 1 FROM admin_users u WHERE u.id::text = a.actor_id)
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'platform_incidents "%" changed without a matching audit row (same actor, same transaction)', i
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;

-- ── 5. Same deferred constraint for the games record tables (runner#13) ───────────────────────────────────────────────────
-- A configuration activation and a status event can only be committed together with the audit row the approval writes
-- (`games.config.applied` / `games.status.applied`, same target, same approving admin, same transaction). The service already
-- does exactly that; a future writer that forgets the audit row now fails at COMMIT.
CREATE OR REPLACE FUNCTION gp_require_game_config_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM audit_logs a
    WHERE a.action = 'games.config.applied'
      AND a.target_type = 'game_config'
      AND a.target_id = NEW.game_slug
      AND a.actor_type::text = 'admin'
      AND a.actor_id = NEW.approved_by_admin_id::text
      AND a.xmin::text = (txid_current() % 4294967296)::text
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'game_config_activations "%" v% was activated without a matching audit row (same approver, same transaction)', NEW.game_slug, NEW.version
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "game_config_activations_require_audit"
  AFTER INSERT ON "game_config_activations"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gp_require_game_config_audit();

CREATE OR REPLACE FUNCTION gp_require_game_status_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM audit_logs a
    WHERE a.action = 'games.status.applied'
      AND a.target_type = 'game_status'
      AND a.target_id = NEW.game_slug
      AND a.actor_type::text = 'admin'
      AND a.actor_id = NEW.approved_by_admin_id::text
      AND a.xmin::text = (txid_current() % 4294967296)::text
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'game_status_events "%" was recorded without a matching audit row (same approver, same transaction)', NEW.game_slug
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "game_status_events_require_audit"
  AFTER INSERT ON "game_status_events"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gp_require_game_status_audit();
