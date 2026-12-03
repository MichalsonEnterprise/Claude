/**
 * fx8 (power#1 / power#2 / runner#2): migration 20261203130000_admin_rbac_catchup.
 *
 * A database that was seeded BEFORE wave 3 lacked grants a fresh seed gives (Compliance could not read the affiliate screens, the
 * wave-3 growth migration carried no RBAC rows at all) and the three new permissions (`affiliates.release`, `aml.note`,
 * `aml.screen`). This spec proves the end state: after the catch-up migration runs on a pre-wave-3 matrix, the role →
 * permission matrix of the database equals `ROLE_PERMISSIONS` and the policy columns equal `PERMISSION_POLICY` — exactly what a
 * fresh seed (`ensureRbac` here, `prisma/seed.ts` in a deployment) produces — and running it again changes nothing.
 *
 * fx12 (runner#12): the "pre-wave-3 matrix" used to be emulated by deleting exactly the grants the migration restores, which made
 * the test circular (it could never show a missing catch-up for any OTHER role). It is now BUILT from the real thing:
 * `fixtures/role-permissions-662b583.json` is `ROLE_PERMISSIONS` / `PERMISSIONS` / `PERMISSION_POLICY` of
 * `git show 662b583:global-pool/packages/shared/src/enums.ts` (the last commit before wave 3), plus the grants the two wave-3
 * migrations that ran BEFORE the catch-up gave (090000: Compliance games.read + games.configure; 110000: system.config.manage to
 * Super Admin and Compliance). A role that wave 3 gave a grant the migrations forgot would fail here.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { ADMIN_ROLES, PERMISSIONS, PERMISSION_POLICY, ROLE_PERMISSIONS } from '@gp/shared/enums';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApp, ensureGameRow, ensureRbac, type TestApp } from './helpers';

let t: TestApp;
const apiRoot = resolve(__dirname, '..');
const readMigration = (dir: string) => readFileSync(resolve(apiRoot, 'prisma/migrations', dir, 'migration.sql'), 'utf8');
const CATCH_UP = readMigration('20261203130000_admin_rbac_catchup');
const CLEANUP = readMigration('20261203160000_rbac_games_cleanup');
/** The role → permission matrix and policy of the last commit before wave 3 (generated from git, checked in). */
const PRE_WAVE3 = JSON.parse(readFileSync(resolve(__dirname, 'fixtures/role-permissions-662b583.json'), 'utf8')) as {
  permissions: string[];
  roles: Record<string, string[]>;
};
/** Grants the wave-3 migrations that ran BEFORE 20261203130000 give to an already-seeded database. */
const EARLIER_WAVE3_MIGRATION_GRANTS: Record<string, string[]> = {
  compliance: ['games.read', 'games.configure', 'system.config.manage'],
  super_admin: ['system.config.manage'],
};

/** Permissions the wave-3 catch-up creates (a pre-wave-3 database has no row for them). */
const NEW_PERMISSIONS = ['affiliates.release', 'aml.note', 'aml.screen'];

beforeAll(async () => {
  t = await createTestApp();
  await ensureRbac(t.prisma);
}, 120_000);
afterAll(async () => {
  await ensureRbac(t.prisma); // leave the shared test database with the full matrix whatever happened
  await t?.close();
});

function runSql(sql: string, what = 'catch-up migration') {
  const res = spawnSync(
    process.execPath,
    ['scripts/prisma.mjs', 'db', 'execute', '--stdin', '--schema', 'prisma/schema.prisma', '--test-db'],
    { cwd: apiRoot, env: { ...process.env, GP_USE_TEST_DB: '1' }, encoding: 'utf8', input: sql },
  );
  if (res.status !== 0) throw new Error(`${what} failed:\n${res.stdout}\n${res.stderr}`);
}
const runMigration = () => {
  runSql(CATCH_UP);
  runSql(CLEANUP, 'cleanup migration');
};

