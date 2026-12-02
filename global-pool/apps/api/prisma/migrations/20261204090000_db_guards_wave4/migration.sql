-- fx19 (wave-4 verification): database guards that were still missing.
-- ADDITIVE: new trigger functions and triggers, and two REPLACED trigger-function bodies (CREATE OR REPLACE); no column, row or applied
-- migration is touched.
--
-- WHAT THESE GUARDS ARE, HONESTLY (verify5 power#0): they GUARD AGAINST ORDINARY WRITES — the API, a script, a stray psql UPDATE / DELETE /
-- TRUNCATE — which now fail loudly (at the statement, or at COMMIT for the deferred ones). They are NOT a defence against the table
-- OWNER: the application role owns these tables and can ALTER TABLE ... DISABLE TRIGGER, or SET session_replication_role = replica,
-- and nothing in the database stops it. The hash chain of audit_logs does not "expose" that either (it recomputes audit rows only);
-- what exposes a row written without its approval or audit row is the reconciliation the S5 audit-chain check now runs (see
-- `AuditChainCheckService.reconcile`). The real fix is a separate migrator role that owns the tables, which stays an owner decision.
-- The headers of the earlier migrations (20261203140000 / 170000 / 180000 / 190000) say "the hash chain exposes a bypass" and are
-- history: they are NOT edited; docs/API.md and docs/DEV_CONVENTIONS.md carry the corrected statement.

-- ── 1. power#1: feature_flags had no TRUNCATE guard ──────────────────────────────────────────────────────────────────────
-- A missing flag row reads as the DEFAULT (ENABLED), so a TRUNCATE would silently re-enable everything a circuit breaker or the S6 switch
-- had switched off, with no audit row. Same opt-in as every sibling table: SET gp.allow_truncate = 'on' (nothing in the API sets it).
CREATE TRIGGER "feature_flags_no_truncate"
  BEFORE TRUNCATE ON "feature_flags"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();

-- ── 2. power#2: geo_rules (ADM-C5 restricted countries) had no guard at all ─────────────────────────────────────────────
-- An UPDATE of `status` to 'allowed' lifts a restriction; a TRUNCATE or DELETE removes the rules. The only writers are the approved
-- four-eyes change (`compliance.geo_rule.applied`, written by the APPROVING admin in the same transaction, upsert) and the DEMO seed
-- (`compliance.geo_rule.seeded`, the same shape, written by the seed with the seeded Super Admin as actor). So:
--   · INSERT / UPDATE need an audit row of this transaction by an existing ADMIN for this country whose metadata.after names the
--     value being written ('restricted' for status blocked, 'permitted' for allowed);
--   · DELETE is refused (a rule is lifted by an approved 'permit' change, which writes status 'allowed', never by a delete);
--   · TRUNCATE is refused (gp.allow_truncate opt-in as everywhere).
CREATE OR REPLACE FUNCTION gp_require_geo_rule_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM audit_logs a
    WHERE a.target_type = 'geo_rule'
      AND a.target_id = NEW.country_code::text
      AND a.action IN ('compliance.geo_rule.applied', 'compliance.geo_rule.seeded')
      AND a.actor_type::text = 'admin'
      AND a.xmin::text = (txid_current() % 4294967296)::text
      AND (a.metadata ->> 'after') = CASE WHEN NEW.status::text = 'blocked' THEN 'restricted' ELSE 'permitted' END
      AND EXISTS (SELECT 1 FROM admin_users u WHERE u.id::text = a.actor_id)
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'geo_rules "%" changed without a matching audit row (same transaction, an admin actor, the same value)', NEW.country_code
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "geo_rules_require_audit"
  AFTER INSERT OR UPDATE ON "geo_rules"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gp_require_geo_rule_audit();
CREATE TRIGGER "geo_rules_no_delete"
  BEFORE DELETE ON "geo_rules"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();
CREATE TRIGGER "geo_rules_no_truncate"
  BEFORE TRUNCATE ON "geo_rules"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();

-- ── 3. games#4: settled game history was protected only by the absence of routes ──────────────────────────────────────────
-- GAMES.md says "append-only"; only demo_credit_entries had the triggers. The engine's own transitions are the whole list:
--   game_results : INSERT (active, or settled for instant games); UPDATE while active (state / stake of a stateful round); ONE UPDATE
--                  active -> settled (payout, multiplier, outcome, settled_at). Nothing else, ever.
--   crash_rounds : betting -> running -> crashed; seed, crash_point and crashed_at are written WITH the crash (never before: no early
--                  reveal) and the round is then final.
--   crash_bets   : active -> cashed_out | lost, once.
--   crash_chains : next_index only grows, active only goes true -> false; the sealed terminal seed, commitment, salt, length never change.
-- Every other UPDATE, every DELETE and every TRUNCATE is refused. A DEMO seed that replaces its own legacy history rows
-- (prisma/seed-history-flips.ts) switches the guard off inside ONE transaction, like the test helpers do — an operator action, not a bypass.
CREATE OR REPLACE FUNCTION gp_game_result_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: DELETE on game_results is not allowed (a bet is a record)' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'settled' THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: a settled game result is final (UPDATE refused)' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.session_id IS DISTINCT FROM OLD.session_id
     OR NEW.nonce IS DISTINCT FROM OLD.nonce
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.game_id IS DISTINCT FROM OLD.game_id
     OR NEW.ref_number IS DISTINCT FROM OLD.ref_number
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.params IS DISTINCT FROM OLD.params
     OR NEW.rules_version IS DISTINCT FROM OLD.rules_version
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: the identity and the published inputs of a game result never change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'settled' THEN
    IF NEW.settled_at IS NULL THEN
      RAISE EXCEPTION 'GP_APPEND_ONLY: settling a game result sets settled_at' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.payout IS DISTINCT FROM OLD.payout
     OR NEW.multiplier IS DISTINCT FROM OLD.multiplier
     OR NEW.outcome IS DISTINCT FROM OLD.outcome
     OR NEW.settled_at IS NOT NULL THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: an open round carries no payout, multiplier or outcome until it is settled' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "game_results_guard"
  BEFORE UPDATE OR DELETE ON "game_results"
  FOR EACH ROW EXECUTE FUNCTION gp_game_result_guard();
CREATE TRIGGER "game_results_no_truncate"
  BEFORE TRUNCATE ON "game_results"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();

CREATE OR REPLACE FUNCTION gp_crash_round_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: DELETE on crash_rounds is not allowed (a round is a record)' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'crashed' THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: a crashed round is final (UPDATE refused)' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.number IS DISTINCT FROM OLD.number
     OR NEW.chain_id IS DISTINCT FROM OLD.chain_id
     OR NEW.chain_index IS DISTINCT FROM OLD.chain_index
     OR NEW.commitment IS DISTINCT FROM OLD.commitment
     OR NEW.betting_opens_at IS DISTINCT FROM OLD.betting_opens_at
     OR NEW.started_at IS DISTINCT FROM OLD.started_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: the commitment, number and timing of a crash round never change' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT (
       (OLD.status = 'betting' AND NEW.status IN ('betting', 'running', 'crashed'))
    OR (OLD.status = 'running' AND NEW.status IN ('running', 'crashed'))
  ) THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: crash round status % -> % is not allowed', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'crashed' THEN
    IF NEW.seed IS NULL OR NEW.crash_point IS NULL OR NEW.crashed_at IS NULL THEN
      RAISE EXCEPTION 'GP_APPEND_ONLY: a crashed round carries its revealed seed, crash point and time' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.seed IS NOT NULL OR NEW.crash_point IS NOT NULL OR NEW.crashed_at IS NOT NULL THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: the seed and the crash point are written only when the round crashes' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "crash_rounds_guard"
  BEFORE UPDATE OR DELETE ON "crash_rounds"
  FOR EACH ROW EXECUTE FUNCTION gp_crash_round_guard();
