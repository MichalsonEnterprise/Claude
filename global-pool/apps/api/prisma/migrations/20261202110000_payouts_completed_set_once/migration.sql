-- promo_tournaments.payouts_completed_at is SET ONCE (verify3 money#8). Additive: the function is replaced, the trigger
-- (promo_tournaments_guard, BEFORE UPDATE OR DELETE) is unchanged, and no applied migration is edited.
--
-- Migration 20261202100000 added the column that marks step 2 of the settlement ("every prize credited or deliberately held")
-- as done, but the guard did not cover it, so SQL could reset it to NULL (re-opening the distribution loop) or backdate it.
-- tournament.service markDistributed sets it exactly once: `SET payouts_completed_at = <now> WHERE status = 'settled' AND
-- payouts_completed_at IS NULL`. The rule here is the same as for settled_at: NULL -> a timestamp is allowed once, for a
-- SETTLED tournament; every other change (cleared, moved, set on a scheduled tournament) is rejected. The earlier checks of
-- the function (immutable window and prizes, no reopening, settled_at set once, no delete) are kept as they were.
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
  IF NEW.payouts_completed_at IS DISTINCT FROM OLD.payouts_completed_at
     AND NOT (OLD.payouts_completed_at IS NULL AND NEW.payouts_completed_at IS NOT NULL AND NEW.status = 'settled') THEN
    RAISE EXCEPTION 'promo_tournaments.payouts_completed_at is set once, when every prize is credited or held, and never changes'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
