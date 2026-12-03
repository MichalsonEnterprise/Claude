-- fx8 (wave-3 verification, power#1 / power#2 / security#2 / runner#2): RBAC catch-up for databases that were seeded BEFORE wave 3.
--
-- Why: the wave-3 migrations 20261203090000 / 110000 carry some RBAC rows, the growth migration 20261203120000 carries none, and the
-- shared matrix (`ROLE_PERMISSIONS` in @gp/shared/enums) changed in wave 3. A database that was seeded earlier (the shared dev
-- database, a hosted DEMO) therefore lacked grants a fresh seed gives (Compliance: affiliates.read / affiliates.manage ...).
-- This migration is ADDITIVE and IDEMPOTENT (ON CONFLICT DO NOTHING / WHERE NOT EXISTS); it never removes a grant and never edits
-- an applied migration. A fresh database gets the same rows from prisma/seed.ts (skipDuplicates) — test/rbac-catchup.e2e-spec.ts
-- proves that "migrate on a pre-wave-3 matrix" and "fresh seed" end on exactly ROLE_PERMISSIONS / PERMISSION_POLICY.
--
-- New permissions (each is a split of an existing one so the policy table and the routes agree):
--   · affiliates.release  reason + fresh MFA   dismiss a review-severity fraud case, approve / lift a suspended or under-review
--                                              affiliate. Compliance + Super Admin ONLY (Marketing keeps affiliates.read / manage).
--   · aml.note            reason (the note)    append-only case note        — held by exactly the roles that hold aml.resolve
--   · aml.screen          reason + fresh MFA   run ONE sanctions screening  — held by exactly the roles that hold aml.resolve
-- Policy label fix: system.config.manage is four-eyes only for maintenance mode / flags / API-setting proposals (banner messages,
-- web state and incidents are one admin: reason + MFA), so the matrix says 'flagged', not 'always'.

INSERT INTO "admin_permissions" ("id", "key", "description", "requires_reason", "requires_mfa", "four_eyes", "created_at", "updated_at")
SELECT gen_random_uuid(), v."key", v."description", v."requires_reason", v."requires_mfa", v."four_eyes", now(), now()
FROM (VALUES
  ('affiliates.release', 'Release affiliate holds and suspensions', true,  true,  'never'),
  ('aml.note',           'Add AML case notes',                      true,  false, 'never'),
  ('aml.screen',         'Run sanctions screenings',                true,  true,  'never')
) AS v("key", "description", "requires_reason", "requires_mfa", "four_eyes")
WHERE NOT EXISTS (SELECT 1 FROM "admin_permissions" p WHERE p."key" = v."key");

UPDATE "admin_permissions" SET "four_eyes" = 'flagged', "updated_at" = CURRENT_TIMESTAMP
WHERE "key" = 'system.config.manage' AND "four_eyes" <> 'flagged';

-- Super Admin holds every permission (ROLE_PERMISSIONS.super_admin = PERMISSIONS).
INSERT INTO "admin_role_permissions" ("role_id", "permission_id", "created_at", "updated_at")
SELECT r."id", p."id", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "admin_roles" r
CROSS JOIN "admin_permissions" p
WHERE r."key" = 'super_admin'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

-- Compliance: every grant wave 3 added to the matrix (games.* and system.config.manage have their own earlier migrations, repeated
-- here idempotently so one migration is enough on any database) plus the three new permissions.
INSERT INTO "admin_role_permissions" ("role_id", "permission_id", "created_at", "updated_at")
SELECT r."id", p."id", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "admin_roles" r
JOIN "admin_permissions" p ON p."key" IN (
  'games.read', 'games.configure', 'system.config.manage',
  'affiliates.read', 'affiliates.manage', 'affiliates.release',
  'aml.note', 'aml.screen'
)
WHERE r."key" = 'compliance'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