/** Put the built-in roles on exactly the matrix a database seeded at 662b583 had (+ what wave-3 migrations 090000 / 110000 added). */
async function emulatePreWave3() {
  const builtIn = await t.prisma.adminRole.findMany({ where: { key: { in: [...ADMIN_ROLES] } } });
  await t.prisma.adminRolePermission.deleteMany({ where: { roleId: { in: builtIn.map((r) => r.id) } } });
  await t.prisma.adminPermission.deleteMany({ where: { key: { in: NEW_PERMISSIONS } } });
  await t.prisma.adminPermission.updateMany({ where: { key: 'system.config.manage' }, data: { fourEyes: 'always' } });
  const perms = await t.prisma.adminPermission.findMany();
  const idOf = new Map(perms.map((p) => [p.key, p.id]));
  for (const role of builtIn) {
    const keys = new Set([...(PRE_WAVE3.roles[role.key] ?? []), ...(EARLIER_WAVE3_MIGRATION_GRANTS[role.key] ?? [])]);
    const data = [...keys].filter((k) => idOf.has(k)).map((k) => ({ roleId: role.id, permissionId: idOf.get(k)! }));
    await t.prisma.adminRolePermission.createMany({ data, skipDuplicates: true });
  }
}

async function dbMatrix() {
  const rows = await t.prisma.adminRolePermission.findMany({
    where: { role: { key: { in: [...ADMIN_ROLES] } } },
    select: { role: { select: { key: true } }, permission: { select: { key: true } } },
  });
  const out: Record<string, string[]> = Object.fromEntries(ADMIN_ROLES.map((r) => [r, []]));
  for (const r of rows) out[r.role.key]!.push(r.permission.key);
  for (const k of Object.keys(out)) out[k]!.sort();
  return out;
}
const expected = () =>
  Object.fromEntries(ADMIN_ROLES.map((r) => [r, [...ROLE_PERMISSIONS[r]].sort()])) as Record<string, string[]>;

async function dbPolicies() {
  const rows = await t.prisma.adminPermission.findMany({ where: { key: { in: [...PERMISSIONS] } } });
  return Object.fromEntries(rows.map((r) => [r.key, { requiresReason: r.requiresReason, requiresMfa: r.requiresMfa, fourEyes: r.fourEyes }]));
}

