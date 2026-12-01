-- fx12 (wave-3 verification pass 2, power#3 / security#10 / power#10 / power#1): data catch-ups. ADDITIVE and IDEMPOTENT; no applied
-- migration is edited, no column or table is changed.

-- 1. aml.note and aml.screen follow aml.resolve (power#3 / security#10).
-- 20261203130000_admin_rbac_catchup granted the two split permissions to the role KEYS `compliance` and `super_admin`. A CUSTOM role
-- (made through the admin.role.permissions.change flow) that already held aml.resolve therefore lost case notes and sanctions
-- screenings the moment those routes began to require the new permissions. Grant them to EVERY role that holds aml.resolve.
-- (affiliates.release is NOT granted to affiliates.manage holders: it is deliberately narrower — Marketing keeps read + manage.)
INSERT INTO "admin_role_permissions" ("role_id", "permission_id", "created_at", "updated_at")
SELECT rp."role_id", np."id", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "admin_role_permissions" rp
JOIN "admin_permissions" held ON held."id" = rp."permission_id" AND held."key" = 'aml.resolve'
JOIN "admin_permissions" np ON np."key" IN ('aml.note', 'aml.screen')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

-- 2. The phantom permission `system.feature_flags.manage` guarded no route (power#10): the flag requests need system.config.manage.
-- Removing the row (and its grants) keeps the database equal to PERMISSIONS in @gp/shared.
DELETE FROM "admin_role_permissions"
WHERE "permission_id" IN (SELECT "id" FROM "admin_permissions" WHERE "key" = 'system.feature_flags.manage');
DELETE FROM "admin_permissions" WHERE "key" = 'system.feature_flags.manage';

-- 3. `games.enabled` is the catalogue's own flag again (power#1). Until now an approved configuration with `enabled: false` was
-- mirrored into it, which turned a "not offered" title into a 404 for the player's own history, seeds and open-round recovery. The
-- configuration in force is now the only source of "not offered" (a NEW stake answers 503 GAME_DISABLED, the lobby hides the tile),
-- so every title that ever had a configuration activation gets its catalogue flag back. The activation was the ONLY writer of
-- games.enabled, so this restores exactly the rows it switched off.
UPDATE "games" SET "enabled" = true, "updated_at" = CURRENT_TIMESTAMP
WHERE "enabled" = false AND "slug" IN (SELECT DISTINCT "game_slug" FROM "game_config_activations");
