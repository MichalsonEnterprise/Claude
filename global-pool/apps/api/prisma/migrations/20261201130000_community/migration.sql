-- community boards (PUB-05 Winners Hall, PUB-06 Leaderboard). Additive only: one opt-in table. Nothing here touches the
-- USDT ledger, wallet, pool, fee or DEMO-credit tables; the boards read settled results and never change them.

-- CreateTable
CREATE TABLE "community_preferences" (
    "user_id" UUID NOT NULL,
    "show_on_public_boards" BOOLEAN NOT NULL DEFAULT false,
    "name_style" TEXT NOT NULL DEFAULT 'masked',
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "community_preferences_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE INDEX "community_preferences_show_on_public_boards_idx" ON "community_preferences"("show_on_public_boards");

-- AddForeignKey
ALTER TABLE "community_preferences" ADD CONSTRAINT "community_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A name style is one of the two published options (the app validates it too).
ALTER TABLE "community_preferences" ADD CONSTRAINT "community_preferences_name_style_check" CHECK ("name_style" IN ('masked', 'handle'));
