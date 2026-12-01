-- referrals (PUB-11, USR-R1…R5): referral codes, invite-link clicks, sign-up attribution, fraud flags, per-round
-- commission accruals and payout REQUESTS. Additive only. Everything is DEMO credits: nothing here touches the USDT
-- ledger, wallet, pool or fee tables (the fee ledger is only READ to size a commission), a payout is only a request and
-- its execution stays disabled while REAL_MONEY_ENABLED=false.

-- AlterEnum: the step-up purpose of an affiliate payout request
ALTER TYPE "StepUpPurpose" ADD VALUE IF NOT EXISTS 'referral_payout';

-- AlterTable: attribution details on the existing referrals table (one row per invited player, UNIQUE referred_user_id)
ALTER TABLE "referrals"
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN "source" TEXT NOT NULL DEFAULT 'link',
  ADD COLUMN "channel" TEXT NOT NULL DEFAULT 'link',
  ADD COLUMN "signup_ip_hash" TEXT,
  ADD COLUMN "device_hash" TEXT,
  ADD COLUMN "is_demo" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "referral_codes" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "disabled_at" TIMESTAMP(3),
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "referral_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral_clicks" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "referrer_user_id" UUID NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'link',
    "device_hash" TEXT NOT NULL,
    "day_key" TEXT NOT NULL,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "referral_clicks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral_fraud_flags" (
    "id" UUID NOT NULL,
    "referral_id" UUID,
    "referrer_user_id" UUID NOT NULL,
    "referred_user_id" UUID NOT NULL,
    "rule" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "details" JSONB NOT NULL DEFAULT '{}',
    "reviewed_at" TIMESTAMP(3),
    "reviewed_by" UUID,
    "review_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "referral_fraud_flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral_commissions" (
    "id" UUID NOT NULL,
    "referral_id" UUID NOT NULL,
    "referrer_user_id" UUID NOT NULL,
    "referred_user_id" UUID NOT NULL,
    "round_id" UUID NOT NULL,
    "round_number" INTEGER NOT NULL,
    "entry_count" INTEGER NOT NULL,
    "fee_amount" DECIMAL(20,6) NOT NULL,
    "rate_bps" INTEGER NOT NULL,
    "amount" DECIMAL(20,6) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'accrued',
    "skip_reason" TEXT,
    "round_settled_at" TIMESTAMP(3) NOT NULL,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "referral_commissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral_payout_requests" (
    "id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "amount" DECIMAL(20,6) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'requested',
    "kyc_level_at_request" TEXT NOT NULL,
    "two_factor_method" TEXT NOT NULL,
    "terms_version" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "reason" TEXT,
    "decided_at" TIMESTAMP(3),
    "decided_by_admin_id" UUID,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "referral_payout_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- Read path of the accrual: an invited player's platform-fee rows per round (fee_ledger itself is only READ).
CREATE INDEX "fee_ledger_user_id_round_id_idx" ON "fee_ledger"("user_id", "round_id");
CREATE INDEX "referrals_referrer_user_id_signup_ip_hash_idx" ON "referrals"("referrer_user_id", "signup_ip_hash");
CREATE UNIQUE INDEX "referral_codes_user_id_key" ON "referral_codes"("user_id");
CREATE UNIQUE INDEX "referral_codes_code_key" ON "referral_codes"("code");
CREATE UNIQUE INDEX "referral_clicks_code_device_hash_day_key_key" ON "referral_clicks"("code", "device_hash", "day_key");
CREATE INDEX "referral_clicks_referrer_user_id_created_at_idx" ON "referral_clicks"("referrer_user_id", "created_at");
CREATE UNIQUE INDEX "referral_fraud_flags_referred_user_id_rule_key" ON "referral_fraud_flags"("referred_user_id", "rule");
CREATE INDEX "referral_fraud_flags_status_created_at_idx" ON "referral_fraud_flags"("status", "created_at");
CREATE INDEX "referral_fraud_flags_referrer_user_id_idx" ON "referral_fraud_flags"("referrer_user_id");
CREATE UNIQUE INDEX "referral_commissions_referral_id_round_id_key" ON "referral_commissions"("referral_id", "round_id");
CREATE INDEX "referral_commissions_referrer_user_id_round_settled_at_idx" ON "referral_commissions"("referrer_user_id", "round_settled_at");
CREATE INDEX "referral_commissions_referred_user_id_idx" ON "referral_commissions"("referred_user_id");
CREATE UNIQUE INDEX "referral_payout_requests_reference_key" ON "referral_payout_requests"("reference");
CREATE UNIQUE INDEX "referral_payout_requests_user_id_idempotency_key_key" ON "referral_payout_requests"("user_id", "idempotency_key");
CREATE INDEX "referral_payout_requests_user_id_created_at_idx" ON "referral_payout_requests"("user_id", "created_at");

-- At most ONE open payout request per player (requested / approved), enforced by the database, not just the API.
CREATE UNIQUE INDEX "referral_payout_requests_one_open" ON "referral_payout_requests"("user_id") WHERE "status" IN ('requested', 'approved');

-- AddForeignKey
ALTER TABLE "referral_codes" ADD CONSTRAINT "referral_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "referral_payout_requests" ADD CONSTRAINT "referral_payout_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sanity checks (a DEMO amount is never negative; a payout is positive; statuses are the published ones)
ALTER TABLE "referral_commissions" ADD CONSTRAINT "referral_commissions_amount_chk" CHECK ("amount" >= 0 AND "fee_amount" >= 0 AND "entry_count" >= 0);
ALTER TABLE "referral_commissions" ADD CONSTRAINT "referral_commissions_status_chk" CHECK ("status" IN ('accrued', 'skipped'));
ALTER TABLE "referral_payout_requests" ADD CONSTRAINT "referral_payout_requests_amount_chk" CHECK ("amount" > 0);
ALTER TABLE "referral_payout_requests" ADD CONSTRAINT "referral_payout_requests_status_chk" CHECK ("status" IN ('requested', 'approved', 'rejected', 'cancelled', 'paid'));
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_status_chk" CHECK ("status" IN ('active', 'under_review', 'void'));

-- Payout reference sequence (PO-1000, PO-1001, …; the DEMO seed uses PO-0xxx references, which never collide).
CREATE SEQUENCE "referral_payout_ref_seq" START WITH 1000 INCREMENT BY 1;

-- Append-only: an accrual and a click can never be edited or deleted (corrections would be new rows).
CREATE TRIGGER "referral_commissions_append_only" BEFORE UPDATE OR DELETE ON "referral_commissions"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();
CREATE TRIGGER "referral_commissions_no_truncate" BEFORE TRUNCATE ON "referral_commissions"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();
CREATE TRIGGER "referral_clicks_append_only" BEFORE UPDATE OR DELETE ON "referral_clicks"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();
CREATE TRIGGER "referral_clicks_no_truncate" BEFORE TRUNCATE ON "referral_clicks"
  FOR EACH STATEMENT EXECUTE FUNCTION gp_reject_truncate();

-- An attribution is final: who invited whom (and with which code) can never be re-assigned, and a referral row is never
-- deleted. Only the review outcome (status) and the KYC qualification time may change.
CREATE OR REPLACE FUNCTION gp_referral_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'referrals rows cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.referrer_user_id IS DISTINCT FROM OLD.referrer_user_id
     OR NEW.referred_user_id IS DISTINCT FROM OLD.referred_user_id
     OR NEW.code IS DISTINCT FROM OLD.code
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a referral attribution can never be re-assigned' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.qualified_at IS NOT NULL AND NEW.qualified_at IS DISTINCT FROM OLD.qualified_at THEN
    RAISE EXCEPTION 'a referral qualification time cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "referrals_guard" BEFORE UPDATE OR DELETE ON "referrals"
  FOR EACH ROW EXECUTE FUNCTION gp_referral_guard();

-- A fraud flag is evidence: what fired and on whom never changes, and a flag is never deleted; only the review fields do.
CREATE OR REPLACE FUNCTION gp_referral_flag_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'referral_fraud_flags rows cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.referral_id IS DISTINCT FROM OLD.referral_id
     OR NEW.referrer_user_id IS DISTINCT FROM OLD.referrer_user_id
     OR NEW.referred_user_id IS DISTINCT FROM OLD.referred_user_id
     OR NEW.rule IS DISTINCT FROM OLD.rule
     OR NEW.severity IS DISTINCT FROM OLD.severity
     OR NEW.details IS DISTINCT FROM OLD.details
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'referral_fraud_flags evidence is immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "referral_fraud_flags_guard" BEFORE UPDATE OR DELETE ON "referral_fraud_flags"
  FOR EACH ROW EXECUTE FUNCTION gp_referral_flag_guard();

-- A payout request is a record: who asked, how much and when never change, it is never deleted, and its status only
-- moves forward (requested → approved | rejected | cancelled, approved → paid | rejected). `paid` is unreachable from the
-- API while REAL_MONEY_ENABLED=false; the transition exists for the real-money build behind its own approval.
CREATE OR REPLACE FUNCTION gp_referral_payout_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'referral_payout_requests rows cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.reference IS DISTINCT FROM OLD.reference
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.kyc_level_at_request IS DISTINCT FROM OLD.kyc_level_at_request THEN
    RAISE EXCEPTION 'a payout request cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'requested' AND NEW.status IN ('approved', 'rejected', 'cancelled'))
    OR (OLD.status = 'approved' AND NEW.status IN ('paid', 'rejected'))
  ) THEN
    RAISE EXCEPTION 'payout request status % → % is not allowed', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "referral_payout_requests_guard" BEFORE UPDATE OR DELETE ON "referral_payout_requests"
  FOR EACH ROW EXECUTE FUNCTION gp_referral_payout_guard();
