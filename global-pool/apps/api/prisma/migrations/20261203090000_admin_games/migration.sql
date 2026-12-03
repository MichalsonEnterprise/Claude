-- adm-games (ADM-G1…G7). Additive only: three append-only tables + RBAC rows. Nothing here touches the USDT ledger, wallet,
-- pool, fee or DEMO-credit tables, game results, seeds or crash rounds. There is no column or table that could hold an
-- outcome, a seed, an odds value, a house edge or a payout: a configuration version holds stake limits, an enabled flag and
-- switched-off regions only.

-- CreateTable
CREATE TABLE "game_config_versions" (
    "id" UUID NOT NULL,
    "game_slug" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "ref_number" SERIAL NOT NULL,
    "base_version" INTEGER NOT NULL,
    "settings" JSONB NOT NULL,
    "changes" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "reason_category" TEXT,
    "requested_by_admin_id" UUID NOT NULL,
    "requested_by_name" TEXT NOT NULL,
    "approval_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_config_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "game_config_activations" (
    "id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "game_slug" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "approved_by_admin_id" UUID NOT NULL,
    "approved_by_name" TEXT NOT NULL,
    "decision_reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_config_activations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "game_status_events" (
    "id" UUID NOT NULL,
    "game_slug" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3),
    "ref_number" SERIAL NOT NULL,
    "public_message" TEXT,
    "reason" TEXT NOT NULL,
    "requested_by_admin_id" UUID NOT NULL,
    "requested_by_name" TEXT NOT NULL,
    "approved_by_admin_id" UUID NOT NULL,
    "approved_by_name" TEXT NOT NULL,
    "approval_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_status_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "game_config_versions_ref_number_key" ON "game_config_versions"("ref_number");
CREATE UNIQUE INDEX "game_config_versions_approval_id_key" ON "game_config_versions"("approval_id");
CREATE UNIQUE INDEX "game_config_versions_game_slug_version_key" ON "game_config_versions"("game_slug", "version");
CREATE INDEX "game_config_versions_game_slug_created_at_idx" ON "game_config_versions"("game_slug", "created_at");
CREATE UNIQUE INDEX "game_config_activations_version_id_key" ON "game_config_activations"("version_id");
CREATE INDEX "game_config_activations_game_slug_version_idx" ON "game_config_activations"("game_slug", "version");
CREATE UNIQUE INDEX "game_status_events_ref_number_key" ON "game_status_events"("ref_number");
CREATE UNIQUE INDEX "game_status_events_approval_id_key" ON "game_status_events"("approval_id");
CREATE INDEX "game_status_events_game_slug_starts_at_idx" ON "game_status_events"("game_slug", "starts_at");

-- Shape guards (the app validates the same rules before it writes).
ALTER TABLE "game_config_versions" ADD CONSTRAINT "game_config_versions_version_check" CHECK ("version" >= 1 AND "base_version" >= 0 AND "base_version" < "version");
ALTER TABLE "game_status_events" ADD CONSTRAINT "game_status_events_state_check" CHECK ("state" IN ('live', 'paused', 'maintenance'));
ALTER TABLE "game_status_events" ADD CONSTRAINT "game_status_events_window_check" CHECK ("ends_at" IS NULL OR "ends_at" > "starts_at");

-- Append-only: a version, its activation and a status event are records. A correction is a new row (never an UPDATE or
-- DELETE), exactly like the ledger and the audit log. TRUNCATE is rejected too (the single, pre-existing test opt-in
-- gp.allow_truncate applies; nothing in the API ever sets it).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['game_config_versions', 'game_config_activations', 'game_status_events']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation()', t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate()', t || '_no_truncate', t);
  END LOOP;
END $$;

-- RBAC (already-seeded databases; a fresh seed takes the same from ROLE_PERMISSIONS / PERMISSION_POLICY):
--   · games.configure is dual-controlled: reason + MFA + a second admin (policy four_eyes = always);
--   · Compliance holds games.read + games.configure so it can be the second approver (Super Admin ↔ Compliance).
UPDATE "admin_permissions" SET "four_eyes" = 'always', "updated_at" = CURRENT_TIMESTAMP WHERE "key" = 'games.configure';

INSERT INTO "admin_role_permissions" ("role_id", "permission_id", "created_at", "updated_at")
SELECT r."id", p."id", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "admin_roles" r
JOIN "admin_permissions" p ON p."key" IN ('games.read', 'games.configure')
WHERE r."key" = 'compliance'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
