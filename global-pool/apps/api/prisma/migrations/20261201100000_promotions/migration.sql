-- promotions (PROMO-01…05): DEMO-credit rewards only — daily rewards, missions, rakeback, cashback, weekly
-- tournament, welcome-offer bonus balance. Additive only: nothing here touches the USDT ledger, wallet, pool or fee
-- tables, and a DEMO credit can never be bought, withdrawn or converted.

-- AlterEnum: a DEMO credit grant (promotions) is its own entry kind — it is never counted as a payout of play.
ALTER TYPE "DemoCreditEntryKind" ADD VALUE IF NOT EXISTS 'grant';

-- AlterTable: idempotency key of a grant (a grant can never be booked twice)
ALTER TABLE "demo_credit_entries" ADD COLUMN     "grant_key" TEXT;

-- CreateTable
CREATE TABLE "promo_claims" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "claim_key" TEXT NOT NULL,
    "amount" DECIMAL(20,6) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'DEMO',
    "period_key" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promo_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promo_bonus_grants" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "offer_key" TEXT NOT NULL,
    "terms_version" TEXT NOT NULL,
    "consent_text" TEXT NOT NULL,
    "consent_at" TIMESTAMP(3) NOT NULL,
    "bonus_amount" DECIMAL(20,6) NOT NULL,
    "wagering_required" DECIMAL(20,6) NOT NULL,
    "max_bet" DECIMAL(20,6) NOT NULL,
    "status" TEXT NOT NULL,
    "credited_at" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "closed_at" TIMESTAMP(3),
    "wagered_at_close" DECIMAL(20,6),
    "released_amount" DECIMAL(20,6) NOT NULL DEFAULT 0,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promo_bonus_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promo_preferences" (
    "user_id" UUID NOT NULL,
    "leaderboard_public" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "promo_preferences_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "promo_tournaments" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "game_slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "prize_pool" DECIMAL(20,6) NOT NULL,
    "tiers" JSONB NOT NULL,
    "top_paid" INTEGER NOT NULL,
    "terms_version" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "settled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promo_tournaments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promo_tournament_results" (
    "id" UUID NOT NULL,
    "tournament_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "rank" INTEGER NOT NULL,
    "points" INTEGER NOT NULL,
    "reached_at" TIMESTAMP(3) NOT NULL,
    "prize" DECIMAL(20,6) NOT NULL,
    "paid_at" TIMESTAMP(3),
    "claim_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promo_tournament_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "demo_credit_entries_grant_key_key" ON "demo_credit_entries"("grant_key");
CREATE UNIQUE INDEX "promo_claims_claim_key_key" ON "promo_claims"("claim_key");
CREATE INDEX "promo_claims_user_id_kind_created_at_idx" ON "promo_claims"("user_id", "kind", "created_at");
CREATE UNIQUE INDEX "promo_claims_user_id_idempotency_key_key" ON "promo_claims"("user_id", "idempotency_key");
CREATE UNIQUE INDEX "promo_bonus_grants_user_id_offer_key_key" ON "promo_bonus_grants"("user_id", "offer_key");
CREATE UNIQUE INDEX "promo_bonus_grants_user_id_idempotency_key_key" ON "promo_bonus_grants"("user_id", "idempotency_key");
CREATE INDEX "promo_bonus_grants_status_expires_at_idx" ON "promo_bonus_grants"("status", "expires_at");
CREATE UNIQUE INDEX "promo_tournaments_slug_starts_at_key" ON "promo_tournaments"("slug", "starts_at");
CREATE INDEX "promo_tournaments_status_ends_at_idx" ON "promo_tournaments"("status", "ends_at");
CREATE UNIQUE INDEX "promo_tournament_results_tournament_id_user_id_key" ON "promo_tournament_results"("tournament_id", "user_id");
CREATE INDEX "promo_tournament_results_user_id_idx" ON "promo_tournament_results"("user_id");

-- AddForeignKey
ALTER TABLE "promo_claims" ADD CONSTRAINT "promo_claims_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "promo_bonus_grants" ADD CONSTRAINT "promo_bonus_grants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "promo_preferences" ADD CONSTRAINT "promo_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "promo_tournament_results" ADD CONSTRAINT "promo_tournament_results_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "promo_tournaments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Append-only: a payout record can never be edited (corrections would be new rows); same as demo_credit_entries.
CREATE TRIGGER "promo_claims_no_update" BEFORE UPDATE ON "promo_claims"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();

-- A settled tournament result is final: rank, points, tie-break time and prize can never change (no admin path, no
-- SQL path). Only the payment marker (paid_at / claim_id) may be set once.
CREATE OR REPLACE FUNCTION gp_promo_result_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'promo_tournament_results rows cannot be deleted';
  END IF;
  IF NEW.tournament_id IS DISTINCT FROM OLD.tournament_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.rank IS DISTINCT FROM OLD.rank
     OR NEW.points IS DISTINCT FROM OLD.points
     OR NEW.reached_at IS DISTINCT FROM OLD.reached_at
     OR NEW.prize IS DISTINCT FROM OLD.prize THEN
    RAISE EXCEPTION 'promo_tournament_results ranking and prizes are immutable';
  END IF;
  IF OLD.paid_at IS NOT NULL AND (NEW.paid_at IS DISTINCT FROM OLD.paid_at OR NEW.claim_id IS DISTINCT FROM OLD.claim_id) THEN
    RAISE EXCEPTION 'a paid tournament prize cannot be changed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "promo_tournament_results_guard" BEFORE UPDATE OR DELETE ON "promo_tournament_results"
  FOR EACH ROW EXECUTE FUNCTION gp_promo_result_guard();

-- A settled tournament's prize table and window never change either.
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
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "promo_tournaments_guard" BEFORE UPDATE OR DELETE ON "promo_tournaments"
  FOR EACH ROW EXECUTE FUNCTION gp_promo_tournament_guard();
