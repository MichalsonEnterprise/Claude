-- fx16 (wave-3 verification pass 4): database guards that were still missing.
-- ADDITIVE: new trigger functions and deferred constraint triggers only; no column, row or applied migration is touched. As for every
-- guard in this programme the honest scope is TAMPER-EVIDENT, not tamper-proof: the application role owns the tables and could disable
-- a trigger; the hash chain of audit_logs is what exposes that. These triggers make every ordinary write path (the API, a script, a
-- stray psql INSERT / UPDATE) fail loudly at COMMIT instead of silently changing what is in force.

-- ── 1. power#2: four-eyes at DATABASE level for the game activation tables ─────────────────────────────────────────────────
-- Until now the only database condition on `game_config_activations` and `game_status_events` was an audit row of the same
-- transaction written by the approving admin (20261203140000). Nothing tied the row to an APPROVED request, required the approver to
-- differ from the requester, or checked that approval_id / version_id exist (the verifier inserted 55 status events with random
-- approval ids and one forged audit row). Now a row can only be committed together with the approval it claims:
--   · an admin_approvals row with status = 'approved' (the right action, target type and target = this game),
--   · decided_by_admin_id = the row's approved_by_admin_id, and decided_by <> requested_by (the second pair of eyes),
--   · the requester recorded on the row is the requester of the approval,
--   · decided IN THE SAME TRANSACTION (the approval row was written by this transaction: xmin check, same trick as the audit triggers),
--   · for an activation: the version it activates exists, belongs to this game and carries exactly this version number, and its
--     approval_id is that approval (the approval of THIS version, not another one).
-- Foreign keys are deliberately not added: these triggers check both references, the referenced tables are append-only (DELETE is
-- refused), and a foreign key would need back-relations on `admin_approvals` in schema.prisma for no extra guarantee.
-- (The settings of a version staying inside the engine's bounds is enforced by the engine on every bet; not repeated here.)
CREATE OR REPLACE FUNCTION gp_require_game_status_four_eyes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM admin_approvals ap
    WHERE ap.id = NEW.approval_id
      AND ap.action = 'games.status.change'
      AND ap.target_type = 'game_status'
      AND ap.target_id = NEW.game_slug
      AND ap.status = 'approved'
      AND ap.decided_by_admin_id IS NOT NULL
      AND ap.decided_by_admin_id = NEW.approved_by_admin_id
      AND ap.requested_by_admin_id = NEW.requested_by_admin_id
      AND ap.decided_by_admin_id <> ap.requested_by_admin_id
      AND ap.xmin::text = (txid_current() % 4294967296)::text
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'game_status_events "%" was recorded without an approved four-eyes request decided by a different admin in the same transaction', NEW.game_slug
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "game_status_events_require_four_eyes"
  AFTER INSERT ON "game_status_events"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gp_require_game_status_four_eyes();

CREATE OR REPLACE FUNCTION gp_require_game_config_four_eyes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1
      FROM game_config_versions v
      JOIN admin_approvals ap ON ap.id = v.approval_id
     WHERE v.id = NEW.version_id
       AND v.game_slug = NEW.game_slug
       AND v.version = NEW.version
       AND ap.action = 'games.config.change'
       AND ap.target_type = 'game_config'
       AND ap.target_id = NEW.game_slug
       AND ap.status = 'approved'
       AND ap.decided_by_admin_id IS NOT NULL
       AND ap.decided_by_admin_id = NEW.approved_by_admin_id
       AND ap.requested_by_admin_id = v.requested_by_admin_id
       AND ap.decided_by_admin_id <> ap.requested_by_admin_id
       AND ap.xmin::text = (txid_current() % 4294967296)::text
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'game_config_activations "%" v% was activated without an approved four-eyes request for exactly this version, decided by a different admin in the same transaction', NEW.game_slug, NEW.version
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "game_config_activations_require_four_eyes"
  AFTER INSERT ON "game_config_activations"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gp_require_game_config_four_eyes();

-- ── 2. power#4: feature_flags changes need an audit row of the same transaction ───────────────────────────────────────────
-- `system_settings`, `platform_incidents`, the games tables and the growth tables refuse a commit without a matching audit row;
-- `feature_flags` did not, although it holds games.simulation.enabled, deposits.enabled, withdrawals.enabled and
-- pool.entries.enabled (the circuit breaker). Both application writers already audit in the same transaction:
--   · system.flag.changed   (target_type system_flag, target_id = the key, metadata.to = the new value) — the S6 flag request;
--   · pool.circuit_breaker.applied (target_type feature_flag, target_id = the key, metadata.action = pause_new_entries |
--     resume_new_entries) — the dual-approved entries breaker.
-- An UPDATE or DELETE of any flag row needs one of them, by an existing ADMIN, in this transaction, and the audit row must describe
-- THIS value. An INSERT needs one only when it switches something OFF: a flag row that is enabled (the default of every flag) or the
-- informational, locked-off `real_money.enabled` is what the seed writes and changes nothing (a missing row reads as the default).
CREATE OR REPLACE FUNCTION gp_require_flag_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  k text;
  v boolean;
  ok boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    k := OLD.key;
    v := NULL;
  ELSE
    k := NEW.key;
    v := NEW.enabled;
  END IF;
  IF TG_OP = 'INSERT' AND (NEW.enabled OR NEW.key = 'real_money.enabled') THEN
    RETURN NULL;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM audit_logs a
    WHERE a.target_id = k
      AND a.actor_type::text = 'admin'
      AND a.xmin::text = (txid_current() % 4294967296)::text
      AND EXISTS (SELECT 1 FROM admin_users u WHERE u.id::text = a.actor_id)
      AND (
        (a.action = 'system.flag.changed' AND a.target_type = 'system_flag'
           AND (v IS NULL OR (a.metadata ->> 'to') IS NOT DISTINCT FROM v::text))
        OR
        (a.action = 'pool.circuit_breaker.applied' AND a.target_type = 'feature_flag'
           AND (v IS NULL OR (a.metadata ->> 'action' = 'resume_new_entries') = v))
      )
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'feature_flags "%" changed without a matching audit row (same transaction, an admin actor, the same value)', k
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "feature_flags_require_audit"
  AFTER INSERT OR UPDATE OR DELETE ON "feature_flags"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gp_require_flag_audit();
