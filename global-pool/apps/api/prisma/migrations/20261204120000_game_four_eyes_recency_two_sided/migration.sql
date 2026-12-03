-- Re-verification (API skeptic, nit): the recency proof of the two game four-eyes triggers (20261204090000, power#4) was ONE-SIDED — a decision
-- stamped in the FUTURE passed it. The window is now two-sided: decided_at must lie within 15 minutes of the transaction, before or after
-- (the same width as before: wide enough for any clock skew between the API host and the database). Still BEST-EFFORT, not a proof — a
-- fully tight check needs a decision-xid column or a guard that refuses touching a decided row (an open design item, docs/API.md).
-- Additive: CREATE OR REPLACE of the two functions; no table, trigger or data changes.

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
      AND ap.decided_at <= (transaction_timestamp() AT TIME ZONE 'UTC') + interval '15 minutes'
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
       AND ap.decided_at <= (transaction_timestamp() AT TIME ZONE 'UTC') + interval '15 minutes'
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'game_config_activations "%" v% was activated without an approved four-eyes request for exactly this version, decided by a different admin in the same transaction', NEW.game_slug, NEW.version
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
