-- Append-only enforcement (verify2 money#3): the docs and comments call these tables append-only, but the earlier
-- migrations blocked only UPDATE (promo_claims, vip_*, demo_credit_entries), left TRUNCATE open on tables that guard
-- DELETE, and gave promo_bonus_grants / referral_codes / promo_tournaments.settled_at no guard at all.
--
-- Pattern = the one the ledger and referral_commissions already use:
--   * gp_reject_mutation()  BEFORE ... FOR EACH ROW      -> UPDATE / DELETE always rejected (GP_APPEND_ONLY, check_violation)
--   * gp_reject_truncate()  BEFORE TRUNCATE FOR EACH STATEMENT -> rejected unless the session sets gp.allow_truncate = 'on'
--     (the one explicit, pre-existing opt-in the test resets use; nothing in the API or the seeds ever sets it).
-- There is no new bypass. Deleting a PLAYER row no longer cascades into these tables: an erasure request is an anonymisation of
-- the users row (handle / e-mail cleared), never a DELETE, exactly as for the money tables (ON DELETE RESTRICT).
--
-- Nothing here changes a row or a column; it only adds triggers and replaces two trigger FUNCTION bodies.

-- 1. Append-only tables that already reject UPDATE: also reject DELETE and TRUNCATE.
--    (code reads them: promo_claims, vip_point_entries, vip_level_ups, vip_rewards, vip_reward_claims, demo_credit_entries
--     are only ever INSERTed - a correction is a new row)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'promo_claims', 'vip_point_entries', 'vip_level_ups', 'vip_rewards', 'vip_reward_claims', 'demo_credit_entries'
  ]
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation()', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate()', t || '_no_truncate', t);
  END LOOP;
END $$;

-- 2. Tables whose row guard already rejects DELETE (and the forbidden UPDATEs) but which could still be emptied by TRUNCATE.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'promo_tournaments', 'promo_tournament_results', 'referrals', 'referral_fraud_flags', 'referral_payout_requests'
  ]
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate()', t || '_no_truncate', t);
  END LOOP;
END $$;

-- 3. promo_bonus_grants: the terms a player accepted can never change, a grant is never deleted, and its status moves one
--    way only (active -> completed | forfeited | expired). The only columns the code writes when it closes a grant are
--    status, closed_at, wagered_at_close and released_amount (welcome.service: release / expire / forfeit).
--    A closed grant is final. A release is exactly the bonus (completed) or nothing (forfeited / expired).
CREATE OR REPLACE FUNCTION gp_promo_grant_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: DELETE on % is not allowed (a bonus grant is a record)', TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.offer_key IS DISTINCT FROM OLD.offer_key
     OR NEW.terms_version IS DISTINCT FROM OLD.terms_version
     OR NEW.consent_text IS DISTINCT FROM OLD.consent_text
     OR NEW.consent_at IS DISTINCT FROM OLD.consent_at
     OR NEW.bonus_amount IS DISTINCT FROM OLD.bonus_amount
     OR NEW.wagering_required IS DISTINCT FROM OLD.wagering_required
     OR NEW.max_bet IS DISTINCT FROM OLD.max_bet
     OR NEW.credited_at IS DISTINCT FROM OLD.credited_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: the terms of a bonus grant (amounts, wagering, max bet, consent, dates) are immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'active' THEN
    -- closed grants are final: nothing may change, not even to the same values in a different shape
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.closed_at IS DISTINCT FROM OLD.closed_at
       OR NEW.wagered_at_close IS DISTINCT FROM OLD.wagered_at_close
       OR NEW.released_amount IS DISTINCT FROM OLD.released_amount THEN
      RAISE EXCEPTION 'GP_APPEND_ONLY: a % bonus grant is final and cannot be changed', OLD.status
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- OLD.status = 'active'
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status NOT IN ('completed', 'forfeited', 'expired') THEN
      RAISE EXCEPTION 'GP_APPEND_ONLY: bonus grant status active -> % is not allowed', NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.closed_at IS NULL THEN
      RAISE EXCEPTION 'GP_APPEND_ONLY: closing a bonus grant needs its closing time' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'completed' AND NEW.released_amount IS DISTINCT FROM OLD.bonus_amount THEN
      RAISE EXCEPTION 'GP_APPEND_ONLY: a completed bonus grant releases exactly the bonus amount'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'completed' AND NEW.released_amount IS DISTINCT FROM OLD.released_amount THEN
      RAISE EXCEPTION 'GP_APPEND_ONLY: a forfeited or expired bonus grant releases nothing'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.closed_at IS DISTINCT FROM OLD.closed_at
     OR NEW.wagered_at_close IS DISTINCT FROM OLD.wagered_at_close
     OR NEW.released_amount IS DISTINCT FROM OLD.released_amount THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: an active bonus grant can only be closed, not edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "promo_bonus_grants_guard" BEFORE UPDATE OR DELETE ON "promo_bonus_grants"
  FOR EACH ROW EXECUTE FUNCTION gp_promo_grant_guard();
CREATE TRIGGER "promo_bonus_grants_no_truncate" BEFORE TRUNCATE ON "promo_bonus_grants"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();

-- 4. promo_tournaments.settled_at: set exactly once, together with the move to 'settled' (tournament.service settle:
--    `SET status = 'settled', settled_at = now WHERE status = 'scheduled'`), never changed or cleared afterwards.
--    The previous guard function body is kept and extended (the trigger itself is unchanged).
CREATE OR REPLACE FUNCTION gp_promo_tournament_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'promo_tournaments rows cannot be deleted';
  END IF;
  IF NEW.slug IS DISTINCT FROM OLD.slug
     OR NEW.game_slug IS DISTINCT FROM OLD.game_slug
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.prize_pool IS DISTINCT FROM OLD.prize_pool
     OR NEW.tiers IS DISTINCT FROM OLD.tiers
     OR NEW.top_paid IS DISTINCT FROM OLD.top_paid THEN
    RAISE EXCEPTION 'promo_tournaments window and prizes are immutable';
  END IF;
  IF OLD.status = 'settled' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'a settled tournament cannot be reopened';
  END IF;
  IF NEW.settled_at IS DISTINCT FROM OLD.settled_at
     AND NOT (OLD.settled_at IS NULL AND NEW.settled_at IS NOT NULL AND NEW.status = 'settled') THEN
    RAISE EXCEPTION 'promo_tournaments.settled_at is set once, when the tournament settles, and never changes'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 5. referral_codes: "never changed, never re-issued". A code can be disabled (disabled_at NULL -> time, once); nothing
--    else about it changes, it is never deleted and never re-assigned to another player.
CREATE OR REPLACE FUNCTION gp_referral_code_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: DELETE on % is not allowed (a referral code is never re-issued)', TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.code IS DISTINCT FROM OLD.code
     OR NEW.is_demo IS DISTINCT FROM OLD.is_demo
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: a referral code (owner, value) is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.disabled_at IS DISTINCT FROM OLD.disabled_at AND NOT (OLD.disabled_at IS NULL AND NEW.disabled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'GP_APPEND_ONLY: a disabled referral code stays disabled' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "referral_codes_guard" BEFORE UPDATE OR DELETE ON "referral_codes"
  FOR EACH ROW EXECUTE FUNCTION gp_referral_code_guard();
CREATE TRIGGER "referral_codes_no_truncate" BEFORE TRUNCATE ON "referral_codes"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();
