import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  ADMIN_ROLES,
  ADMIN_ROLE_LABEL,
  PERMISSIONS,
  PERMISSION_POLICY,
  ROLE_PERMISSIONS,
  type AdminRole,
} from '@gp/shared/enums';
import { DEMO } from '@gp/shared/demo';
import { generate, generateSecret } from 'otplib';
import { randomUUID } from 'node:crypto';
import request from 'supertest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { encryptSecret } from '../src/common/crypto';
import { AppConfig } from '../src/config/app-config';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { hashAdminPassword } from '../src/modules/admin/admin-auth.service';
import { PrivyService } from '../src/modules/auth/privy.service';
import { RoundsService } from '../src/modules/pool/rounds.service';
import { totpWaitMs } from './totp-window';

export interface TestApp {
  app: INestApplication;
  http: () => ReturnType<typeof request>;
  prisma: PrismaService;
  close: () => Promise<void>;
}

export async function createTestApp(): Promise<TestApp> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
  return {
    app,
    http: () => request(app.getHttpServer()),
    prisma: app.get(PrismaService),
    close: () => app.close(),
  };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
export const uid = () => randomUUID().replace(/-/g, '').slice(0, 10);

/**
 * TOTP code `offsetSteps` periods from now (0 = current, 1 = next, −1 = the previous one) — lets a test use two codes in one window.
 * The server accepts each code ONCE per admin / factor (replay protection keyed by step): a spec that logs an admin in with −1 and then
 * performs a sensitive action with a fresh code uses 0 for the action (or +1 for a third), never the same step twice.
 */
export async function totp(secret: string, offsetSteps = 0): Promise<string> {
  // never generate a code in the last second of a step (the request then reaches the server in the NEXT step and a code that was meant
  // to be "the current one" is the previous one), and for the PREVIOUS step's code (−1, valid only to the end of the current step) wait
  // for the next step when fewer than 5 s remain: at most 5 s, once in six calls with a negative offset, never for 0 / +1 beyond ~1 s.
  const wait = totpWaitMs(Date.now(), offsetSteps);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  return generate({ secret, epoch: Math.floor(Date.now() / 1000) + offsetSteps * 30 });
}

export const CONSENTS = {
  ageConfirmed: true,
  jurisdictionConfirmed: true,
  termsAccepted: true,
  privacyAccepted: true,
  marketingOptIn: false,
};

export interface TestPlayer {
  token: string;
  did: string;
  handle: string;
  userId: string;
}

/** DEV MOCK player (+ onboarding by default). */
export async function newPlayer(
  t: TestApp,
  options: { onboard?: boolean } = {},
): Promise<TestPlayer> {
  const privy = t.app.get(PrivyService);
  const suffix = uid();
  const { token, did } = await privy.issueMockToken({
    did: `did:privy:test-${suffix}`,
    email: `p${suffix}@example.com`,
  });
  const handle = `p_${suffix}`;
  if (options.onboard ?? true) {
    await t
      .http()
      .post('/auth/onboarding')
      .set(bearer(token))
      .send({ handle, country: 'PT', consents: CONSENTS })
      .expect(200);
  } else {
    await t.http().post('/auth/session').set(bearer(token)).expect(200);
  }
  const user = await t.prisma.user.findUniqueOrThrow({ where: { privyUserId: did } });
  return { token, did, handle, userId: user.id };
}

export async function demoDeposit(t: TestApp, p: TestPlayer, amount: string) {
  const res = await t
    .http()
    .post('/dev/deposits/simulate')
    .set(bearer(p.token))
    .send({ network: 'arbitrum', amount, idempotencyKey: `dep-${uid()}` })
    .expect(200);
  return res.body as { reference: string; status: string };
}

/** Enrol + confirm 2FA for a player; returns the secret (confirm consumed the CURRENT step). */
export async function enrol2fa(t: TestApp, p: TestPlayer): Promise<string> {
  const enrol = await t.http().post('/auth/2fa/enroll').set(bearer(p.token)).expect(200);
  const secret = enrol.body.secret as string;
  await t
    .http()
    .post('/auth/2fa/confirm')
    .set(bearer(p.token))
    .send({ code: await totp(secret) })
    .expect(200);
  return secret;
}

export async function openRound(
  t: TestApp,
  options: { minParticipants?: number; minPool?: string } = {},
) {
  const now = Date.now();
  return t.app.get(RoundsService).open({
    opensAt: new Date(now - 60_000),
    closesAt: new Date(now + 3_600_000),
    number: 900_000 + Math.floor(Math.random() * 90_000_000),
    ...options,
  });
}

