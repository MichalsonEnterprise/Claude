-- vip (PUB-10, USR-V1…V4): VIP Club on DEMO credits only — status points from real settled DEMO game bets, levels derived
-- from the point ledger, level-up / weekly / monthly rewards granted as DEMO credits. Additive only: nothing here touches
-- the USDT ledger, wallet, pool or fee tables, and a DEMO credit can never be bought, withdrawn or converted.

-- CreateTable
CREATE TABLE "vip_point_entries" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "source_kind" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "game_slug" TEXT NOT NULL,
    "wagered" DECIMAL(20,6) NOT NULL,
    "points" INTEGER NOT NULL,
    "note" TEXT,
    "terms_version" TEXT NOT NULL,
    "earned_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vip_point_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vip_level_ups" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "level" INTEGER NOT NULL,
    "tier" "VipTier" NOT NULL,
    "points_at_reach" INTEGER NOT NULL,
    "reached_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vip_level_ups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vip_rewards" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "tier" "VipTier" NOT NULL,
    "level" INTEGER,
    "basis_points" INTEGER,
    "amount" DECIMAL(20,6) NOT NULL,
    "available_at" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3),
    "source" TEXT NOT NULL DEFAULT 'earned',
    "terms_version" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vip_rewards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vip_reward_claims" (
    "id" UUID NOT NULL,
    "reward_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "amount" DECIMAL(20,6) NOT NULL,
    "grant_key" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "claimed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vip_reward_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vip_point_entries_source_kind_source_id_key" ON "vip_point_entries"("source_kind", "source_id");
CREATE INDEX "vip_point_entries_user_id_earned_at_idx" ON "vip_point_entries"("user_id", "earned_at");
CREATE UNIQUE INDEX "vip_level_ups_user_id_level_key" ON "vip_level_ups"("user_id", "level");
CREATE INDEX "vip_level_ups_user_id_reached_at_idx" ON "vip_level_ups"("user_id", "reached_at");
CREATE UNIQUE INDEX "vip_rewards_user_id_kind_period_key_key" ON "vip_rewards"("user_id", "kind", "period_key");
CREATE INDEX "vip_rewards_user_id_available_at_idx" ON "vip_rewards"("user_id", "available_at");
CREATE UNIQUE INDEX "vip_reward_claims_reward_id_key" ON "vip_reward_claims"("reward_id");
CREATE UNIQUE INDEX "vip_reward_claims_grant_key_key" ON "vip_reward_claims"("grant_key");
CREATE UNIQUE INDEX "vip_reward_claims_user_id_idempotency_key_key" ON "vip_reward_claims"("user_id", "idempotency_key");
CREATE INDEX "vip_reward_claims_user_id_claimed_at_idx" ON "vip_reward_claims"("user_id", "claimed_at");

-- AddForeignKey
ALTER TABLE "vip_point_entries" ADD CONSTRAINT "vip_point_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vip_level_ups" ADD CONSTRAINT "vip_level_ups_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vip_rewards" ADD CONSTRAINT "vip_rewards_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vip_reward_claims" ADD CONSTRAINT "vip_reward_claims_reward_id_fkey" FOREIGN KEY ("reward_id") REFERENCES "vip_rewards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vip_reward_claims" ADD CONSTRAINT "vip_reward_claims_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Append-only: the point ledger, the level-up records, the rewards and their claims can never be edited — there is no admin
-- path and no SQL path (corrections would be new rows). Deleting a user cascades, as for every per-player table.
CREATE TRIGGER "vip_point_entries_no_update" BEFORE UPDATE ON "vip_point_entries"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();
CREATE TRIGGER "vip_level_ups_no_update" BEFORE UPDATE ON "vip_level_ups"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();
CREATE TRIGGER "vip_rewards_no_update" BEFORE UPDATE ON "vip_rewards"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();
CREATE TRIGGER "vip_reward_claims_no_update" BEFORE UPDATE ON "vip_reward_claims"
  FOR EACH ROW EXECUTE FUNCTION gp_reject_mutation();