CREATE TRIGGER "crash_rounds_no_truncate"
  BEFORE TRUNCATE ON "crash_rounds"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();

CREATE OR REPLACE FUNCTION gp_crash_bet_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: DELETE on crash_bets is not allowed (a bet is a record)' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'active' THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: a crash bet in a final state is immutable (UPDATE refused)' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.round_id IS DISTINCT FROM OLD.round_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.ref_number IS DISTINCT FROM OLD.ref_number
     OR NEW.stake IS DISTINCT FROM OLD.stake
     OR NEW.auto_cash_out IS DISTINCT FROM OLD.auto_cash_out
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: the stake and the target of a crash bet never change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'active' THEN
    IF NEW.payout IS DISTINCT FROM OLD.payout OR NEW.cash_out_multiplier IS NOT NULL OR NEW.cash_out_kind IS NOT NULL OR NEW.cashed_out_at IS NOT NULL THEN
      RAISE EXCEPTION 'GP_APPEND_ONLY: an open crash bet carries no payout until it is cashed out or lost' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.status = 'lost' THEN
    IF NEW.payout <> 0 OR NEW.cash_out_multiplier IS NOT NULL OR NEW.cash_out_kind IS NOT NULL OR NEW.cashed_out_at IS NOT NULL THEN
      RAISE EXCEPTION 'GP_APPEND_ONLY: a lost crash bet pays nothing' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.cash_out_multiplier IS NULL OR NEW.cash_out_kind IS NULL OR NEW.cashed_out_at IS NULL OR NEW.payout < 0 THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: a cashed-out crash bet records its multiplier, kind and time' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "crash_bets_guard"
  BEFORE UPDATE OR DELETE ON "crash_bets"
  FOR EACH ROW EXECUTE FUNCTION gp_crash_bet_guard();
