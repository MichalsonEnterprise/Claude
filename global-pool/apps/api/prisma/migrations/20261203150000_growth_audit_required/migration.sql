-- fx10 (wave-3 verification, runner#13 / power#10 / security#12): the affiliate and marketing record tables can only be written
-- together with their audit row. Additive: new deferred constraint triggers and functions only — no column, row or applied
-- migration is touched.
--
-- Same pattern as system_settings / platform_incidents / game_config_activations (20261203090000 / 140000): a DEFERRED constraint
-- trigger checks at COMMIT that `audit_logs` holds a row with the expected action, the expected target, the expected actor and
-- the SAME transaction (the audit row's xmin is this transaction's id). The services already write the audit row in the same
-- transaction (that is application-level atomicity, proven by their e2e specs); a future writer that forgets the audit row now
-- fails at COMMIT instead of silently committing an unaudited record.
--
-- Scope, chosen so no normal write path can break: affiliate_admin_events (status moves), affiliate_fraud_notes (an admin's
-- note or decision; the rule engine's own "system" rows carry no admin and are not covered), marketing_comments, and the
-- in-app rows of marketing_dispatches (the delivery batch and its `marketing.dispatched` audit row are ONE transaction).
-- marketing_versions / marketing_items are deliberately NOT covered: several statements per decision touch them and the
-- database-guard specs write them directly. Honest limit, as for the other tables: whoever owns the tables can still disable
-- a trigger; the hash chain of audit_logs is what makes that tamper-EVIDENT.

CREATE OR REPLACE FUNCTION gp_require_affiliate_event_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM audit_logs a
    WHERE a.action IN ('affiliates.approve', 'affiliates.review', 'affiliates.suspend')
      AND a.target_type = 'affiliate'
      AND a.target_id = NEW.user_id::text
      AND a.actor_type::text = 'admin'
      AND a.actor_id = NEW.admin_id::text
      AND a.xmin::text = (txid_current() % 4294967296)::text
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'affiliate_admin_events for % was recorded without a matching audit row (same admin, same transaction)', NEW.user_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "affiliate_admin_events_require_audit"
  AFTER INSERT ON "affiliate_admin_events"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gp_require_affiliate_event_audit();

CREATE OR REPLACE FUNCTION gp_require_fraud_note_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  -- the rule engine's own rows (kind 'system', no admin) are written by the database, not by an admin action
  IF NEW.admin_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM audit_logs a
    WHERE a.action LIKE 'affiliates.fraud.%'
      AND a.target_type = 'affiliate_fraud_case'
      AND a.target_id = NEW.case_id::text
      AND a.actor_type::text = 'admin'
      AND a.actor_id = NEW.admin_id::text
      AND a.xmin::text = (txid_current() % 4294967296)::text
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'affiliate_fraud_notes for case % was recorded without a matching audit row (same admin, same transaction)', NEW.case_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "affiliate_fraud_notes_require_audit"
  AFTER INSERT ON "affiliate_fraud_notes"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gp_require_fraud_note_audit();

CREATE OR REPLACE FUNCTION gp_require_marketing_comment_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM audit_logs a
    WHERE a.action = 'marketing.commented'
      AND a.target_type = 'marketing_item'
      AND a.target_id = NEW.item_id::text
      AND a.actor_type::text = 'admin'
      AND a.actor_id = NEW.admin_id::text
      AND a.xmin::text = (txid_current() % 4294967296)::text
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'marketing_comments for item % was recorded without a matching audit row (same admin, same transaction)', NEW.item_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "marketing_comments_require_audit"
  AFTER INSERT ON "marketing_comments"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gp_require_marketing_comment_audit();

-- A delivery row can only be committed together with the `marketing.dispatched` audit row of its batch (system actor, same
-- item, same transaction). The completion marker (channel 'run_complete') is not a delivery and needs none.
CREATE OR REPLACE FUNCTION gp_require_marketing_dispatch_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  IF NEW.channel <> 'in_app' THEN
    RETURN NULL;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM audit_logs a
    WHERE a.action = 'marketing.dispatched'
      AND a.target_type = 'marketing_item'
      AND a.target_id = NEW.item_id::text
      AND a.actor_type::text = 'system'
      AND a.xmin::text = (txid_current() % 4294967296)::text
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'marketing_dispatches for item % was recorded without a matching audit row (same transaction)', NEW.item_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "marketing_dispatches_require_audit"
  AFTER INSERT ON "marketing_dispatches"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gp_require_marketing_dispatch_audit();
