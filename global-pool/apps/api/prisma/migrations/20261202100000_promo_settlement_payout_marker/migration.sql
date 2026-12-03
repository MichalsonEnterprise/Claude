-- promotions: crash-safe tournament prize distribution (additive).
--
-- The weekly settlement used to freeze the ranking AND credit every prize in ONE transaction, so it held the global
-- audit-chain advisory lock while it took the per-player locks of ranks 2..20 — the opposite order of every claim
-- (player lock -> account row -> audit lock), which deadlocked (40P01) against a top-20 winner's claim. The settlement is
-- now two steps: (1) one short transaction freezes the ranking (compare-and-set on the status, bulk insert of the result
-- rows, ONE audit row, no per-player lock), (2) every prize is credited in its OWN short per-player transaction with the
-- same lock order as a claim. `payouts_completed_at` marks step 2 as done (every prize credited or deliberately held),
-- so a crash or a transient error between the two steps is retried by the job instead of leaving prizes undistributed.
ALTER TABLE "promo_tournaments" ADD COLUMN "payouts_completed_at" TIMESTAMP(3);

-- Tournaments settled before this change paid (or held) every prize inside the settlement transaction itself.
UPDATE "promo_tournaments" SET "payouts_completed_at" = "settled_at"
 WHERE "status" = 'settled' AND "payouts_completed_at" IS NULL;

-- The public board reads only the top of a frozen ranking (ORDER BY rank LIMIT 20): keep that cheap for thousands of rows.
CREATE INDEX "promo_tournament_results_tournament_id_rank_idx" ON "promo_tournament_results"("tournament_id", "rank");