/** Ensure RBAC rows exist in the test DB (same data as the seed). */
export async function ensureRbac(prisma: PrismaService) {
  await prisma.adminPermission.createMany({
    data: PERMISSIONS.map((key) => ({
      key,
      requiresReason: PERMISSION_POLICY[key].requiresReason,
      requiresMfa: PERMISSION_POLICY[key].requiresMfa,
      fourEyes: PERMISSION_POLICY[key].fourEyes,
    })),
    skipDuplicates: true,
  });
  await prisma.adminRole.createMany({
    data: ADMIN_ROLES.map((key) => ({ key, name: ADMIN_ROLE_LABEL[key] })),
    skipDuplicates: true,
  });
  // Only the built-in roles: a test may create its own role (e.g. qa_…) that has no ROLE_PERMISSIONS entry.
  const roles = await prisma.adminRole.findMany({ where: { key: { in: [...ADMIN_ROLES] } } });
  const perms = await prisma.adminPermission.findMany();
  await prisma.adminRolePermission.createMany({
    data: roles.flatMap((r) =>
      ROLE_PERMISSIONS[r.key as AdminRole].map((p) => ({
        roleId: r.id,
        permissionId: perms.find((x) => x.key === p)!.id,
      })),
    ),
    skipDuplicates: true,
  });
}

export interface TestAdmin {
  id: string;
  email: string;
  password: string;
  secret: string;
}

export async function createAdmin(
  t: TestApp,
  role: AdminRole,
  name = `Test ${role}`,
): Promise<TestAdmin> {
  await ensureRbac(t.prisma);
  const secret = generateSecret();
  const email = `admin-${uid()}@globalpool.test`;
  const password = 'Correct-Horse-Battery-42';
  const roleRow = await t.prisma.adminRole.findUniqueOrThrow({ where: { key: role } });
  const admin = await t.prisma.adminUser.create({
    data: {
      email,
      name,
      passwordHash: await hashAdminPassword(password),
      roles: { create: { roleId: roleRow.id } },
      totpSecret: {
        create: {
          secretEnc: encryptSecret(secret, t.app.get(AppConfig).totpKey),
          status: 'active',
          confirmedAt: new Date(),
        },
      },
    },
  });
  return { id: admin.id, email, password, secret };
}

export async function adminLogin(t: TestApp, a: TestAdmin, offsetSteps = 0): Promise<string> {
  const res = await t
    .http()
    .post('/admin/auth/login')
    .send({ email: a.email, password: a.password, totpCode: await totp(a.secret, offsetSteps) })
    .expect(200);
  return res.body.accessToken as string;
}

/**
 * Test-only: write `feature_flags` the way no code path may (a stray UPDATE / INSERT / DELETE with no audit row). The audit-required
 * trigger (migration 20261203190000, `feature_flags_require_audit`) is disabled and re-enabled INSIDE one transaction, so a failure
 * rolls the DDL back too and the guard stays on for every other statement of every other test. Production code never does that.
 */
export async function tamperFlags<T>(
  prisma: PrismaService,
  run: (db: Parameters<Parameters<PrismaService['$transaction']>[0]>[0]) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (db) => {
    await db.$executeRawUnsafe('ALTER TABLE feature_flags DISABLE TRIGGER feature_flags_require_audit');
    const out = await run(db);
    await db.$executeRawUnsafe('ALTER TABLE feature_flags ENABLE TRIGGER feature_flags_require_audit');
    return out;
  });
}

/**
 * Test-only: rewrite a four-eyes request the way no code path may (backdate `created_at`, move `payload.expiresAt`, change a payload
 * key). `admin_approvals_guard` (migration 20261203170000) refuses that; the trigger is disabled and re-enabled INSIDE one
 * transaction, so a failure rolls the DDL back too and the guard stays on for every other statement of every other test.
 */
export async function tamperApprovals<T>(
  prisma: PrismaService,
  run: (db: Parameters<Parameters<PrismaService['$transaction']>[0]>[0]) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (db) => {
    await db.$executeRawUnsafe('ALTER TABLE admin_approvals DISABLE TRIGGER admin_approvals_guard');
    const out = await run(db);
    await db.$executeRawUnsafe('ALTER TABLE admin_approvals ENABLE TRIGGER admin_approvals_guard');
    return out;
  });
}

