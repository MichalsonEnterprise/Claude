-- CreateTable
CREATE TABLE "aml_case_notes" (
    "id" UUID NOT NULL,
    "alert_id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "admin_name" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aml_case_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sanctions_screenings" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_value" TEXT NOT NULL,
    "user_id" UUID,
    "user_label" TEXT,
    "provider" TEXT NOT NULL,
    "provider_live" BOOLEAN NOT NULL DEFAULT false,
    "list_name" TEXT,
    "list_version" TEXT,
    "matched_entry" TEXT,
    "basis" TEXT,
    "score" INTEGER,
    "outcome" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "decision_reason" TEXT,
    "decided_by_admin_id" UUID,
    "decided_at" TIMESTAMP(3),
    "requested_by_admin_id" UUID NOT NULL,
    "requested_by_name" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "is_demo" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sanctions_screenings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "aml_case_notes_alert_id_created_at_idx" ON "aml_case_notes"("alert_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sanctions_screenings_number_key" ON "sanctions_screenings"("number");

-- CreateIndex
CREATE UNIQUE INDEX "sanctions_screenings_idempotency_key_key" ON "sanctions_screenings"("idempotency_key");

-- CreateIndex
CREATE INDEX "sanctions_screenings_status_created_at_idx" ON "sanctions_screenings"("status", "created_at");

-- CreateIndex
CREATE INDEX "sanctions_screenings_user_id_idx" ON "sanctions_screenings"("user_id");

-- ── ADM-C3: case notes are append-only ──────────────────────────────────────────────────────────────────────────
CREATE TRIGGER "aml_case_notes_append_only" BEFORE UPDATE OR DELETE ON "aml_case_notes"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();
CREATE TRIGGER "aml_case_notes_no_truncate" BEFORE TRUNCATE ON "aml_case_notes"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();

-- ── ADM-S6 (round-2 finding privacy#3): a settings / incident row can NOT change without its audit row ───────────
-- Deferred constraint triggers: at COMMIT, every inserted / updated / deleted row of `system_settings` and
-- `platform_incidents` must have a matching hash-chained `audit_logs` row written in the SAME transaction (the audit
-- row's xmin is this transaction's xid). The service writes that row itself; a caller-supplied hook cannot replace it,
-- and a raw SQL / ORM write that skips the audit fails the commit.
CREATE OR REPLACE FUNCTION gp_require_setting_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  k text;
  v int;
  ok boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    k := OLD.key;
    v := NULL;
  ELSE
    k := NEW.key;
    v := NEW.version;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM audit_logs a
    WHERE a.target_type = 'system_setting'
      AND a.target_id = k
      AND a.action IN ('system.setting.updated', 'system.setting.removed')
      AND a.xmin::text = (txid_current() % 4294967296)::text
      AND (TG_OP = 'DELETE' OR (a.metadata ->> 'version')::int = v)
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'system_settings "%" changed without a matching audit row in the same transaction', k
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER "system_settings_require_audit"
  AFTER INSERT OR UPDATE OR DELETE ON "system_settings"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gp_require_setting_audit();

CREATE OR REPLACE FUNCTION gp_require_incident_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  i text;
  ok boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    i := OLD.id::text;
  ELSE
    i := NEW.id::text;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM audit_logs a
    WHERE a.target_type = 'platform_incident'
      AND a.target_id = i
      AND a.action IN ('platform.incident.created', 'platform.incident.updated', 'platform.incident.resolved', 'platform.incident.removed')
      AND a.xmin::text = (txid_current() % 4294967296)::text
  ) INTO ok;
  IF NOT ok THEN
    RAISE EXCEPTION 'platform_incidents "%" changed without a matching audit row in the same transaction', i
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER "platform_incidents_require_audit"
  AFTER INSERT OR UPDATE OR DELETE ON "platform_incidents"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gp_require_incident_audit();

-- ── RBAC (additive): `system.config.manage` — maintenance mode, status banners, incidents, API-setting proposals ──
-- Reason + fresh MFA on every use; maintenance mode and API-setting proposals also need a SECOND admin who holds it.
INSERT INTO "admin_permissions" ("id", "key", "description", "requires_reason", "requires_mfa", "four_eyes", "created_at", "updated_at")
SELECT gen_random_uuid(), 'system.config.manage', 'Manage system configuration', true, true, 'always', now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "admin_permissions" WHERE "key" = 'system.config.manage');

INSERT INTO "admin_role_permissions" ("role_id", "permission_id", "created_at", "updated_at")
SELECT r."id", p."id", now(), now()
FROM "admin_roles" r
JOIN "admin_permissions" p ON p."key" = 'system.config.manage'
WHERE r."key" IN ('super_admin', 'compliance')
ON CONFLICT DO NOTHING;
