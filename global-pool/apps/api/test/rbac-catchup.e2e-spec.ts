/**
 * fx8 (power#1 / power#2 / runner#2): migration 20261203130000_admin_rbac_catchup.
 *
 * A database that was seeded BEFORE wave 3 lacked grants a fresh seed gives (Compliance could not read the affiliate screens, the
 * wave-3 growth migration carried no RBAC rows at all) and the three new permissions (`affiliates.release`, `aml.note`,
 * `aml.screen`). This spec proves the end state: after the catch-up migration runs on a pre-wave-3 matrix, the role →
 * permission matrix of the database equals `ROLE_PERMISSIONS` and the policy columns equal `PERMISSION_POLICY` — exactly what a
 * fresh seed (`ensureRbac` here, `prisma/seed.ts` in a deployment) produces — and running it again changes nothing.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { ADMIN_ROLES, PERMISSIONS, PERMISSION_POLICY, ROLE_PERMISSIONS } from '@gp/shared/enums';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApp, ensureRbac, type TestApp } from './helpers';

let t: TestApp;
const apiRoot = resolve(__dirname, '..');
const MIGRATION = readFileSync(
  resolve(apiRoot, 'prisma/migrations/20261203130000_admin_rbac_catchup/migration.sql'),
  'utf8',
);

/** What wave 3 (and this fix round) added to the matrix: a database seeded before it has none of these grants. */
const WAVE3_GRANTS: Record<string, string[]> = {
  compliance: [
    'games.read',
    'games.configure',
    'system.config.manage',
    'affiliates.read',
    'affiliates.manage',
    'affiliates.release',
    'aml.note',
    'aml.screen',
  ],
  super_admin: ['system.config.manage', 'affiliates.release', 'aml.note', 'aml.screen'],
};
const NEW_PERMISSIONS = ['affiliates.release', 'aml.note', 'aml.screen'];

beforeAll(async () => {
  t = await createTestApp();
  await ensureRbac(t.prisma);
}, 120_000);
afterAll(async () => {
  await ensureRbac(t.prisma); // leave the shared test database with the full matrix whatever happened
  await t?.close();
});

function runMigration() {
  const res = spawnSync(
    process.execPath,
    ['scripts/prisma.mjs', 'db', 'execute', '--stdin', '--schema', 'prisma/schema.prisma', '--test-db'],
    { cwd: apiRoot, env: { ...process.env, GP_USE_TEST_DB: '1' }, encoding: 'utf8', input: MIGRATION },
  );
  if (res.status !== 0) throw new Error(`catch-up migration failed:\n${res.stdout}\n${res.stderr}`);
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

  it('on a database seeded before wave 3 it adds every missing grant and permission, and nothing else', async () => {
    // 1. emulate the pre-wave-3 database: drop the wave-3 grants and the three new permission rows, old four-eyes flag
    for (const [role, keys] of Object.entries(WAVE3_GRANTS)) {
      await t.prisma.adminRolePermission.deleteMany({ where: { role: { key: role }, permission: { key: { in: keys } } } });
    }
    await t.prisma.adminPermission.deleteMany({ where: { key: { in: NEW_PERMISSIONS } } });
    await t.prisma.adminPermission.updateMany({ where: { key: 'system.config.manage' }, data: { fourEyes: 'always' } });
    const before = await dbMatrix();
    expect(before.compliance).not.toContain('affiliates.read'); // the finding: Compliance could not read the affiliate screens
    expect(before.compliance).not.toContain('affiliates.manage');
    expect(await t.prisma.adminPermission.count({ where: { key: { in: NEW_PERMISSIONS } } })).toBe(0);
    expect(before).not.toEqual(expected());

    // 2. the catch-up migration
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

  it('never removes a grant and never touches a custom role', async () => {
    const role = await t.prisma.adminRole.create({ data: { key: `qa_fx8_${Date.now()}`, name: 'QA fx8 role' } });
    const perm = await t.prisma.adminPermission.findUniqueOrThrow({ where: { key: 'dashboard.read' } });
    await t.prisma.adminRolePermission.create({ data: { roleId: role.id, permissionId: perm.id } });
    try {
      runMigration();
      expect(await t.prisma.adminRolePermission.count({ where: { roleId: role.id } })).toBe(1);
      expect(await dbMatrix()).toEqual(expected());
    } finally {
      await t.prisma.adminRole.delete({ where: { id: role.id } });
    }
  });
});
