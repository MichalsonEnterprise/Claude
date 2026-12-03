-- CreateTable
CREATE TABLE "affiliate_admin_states" (
    "user_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "reason" TEXT,
    "decided_by_admin_id" UUID,
    "decided_by_name" TEXT,
    "decided_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "affiliate_admin_states_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "affiliate_admin_events" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "from_status" TEXT NOT NULL,
    "to_status" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "admin_id" UUID NOT NULL,
    "admin_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "affiliate_admin_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "affiliate_fraud_cases" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "flag_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "decided_by_admin_id" UUID,
    "decided_by_name" TEXT,
    "decision_reason" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "affiliate_fraud_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "affiliate_fraud_notes" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "admin_id" UUID,
    "admin_name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'note',
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "affiliate_fraud_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing_items" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "created_by_admin_id" UUID NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "latest_version" INTEGER NOT NULL DEFAULT 1,
    "live_version" INTEGER,
    "retired_at" TIMESTAMP(3),
    "retired_by_admin_id" UUID,
    "retired_by_name" TEXT,
    "retired_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marketing_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing_versions" (
    "id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "content" JSONB NOT NULL,
    "change_note" TEXT NOT NULL,
    "author_admin_id" UUID NOT NULL,
    "author_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_at" TIMESTAMP(3),
    "submit_note" TEXT,
    "decided_at" TIMESTAMP(3),
    "decided_by_admin_id" UUID,
    "decided_by_name" TEXT,
    "decision_reason" TEXT,
    "checklist" JSONB,
    "findings" JSONB,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),

    CONSTRAINT "marketing_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing_comments" (
    "id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "admin_id" UUID NOT NULL,
    "admin_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketing_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing_dispatches" (
    "id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "user_id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "notification_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketing_dispatches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "affiliate_admin_states_status_idx" ON "affiliate_admin_states"("status");

-- CreateIndex
CREATE INDEX "affiliate_admin_events_user_id_created_at_idx" ON "affiliate_admin_events"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "affiliate_fraud_cases_number_key" ON "affiliate_fraud_cases"("number");

-- CreateIndex
CREATE UNIQUE INDEX "affiliate_fraud_cases_flag_id_key" ON "affiliate_fraud_cases"("flag_id");

-- CreateIndex
CREATE INDEX "affiliate_fraud_cases_status_created_at_idx" ON "affiliate_fraud_cases"("status", "created_at");

-- CreateIndex
CREATE INDEX "affiliate_fraud_notes_case_id_created_at_idx" ON "affiliate_fraud_notes"("case_id", "created_at");

-- CreateIndex
CREATE INDEX "marketing_items_kind_updated_at_idx" ON "marketing_items"("kind", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "marketing_items_kind_number_key" ON "marketing_items"("kind", "number");

-- CreateIndex
CREATE INDEX "marketing_versions_status_starts_at_idx" ON "marketing_versions"("status", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "marketing_versions_item_id_version_key" ON "marketing_versions"("item_id", "version");

-- CreateIndex
CREATE INDEX "marketing_comments_item_id_created_at_idx" ON "marketing_comments"("item_id", "created_at");

-- CreateIndex
CREATE INDEX "marketing_dispatches_item_id_version_idx" ON "marketing_dispatches"("item_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "marketing_dispatches_item_id_version_user_id_channel_key" ON "marketing_dispatches"("item_id", "version", "user_id", "channel");

-- AddForeignKey
ALTER TABLE "affiliate_fraud_notes" ADD CONSTRAINT "affiliate_fraud_notes_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "affiliate_fraud_cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing_versions" ADD CONSTRAINT "marketing_versions_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "marketing_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═══ Guards (admin growth: ADM-A1…A5, ADM-M1…M6) ═════════════════════════════════════════════════════════════════════

-- Status values and the one-way marketing workflow are enforced by the database as well as the API.
ALTER TABLE "affiliate_admin_states" ADD CONSTRAINT "affiliate_admin_states_status_chk" CHECK ("status" IN ('active', 'under_review', 'suspended'));
ALTER TABLE "affiliate_fraud_cases" ADD CONSTRAINT "affiliate_fraud_cases_status_chk" CHECK ("status" IN ('open', 'monitoring', 'escalated', 'dismissed', 'confirmed'));
ALTER TABLE "marketing_items" ADD CONSTRAINT "marketing_items_kind_chk" CHECK ("kind" IN ('banner', 'promotion', 'announcement', 'notification', 'referral_campaign', 'cms_page'));
ALTER TABLE "marketing_versions" ADD CONSTRAINT "marketing_versions_status_chk" CHECK ("status" IN ('draft', 'in_review', 'changes_requested', 'approved', 'superseded'));

-- Per-kind reference numbers: BN-0001, PR-0001, AN-0001, MK-0001, RC-0001, CMS-0001.
CREATE SEQUENCE "marketing_banner_seq" START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE "marketing_promotion_seq" START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE "marketing_announcement_seq" START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE "marketing_notification_seq" START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE "marketing_referral_campaign_seq" START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE "marketing_cms_page_seq" START WITH 1 INCREMENT BY 1;

-- A version is a record. Content, note, author and creation time never change once it left `draft`; status only moves
-- forward (draft → in_review → approved | changes_requested, approved → superseded); the AUTHOR can never approve their own
-- version (dual control is enforced here too, not only in the API); a version is never deleted.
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
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at) THEN
    RAISE EXCEPTION 'a submitted marketing version is immutable — save a new version' USING ERRCODE = 'check_violation';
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
CREATE TRIGGER "marketing_versions_guard" BEFORE UPDATE OR DELETE ON "marketing_versions"
  FOR EACH ROW EXECUTE FUNCTION gp_marketing_version_guard();

-- Items, fraud cases and affiliate states are never deleted.
CREATE TRIGGER "marketing_items_no_delete" BEFORE DELETE ON "marketing_items"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();
CREATE TRIGGER "affiliate_fraud_cases_no_delete" BEFORE DELETE ON "affiliate_fraud_cases"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();
CREATE TRIGGER "affiliate_admin_states_no_delete" BEFORE DELETE ON "affiliate_admin_states"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();

-- Append-only records.
CREATE TRIGGER "affiliate_admin_events_append_only" BEFORE UPDATE OR DELETE ON "affiliate_admin_events"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();
CREATE TRIGGER "affiliate_admin_events_no_truncate" BEFORE TRUNCATE ON "affiliate_admin_events"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();
CREATE TRIGGER "affiliate_fraud_notes_append_only" BEFORE UPDATE OR DELETE ON "affiliate_fraud_notes"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();
CREATE TRIGGER "affiliate_fraud_notes_no_truncate" BEFORE TRUNCATE ON "affiliate_fraud_notes"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();
CREATE TRIGGER "marketing_comments_append_only" BEFORE UPDATE OR DELETE ON "marketing_comments"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();
CREATE TRIGGER "marketing_comments_no_truncate" BEFORE TRUNCATE ON "marketing_comments"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();
CREATE TRIGGER "marketing_dispatches_append_only" BEFORE UPDATE OR DELETE ON "marketing_dispatches"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();
CREATE TRIGGER "marketing_dispatches_no_truncate" BEFORE TRUNCATE ON "marketing_dispatches"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();

-- ADM-A5: every referral fraud flag has exactly one review case, opened the moment the rule fires (no service has to remember
-- to open it, and listing cases has no side effects). Existing flags get their case here.
CREATE OR REPLACE FUNCTION gp_open_fraud_case() RETURNS trigger AS $$
BEGIN
  INSERT INTO affiliate_fraud_cases (id, flag_id, status, created_at, updated_at)
  VALUES (gen_random_uuid(), NEW.id, 'open', NEW.created_at, NEW.created_at)
  ON CONFLICT (flag_id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "referral_fraud_flags_open_case" AFTER INSERT ON "referral_fraud_flags"
  FOR EACH ROW EXECUTE FUNCTION gp_open_fraud_case();
INSERT INTO affiliate_fraud_cases (id, flag_id, status, created_at, updated_at)
SELECT gen_random_uuid(),
       f.id,
       CASE f.status WHEN 'cleared' THEN 'dismissed' WHEN 'confirmed' THEN 'confirmed' ELSE 'open' END,
       f.created_at,
       f.created_at
  FROM referral_fraud_flags f
ON CONFLICT (flag_id) DO NOTHING;