describe('RBAC catch-up migration', () => {
  it('a fresh matrix (migrations + seed) equals ROLE_PERMISSIONS and PERMISSION_POLICY', async () => {
    expect(await dbMatrix()).toEqual(expected());
    const policies = await dbPolicies();
    for (const key of PERMISSIONS) expect(policies[key], key).toEqual(PERMISSION_POLICY[key]);
  });

  it('on a database seeded at 662b583 (the real pre-wave-3 matrix) the catch-up reaches exactly ROLE_PERMISSIONS, for EVERY role', async () => {
    // 1. the pre-wave-3 database, built from the checked-in 662b583 matrix — NOT from "the fresh seed minus what the migration restores"
    await emulatePreWave3();
    const before = await dbMatrix();
    expect(before.compliance).not.toContain('affiliates.read'); // the finding: Compliance could not read the affiliate screens
    expect(before.compliance).not.toContain('affiliates.manage');
    expect(await t.prisma.adminPermission.count({ where: { key: { in: NEW_PERMISSIONS } } })).toBe(0);
    expect(before).not.toEqual(expected());
    // the old matrix really differs from today's for the roles the catch-up is about (and only those)
    const changed = ADMIN_ROLES.filter((r) => JSON.stringify(before[r]) !== JSON.stringify(expected()[r]));
    expect([...changed].sort()).toEqual(['compliance', 'super_admin']);
    for (const role of ['finance', 'support', 'marketing', 'read_only']) {
      // an old role that wave 3 never touched is already at today's matrix (minus the permission wave 3 removed again)
      expect(before[role], role).toEqual(expected()[role]);
    }

    // 2. the catch-up migrations
    runMigration();
    expect(await dbMatrix()).toEqual(expected());
    const policies = await dbPolicies();
    for (const key of PERMISSIONS) expect(policies[key], key).toEqual(PERMISSION_POLICY[key]);
    expect(policies['system.config.manage']!.fourEyes).toBe('flagged');
    // Marketing keeps read + manage and gains nothing; the release permission is Compliance + Super Admin only
    const m = await dbMatrix();
    expect(m.marketing).toEqual(expect.arrayContaining(['affiliates.read', 'affiliates.manage']));
    expect(m.marketing).not.toContain('affiliates.release');
    expect(m.finance).not.toContain('affiliates.release');
    expect(m.support).not.toContain('aml.note');

    // 3. idempotent
    const rowsBefore = await t.prisma.adminRolePermission.count();
    runMigration();
    expect(await t.prisma.adminRolePermission.count()).toBe(rowsBefore);
    expect(await dbMatrix()).toEqual(expected());
  }, 120_000);

  it('a CUSTOM role that holds aml.resolve keeps case notes and screenings (power#3); affiliates.manage never brings affiliates.release', async () => {
    const key = `qa_fx12_${Date.now()}`;
    const role = await t.prisma.adminRole.create({ data: { key, name: 'QA fx12 AML role' } });
    const bare = await t.prisma.adminRole.create({ data: { key: `${key}_b`, name: 'QA fx12 read-only AML role' } });
    const perm = async (k: string) => (await t.prisma.adminPermission.findUniqueOrThrow({ where: { key: k } })).id;
    try {
      for (const k of ['aml.read', 'aml.resolve', 'affiliates.manage']) await t.prisma.adminRolePermission.create({ data: { roleId: role.id, permissionId: await perm(k) } });
      await t.prisma.adminRolePermission.create({ data: { roleId: bare.id, permissionId: await perm('aml.read') } });
      const held = async (id: string) => (await t.prisma.adminRolePermission.findMany({ where: { roleId: id }, select: { permission: { select: { key: true } } } })).map((r) => r.permission.key).sort();
      expect(await held(role.id)).toEqual(['affiliates.manage', 'aml.read', 'aml.resolve']); // the finding: no aml.note, no aml.screen
      runMigration();
      expect(await held(role.id)).toEqual(['affiliates.manage', 'aml.note', 'aml.read', 'aml.resolve', 'aml.screen']);
      expect(await held(bare.id)).toEqual(['aml.read']); // a role without aml.resolve gains nothing
      expect(await held(role.id)).not.toContain('affiliates.release');
    } finally {
      await t.prisma.adminRole.deleteMany({ where: { id: { in: [role.id, bare.id] } } });
    }
  }, 120_000);

  it('the phantom permission system.feature_flags.manage is removed with its grants, and games.enabled is the catalogue flag again', async () => {
    const phantom = await t.prisma.adminPermission.create({
      data: { key: 'system.feature_flags.manage', requiresReason: true, requiresMfa: true, fourEyes: 'always' },
    });
    const sup = await t.prisma.adminRole.findUniqueOrThrow({ where: { key: 'super_admin' } });
    await t.prisma.adminRolePermission.create({ data: { roleId: sup.id, permissionId: phantom.id } });
    // a title an OLD approval switched off (the activation mirrored enabled:false into games.enabled): restored by the migration
    const slug = 'fortune-ring';
    await ensureGameRow(t.prisma, slug); // a freshly created _test database has no games row until some spec creates it (verify5 power#3)
    const hadActivation = (await t.prisma.gameConfigActivation.count({ where: { gameSlug: slug } })) > 0;
    await t.prisma.game.update({ where: { slug }, data: { enabled: false } });
    runSql(CLEANUP, 'cleanup migration');
    expect(await t.prisma.adminPermission.count({ where: { key: 'system.feature_flags.manage' } })).toBe(0);
    expect(await dbMatrix()).toEqual(expected());
    // a title with NO activation is not touched; one with an activation is switched back on
    expect((await t.prisma.game.findUniqueOrThrow({ where: { slug } })).enabled).toBe(hadActivation);
    await t.prisma.game.update({ where: { slug }, data: { enabled: true } });
  }, 120_000);

  it('never removes a grant and never touches a custom role', async () => {
    const role = await t.prisma.adminRole.create({ data: { key: `qa_fx8_${Date.now()}`, name: 'QA fx8 role' } });
    const perm = await t.prisma.adminPermission.findUniqueOrThrow({ where: { key: 'dashboard.read' } });
    await t.prisma.adminRolePermission.create({ data: { roleId: role.id, permissionId: perm.id } });
    try {
      runMigration();
      expect(await t.prisma.adminRolePermission.count({ where: { roleId: role.id } })).toBe(1); // a role without aml.resolve gains nothing
      expect(await dbMatrix()).toEqual(expected());
    } finally {
      await t.prisma.adminRole.delete({ where: { id: role.id } });
    }
  });
});