CREATE TRIGGER "crash_bets_no_truncate"
  BEFORE TRUNCATE ON "crash_bets"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();

CREATE OR REPLACE FUNCTION gp_crash_chain_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: DELETE on crash_chains is not allowed (a chain is a commitment)' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.length IS DISTINCT FROM OLD.length
     OR NEW.terminal_seed_enc IS DISTINCT FROM OLD.terminal_seed_enc
     OR NEW.commitment IS DISTINCT FROM OLD.commitment
     OR NEW.salt IS DISTINCT FROM OLD.salt
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: the commitment, salt and sealed seed of a crash chain never change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.next_index < OLD.next_index THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: a crash chain never goes back to an earlier round' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.active AND NOT OLD.active THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: a retired crash chain is never reactivated' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "crash_chains_guard"
  BEFORE UPDATE OR DELETE ON "crash_chains"
  FOR EACH ROW EXECUTE FUNCTION gp_crash_chain_guard();
CREATE TRIGGER "crash_chains_no_truncate"
  BEFORE TRUNCATE ON "crash_chains"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();

-- ── 4. power#4: "decided in THIS transaction" was proven by xmin only, which a later touch of a decided row re-stamps ──────
-- The admin_approvals guard allows touching a decided row (updated_at, a new payload key), which re-stamps its xmin, so an approved
-- approval of an EARLIER transaction could be re-used by a later one that touched it first. Both game four-eyes functions now ALSO
-- require decided_at to be recent (15 minutes: wide enough for any clock skew between the API host and the database, narrow enough that
-- a request approved yesterday cannot be re-used today). BEST-EFFORT, not a proof: a fully tight check needs a decision-xid column or a
-- guard that refuses touching a decided row — a design change that stays an open item (docs/API.md, "what is and is not enforced").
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
      AND ap.decided_at IS NOT NULL
      AND ap.decided_at >= (transaction_timestamp() AT TIME ZONE 'UTC') - interval '15 minutes'
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'game_status_events "%" was recorded without an approved four-eyes request decided by a different admin in the same transaction', NEW.game_slug
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;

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
       AND ap.decided_at IS NOT NULL
       AND ap.decided_at >= (transaction_timestamp() AT TIME ZONE 'UTC') - interval '15 minutes'
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'game_config_activations "%" v% was activated without an approved four-eyes request for exactly this version, decided by a different admin in the same transaction', NEW.game_slug, NEW.version
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