/**
 * Test-only: remove status events a test (or an earlier run on the same `_test` database) left behind — `game_status_events` is
 * append-only (`game_status_events_append_only`, migration 20261203140000). The trigger is disabled and re-enabled INSIDE one
 * transaction, so a failure rolls the DDL back too and the guard stays on for every other statement of every other test. This is what
 * makes the 10-windows-per-title specs re-runnable (verify5 runner#8). Production code never does that.
 */
export async function tamperStatusEvents<T>(
  prisma: PrismaService,
  run: (db: Parameters<Parameters<PrismaService['$transaction']>[0]>[0]) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (db) => {
    await db.$executeRawUnsafe('ALTER TABLE game_status_events DISABLE TRIGGER game_status_events_append_only');
    const out = await run(db);
    await db.$executeRawUnsafe('ALTER TABLE game_status_events ENABLE TRIGGER game_status_events_append_only');
    return out;
  });
}

/**
 * Make sure the `games` row of a catalogue title exists. The DEMO seed writes it; a freshly created `_test` database has none until some
 * spec creates it, so a spec that reads or updates a `games` row must not rely on an earlier spec (verify5 power#3). Idempotent: an
 * existing row is left as it is.
 */
export async function ensureGameRow(prisma: PrismaService, slug: string) {
  const g = DEMO.games.find((x) => x.slug === slug);
  if (!g) throw new Error(`ensureGameRow: "${slug}" is not in the DEMO catalogue`);
  return prisma.game.upsert({
    where: { slug },
    create: {
      slug: g.slug,
      name: g.name,
      category: g.category,
      mechanic: g.mechanic,
      houseEdgePercent: g.houseEdgePercent,
      edgeLabel: g.edgeLabel,
      icon: g.icon,
      details: g.details,
      mode: g.slug === 'global-pool' ? 'pool' : 'simulation',
      isDemo: true,
    },
    update: {},
  });
}

/**
 * Make sure the audit chain has been CHECKED at least once (verify5 power#3 class). `GET /admin/audit-logs/verify` answers a reader
 * without `system.read` (Finance, Compliance …) with the LAST recorded check — and on a database where nobody ever ran one, with the
 * honest `state: 'never_checked'`, `ok: false`. A spec that asserts `ok: true` as such a reader must not depend on an earlier spec
 * having run a check (file order is not guaranteed and differs between a first and a second run): a Super Admin (`system.read`) runs
 * it here. The check is cooled down, so a second call returns the cached result and costs nothing.
 */
export async function ensureChainChecked(t: TestApp): Promise<void> {
  const checker = await createAdmin(t, 'super_admin', `Chain checker ${uid()}`);
  const token = await adminLogin(t, checker);
  await t.http().post('/admin/system/security/audit-chain/verify').set(bearer(token)).send({}).expect(200);
}

/**
 * Test-only: write `geo_rules` the way no code path may (a stray INSERT / UPDATE with no audit row, or a DELETE). Migration
 * 20261204090000 makes a rule commit only with the audit row of the approving admin and refuses DELETE; both triggers are disabled and
 * re-enabled INSIDE one transaction, so a failure rolls the DDL back too and the guard stays on for every other statement of every
 * other test. Production code never does that.
 */
export async function tamperGeoRules<T>(
  prisma: PrismaService,
  run: (db: Parameters<Parameters<PrismaService['$transaction']>[0]>[0]) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (db) => {
    await db.$executeRawUnsafe('ALTER TABLE geo_rules DISABLE TRIGGER geo_rules_require_audit');
    await db.$executeRawUnsafe('ALTER TABLE geo_rules DISABLE TRIGGER geo_rules_no_delete');
    const out = await run(db);
    await db.$executeRawUnsafe('ALTER TABLE geo_rules ENABLE TRIGGER geo_rules_require_audit');
    await db.$executeRawUnsafe('ALTER TABLE geo_rules ENABLE TRIGGER geo_rules_no_delete');
    return out;
  });
}

/**
 * Test-only: delete or rewrite game history the way no code path may (`game_results_guard`, migration 20261204090000: settled rows are
 * final, no DELETE). Switched off and on again INSIDE one transaction. Production code never does that.
 */
export async function tamperGameResults<T>(
  prisma: PrismaService,
  run: (db: Parameters<Parameters<PrismaService['$transaction']>[0]>[0]) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (db) => {
    await db.$executeRawUnsafe('ALTER TABLE game_results DISABLE TRIGGER game_results_guard');
    const out = await run(db);
    await db.$executeRawUnsafe('ALTER TABLE game_results ENABLE TRIGGER game_results_guard');
    return out;
  });
}
