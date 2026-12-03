/**
 * adm-games (ADM-G1…G7): the admin Games section against the real app + database.
 *
 *  · RBAC: reads need games.read; proposing / deciding needs games.configure (Super Admin + Compliance);
 *  · versioned configuration with dual control: a version is created by ONE admin and applied only after a SECOND, different
 *    admin approves it (reason + fresh 2FA each); the limits in force are enforced by the games engine; past bets keep their
 *    terms; versions / activations / status events are append-only; every step is hash-chained in the audit log;
 *  · status controls (pause NEW bets, maintenance window, resume): never touch a bet or round already accepted;
 *  · statistics, round monitoring (no live crash point), history, provably-fair logs (no unrevealed seed), audited exports;
 *  · there is no route that chooses, edits, re-rolls or biases an outcome, a seed or a payout, or that settles a round by hand.
 */
import { randomUUID } from 'node:crypto';

import { DEMO } from '@gp/shared/demo';
import { PERMISSION_POLICY } from '@gp/shared/enums';
import { FAIR_GAME_SLUGS, defaultGameSettings } from '@gp/shared/fair';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { decryptSecret } from '../src/common/crypto';
import { AppConfig } from '../src/config/app-config';
import { GameConfigAdminService } from '../src/modules/admin-games/config-admin.service';
import {
  adminLogin,
  bearer,
  createAdmin,
  createTestApp,
  newPlayer,
  totp,
  uid,
  type TestApp,
  type TestPlayer,
  tamperApprovals,
} from './helpers';

let t: TestApp;

async function ensureGames() {
  for (const g of DEMO.games.filter((x) => (FAIR_GAME_SLUGS as string[]).includes(x.slug))) {
    await t.prisma.game.upsert({
      where: { slug: g.slug },
      create: {
        slug: g.slug,
        name: g.name,
        category: g.category,
        mechanic: g.mechanic,
        houseEdgePercent: g.houseEdgePercent,
        edgeLabel: g.edgeLabel,
        icon: g.icon,
        details: g.details,
        mode: 'simulation',
        isDemo: true,
      },
      update: { enabled: true, mode: 'simulation' },
    });
  }
  // a catalogue-only title and the pool (never configurable here)
  for (const g of DEMO.games.filter((x) => ['neon-koi', 'global-pool'].includes(x.slug))) {
    await t.prisma.game.upsert({
      where: { slug: g.slug },
      create: {
        slug: g.slug,
        name: g.name,
        category: g.category,
        mechanic: g.mechanic,
        edgeLabel: g.edgeLabel,
        icon: g.icon,
        details: g.details,
        mode: g.slug === 'global-pool' ? 'pool' : 'simulation',
        isDemo: true,
      },
      update: {},
    });
  }
}

/** Back to the published defaults and no open request, whatever an earlier (failed) run left in this database. */
const TOUCHED = [
  'pool-dice',
  'double-side',
  'pool-roulette',
  'skyline',
  'fortune-ring',
  'vault-sweeper',
  'orbit-rush',
  'pinfall',
  'pool-keno',
];
async function resetState() {
  const reviewer = await actor('compliance', 'C. Reset');
  const open = (await get(reviewer, '/admin/games/requests').expect(200)).body as {
    approvalId: string;
    status: string;
  }[];
  for (const r of open.filter((x) => x.status === 'pending')) {
    const second = await actor('super_admin', 'S. Reset');
    await post(second, `/admin/games/requests/${r.approvalId}/decision`, {
      decision: 'reject',
      reason: 'E2E reset: leftover request',
      mfaCode: await second.code(),
    }).expect(200);
  }
  for (const slug of TOUCHED) {
    const page = (await get(reviewer, `/admin/games/config/${slug}`).expect(200)).body;
    if (JSON.stringify(page.inForce.settings) !== JSON.stringify(defaultGameSettings(slug))) {
      await changeConfig(slug, defaultGameSettings(slug));
    }
  }
  const status = (await get(reviewer, '/admin/games/status').expect(200)).body;
  for (const c of status.cards as { slug: string; state: string }[]) {
    if (TOUCHED.includes(c.slug) && ['paused', 'maintenance'].includes(c.state))
      await setStatus(c.slug, 'resume');
  }
}

beforeAll(async () => {
  t = await createTestApp();
  await ensureGames();
  await resetState();
});
afterAll(async () => {
  try {
    await resetState();
  } finally {
    await t?.close();
  }
});

interface Actor {
  id: string;
  name: string;
  token: string;
  /** A fresh 6-digit code: the login used the current step, a sensitive action uses the next one (replay protection). */
  code: () => Promise<string>;
}
async function actor(role: Parameters<typeof createAdmin>[1], name: string): Promise<Actor> {
  const admin = await createAdmin(t, role, name);
  const token = await adminLogin(t, admin, 0);
  return { id: admin.id, name, token, code: () => totp(admin.secret, 1) };
}

const key = () => `k-${uid()}`;
const get = (a: Actor, path: string) => t.http().get(path).set(bearer(a.token));
const post = (a: Actor, path: string, body: object) =>
  t.http().post(path).set(bearer(a.token)).send(body);
const playerPost = (p: TestPlayer, path: string, body: object) =>
  t.http().post(path).set(bearer(p.token)).send(body);
const dice = (p: TestPlayer, stake: string, idempotencyKey = key()) =>
  playerPost(p, '/games/pool-dice/bets', {
    stake,
    params: { target: '50.50', condition: 'over' },
    idempotencyKey,
  });

/** Request a configuration change as one admin and approve it as a second one. Returns the approval id + version. */
async function changeConfig(
  slug: string,
  patch: Partial<ReturnType<typeof defaultGameSettings>>,
  opts: { approve?: boolean; reason?: string } = {},
) {
  const requester = await actor('super_admin', 'S. Requester');
  const page = (await get(requester, `/admin/games/config/${slug}`).expect(200)).body;
  const settings = { ...(page.inForce.settings as object), ...patch };
  const proposed = await post(requester, `/admin/games/config/${slug}/changes`, {
    settings,
    baseVersion: page.inForce.version,
    reason: opts.reason ?? 'E2E: change the limits in force',
    mfaCode: await requester.code(),
  }).expect(201);
  if (opts.approve === false) return { requester, proposed: proposed.body };
  const approver = await actor('compliance', 'C. Approver');
  const decided = await post(
    approver,
    `/admin/games/requests/${proposed.body.approvalId}/decision`,
    {
      decision: 'approve',
      reason: 'E2E: inside the bounds, reason is clear',
      mfaCode: await approver.code(),
    },
  ).expect(200);
  return { requester, approver, proposed: proposed.body, decided: decided.body };
}

async function setStatus(
  slug: string,
  action: 'pause' | 'resume' | 'maintenance',
  extra: object = {},
) {
  const requester = await actor('super_admin', 'S. Requester');
  const proposed = await post(requester, `/admin/games/status/${slug}/requests`, {
    action,
    reason: `E2E: ${action} ${slug}`,
    mfaCode: await requester.code(),
    ...extra,
  }).expect(201);
  const approver = await actor('compliance', 'C. Approver');
  const decided = await post(
    approver,
    `/admin/games/requests/${proposed.body.approvalId}/decision`,
    {
      decision: 'approve',
      reason: 'E2E: approved, nothing already accepted is affected',
      mfaCode: await approver.code(),
    },
  ).expect(200);
  return { proposed: proposed.body, decided: decided.body };
}

describe('RBAC', () => {
  it('needs an admin; reads need games.read; proposing / deciding needs games.configure', async () => {
    await t.http().get('/admin/games/catalogue').expect(401);
    const marketing = await actor('marketing', 'M. Mark');
    await get(marketing, '/admin/games/catalogue').expect(403);
    const support = await actor('support', 'R. Support');
    await get(support, '/admin/games/catalogue').expect(200);
    const attempt = await post(support, '/admin/games/config/pool-dice/changes', {
      settings: defaultGameSettings('pool-dice'),
      baseVersion: 0,
      reason: 'Should not be possible',
      mfaCode: '123456',
    }).expect(403);
    expect(attempt.body.error.details.missingPermissions).toEqual(['games.configure']);
    const finance = await actor('finance', 'A. Finance');
    await get(finance, '/admin/games/catalogue').expect(403);
    // Compliance reads and can approve (second approver); Super Admin proposes
    const compliance = await actor('compliance', 'C. Officer');
    await get(compliance, '/admin/games/catalogue').expect(200);
  });
});

describe('ADM-G1 games list', () => {
  it('lists every catalogue entry; only engine titles are playable and configurable', async () => {
    const a = await actor('read_only', 'E. Auditor');
    const res = (await get(a, '/admin/games/catalogue?pageSize=100').expect(200)).body;
    expect(res).toMatchObject({
      currency: 'DEMO',
      controls: 'versioned-dual-approved',
      isDemo: true,
    });
    const bySlug = new Map((res.items as { slug: string }[]).map((i) => [i.slug, i]));
    const dicePage = bySlug.get('pool-dice') as unknown as { config: { label: string } };
    expect(dicePage).toMatchObject({
      engine: true,
      state: 'live',
      // fx8 (truth#13): Pool Dice's multiplier is truncated, so the engine publishes a range (RTP 98.98–99.00 %), not a flat 1.00 %
      houseEdge: { kind: 'approx', display: '1.00–1.01%' },
      limits: { minBet: '0.10', maxBet: '1000.00', tableMax: null },
    });
    expect(dicePage.config.label).toMatch(/Published rules|in force/);
    expect(bySlug.get('pool-roulette')).toMatchObject({
      limits: { tableMax: '5000.00', perSpot: true },
    });
    // fx8 (truth#14): a catalogue-only title carries NO provider and NO house edge (null, never a made-up value)
    expect(bySlug.get('neon-koi')).toMatchObject({
      engine: false,
      state: 'catalogue_only',
      limits: null,
      players24h: null,
      provider: null,
      houseEdge: { kind: 'none', display: null },
    });
    expect(bySlug.get('pool-dice')).toMatchObject({ provider: 'Platform (in-house)' });
    expect(bySlug.get('twenty-one')).toMatchObject({ houseEdge: { kind: 'approx', display: '≈0.50%' } });
    expect(JSON.stringify(res)).not.toMatch(/certified/i);
    expect(
      [...new Set((res.items as { provider: string | null }[]).map((i) => i.provider))].sort(),
    ).toEqual(['Platform (in-house)', null]);
    expect(bySlug.get('global-pool')).toMatchObject({ state: 'managed_elsewhere' });
    expect(res.kpis.titles).toBe(res.total);
    expect(res.kpis.playable).toBe(FAIR_GAME_SLUGS.length);
    const filtered = (await get(a, '/admin/games/catalogue?status=catalogue_only').expect(200))
      .body;
    expect((filtered.items as { engine: boolean }[]).every((i) => !i.engine)).toBe(true);
    const search = (await get(a, '/admin/games/catalogue?q=roulette').expect(200)).body;
    expect((search.items as { slug: string }[]).map((i) => i.slug)).toContain('pool-roulette');
  });
});

describe('ADM-G2 versioned, dual-approved configuration', () => {
  it('rejects anything outside the engine bounds, per field, before a code is consumed', async () => {
    const requester = await actor('super_admin', 'S. Bounds');
    const base = defaultGameSettings('pool-dice');
    const baseVersion =
      ((await get(requester, '/admin/games/config/pool-dice').expect(200)).body.inForce
        .version as number) ?? 0;
    const res = await post(requester, '/admin/games/config/pool-dice/changes', {
      settings: { ...base, maxBet: '2000.00', minBet: '0.05' },
      baseVersion,
      reason: 'Out of bounds on purpose',
      mfaCode: '000000',
    }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(
      (res.body.error.details.issues as { field: string }[]).map((i) => i.field).sort(),
    ).toEqual(['maxBet', 'minBet']);
    // nothing to change
    const same = await post(requester, '/admin/games/config/pool-dice/changes', {
      settings: base,
      baseVersion,
      reason: 'No change at all',
      mfaCode: '000000',
    }).expect(400);
    expect(same.body.error.details.reason).toBe('NO_CHANGE');
    // a catalogue-only title and the pool have nothing to configure
    await post(requester, '/admin/games/config/neon-koi/changes', {
      settings: base,
      baseVersion: 0,
      reason: 'Catalogue entry',
      mfaCode: '000000',
    }).expect(400);
    await post(requester, '/admin/games/config/global-pool/changes', {
      settings: base,
      baseVersion: 0,
      reason: 'Managed elsewhere',
      mfaCode: '000000',
    }).expect(400);
    expect(await t.prisma.gameConfigVersion.count({ where: { gameSlug: 'neon-koi' } })).toBe(0);
  });

  it('a version is created by one admin, applies only after a different admin approves, and the engine enforces it', async () => {
    const player = await newPlayer(t);
    const before = await dice(player, '5.00', 'before-config').expect(201);
    const tooBig = await dice(player, '60.00').expect(201); // inside the published 1,000.00

    const requester = await actor('super_admin', 'S. Iyer');
    const page = (await get(requester, '/admin/games/config/pool-dice').expect(200)).body;
    const base = page.inForce.version as number;
    const next = { ...defaultGameSettings('pool-dice'), minBet: '1.00', maxBet: '50.00' };
    // a wrong code changes nothing
    await post(requester, '/admin/games/config/pool-dice/changes', {
      settings: next,
      baseVersion: base,
      reason: 'Tighten the cap for the review',
      mfaCode: '000000',
    }).expect(401);
    const proposed = await post(requester, '/admin/games/config/pool-dice/changes', {
      settings: next,
      baseVersion: base,
      reason: 'Tighten the cap for the review',
      mfaCode: await requester.code(),
    }).expect(201);
    expect(proposed.body).toMatchObject({ status: 'pending_approval', version: base + 1 });
    expect(proposed.body.ref).toMatch(/^GC-\d{4}$/);

    // not in force yet: the players still see the old limits and bet as before
    const stillOld = (await t.http().get('/games/pool-dice').expect(200)).body.play;
    expect(stillOld).toMatchObject({ maxBet: '1000.00', configVersion: base });
    await dice(player, '60.00').expect(201);

    // one open request per game
    const second = await post(requester, '/admin/games/config/pool-dice/changes', {
      settings: { ...next, maxBet: '40.00' },
      baseVersion: base,
      reason: 'A second request while one is open',
      mfaCode: await requester.code().catch(() => '000000'),
    });
    expect(second.status).toBe(409);
    expect(second.body.error.details.reason).toBe('OPEN_REQUEST');

    // the requester cannot approve their own request; neither can roles without games.configure
    const self = await post(
      requester,
      `/admin/games/requests/${proposed.body.approvalId}/decision`,
      {
        decision: 'approve',
        reason: 'Approving my own request',
        mfaCode: '000000',
      },
    ).expect(403);
    expect(self.body.error.details.reason).toBe('self_approval');
    const support = await actor('support', 'R. Duarte');
    await post(support, `/admin/games/requests/${proposed.body.approvalId}/decision`, {
      decision: 'approve',
      reason: 'Support cannot approve',
      mfaCode: '000000',
    }).expect(403);

    // the second admin sees the diff + the request in their inbox, then approves with their own reason + 2FA
    const approver = await actor('compliance', 'K. Osei');
    const detail = (
      await get(approver, `/admin/games/requests/${proposed.body.approvalId}`).expect(200)
    ).body;
    expect(detail).toMatchObject({
      kind: 'config',
      status: 'pending',
      yourRole: 'can_decide',
      ref: proposed.body.ref,
    });
    expect((detail.changes as { field: string }[]).map((c) => c.field)).toEqual([
      'minBet',
      'maxBet',
    ]);
    const inbox = (await get(approver, '/admin/approvals/inbox').expect(200)).body;
    const row = (inbox.items as { id: string; module?: string; action?: string }[]).find(
      (i) => i.id === proposed.body.approvalId,
    );
    expect(row).toMatchObject({
      module: 'Games',
      decideAt: '/admin/games/config?game=pool-dice',
      yourRole: 'external',
    });
    const decided = await post(
      approver,
      `/admin/games/requests/${proposed.body.approvalId}/decision`,
      {
        decision: 'approve',
        reason: 'Inside the engine bounds; narrows the cap only',
        mfaCode: await approver.code(),
      },
    ).expect(200);
    expect(decided.body).toMatchObject({ decision: 'approve', version: base + 1 });

    // in force: the public catalogue, the bet limits (same refusal shape as the engine's own) and the history
    const play = (await t.http().get('/games/pool-dice').expect(200)).body.play;
    expect(play).toMatchObject({ minBet: '1.00', maxBet: '50.00', configVersion: base + 1 });
    const refused = await dice(player, '60.00').expect(400);
    expect(refused.body.error.details).toMatchObject({
      reason: 'BET_ABOVE_MAX',
      limit: '50.00',
      source: 'game_config',
    });
    const low = await dice(player, '0.50').expect(400);
    expect(low.body.error.details).toMatchObject({ reason: 'BET_BELOW_MIN', limit: '1.00' });
    const ok = await dice(player, '10.00').expect(201);
    expect(ok.body.rulesVersion).toBe('pool-dice/1'); // the certified rules are untouched

    // past bets keep the terms they were placed under (the version in force at their time)
    const admin = await actor('read_only', 'E. Auditor');
    const hist = async (id: string) =>
      (await get(admin, `/admin/games/history/${id}`).expect(200)).body;
    expect((await hist(before.body.id)).configVersion).toBe(base);
    expect((await hist(ok.body.id)).configVersion).toBe(base + 1);
    // a replay of a bet accepted before the change is still answered (idempotent), not refused
    const replay = await dice(player, '5.00', 'before-config').expect(201);
    expect(replay.body).toMatchObject({ id: before.body.id, replayed: true });
    expect(tooBig.body.stake).toBe('60.00');

    // append-only records: a version / activation can never be edited or deleted
    const v = await t.prisma.gameConfigVersion.findFirstOrThrow({
      where: { gameSlug: 'pool-dice', version: base + 1 },
    });
    expect(Object.keys(v.settings as object).sort()).toEqual([
      'blockedRegions',
      'enabled',
      'maxBet',
      'minBet',
      'tableMax',
    ]);
    await expect(
      t.prisma
        .$executeRaw`UPDATE game_config_versions SET reason = 'edited' WHERE id = ${v.id}::uuid`,
    ).rejects.toThrow(/GP_APPEND_ONLY/);
    await expect(
      t.prisma.$executeRaw`DELETE FROM game_config_versions WHERE id = ${v.id}::uuid`,
    ).rejects.toThrow(/GP_APPEND_ONLY/);
    await expect(
      t.prisma.$executeRaw`UPDATE game_config_activations SET effective_from = now()`,
    ).rejects.toThrow(/GP_APPEND_ONLY/);

    // every step is in the hash-chained audit log
    const audit = await t.prisma.auditLog.findMany({
      where: {
        action: { in: ['games.config.requested', 'games.config.applied'] },
        targetId: 'pool-dice',
      },
      orderBy: { seq: 'desc' },
      take: 2,
    });
    expect(audit.map((a) => a.action).sort()).toEqual([
      'games.config.applied',
      'games.config.requested',
    ]);
    // The approver (Compliance) holds audit.read but not system.read, so this route hands him the LAST recorded chain check — and on a
    // database where nobody ever ran one the honest answer is `state: 'never_checked'`, `ok: false`. The spec must not depend on an
    // earlier spec having run a check (verify5 games#5 / power#3): a Super Admin (system.read) runs it first.
    const checker = await actor('super_admin', 'S. Chain checker');
    const ran = await post(checker, '/admin/system/security/audit-chain/verify', {}).expect(200);
    expect(ran.body).toMatchObject({ ok: true, firstBrokenSeq: null });
    const verify = await t
      .http()
      .get('/admin/audit-logs/verify')
      .set(bearer(approver.token))
      .expect(200);
    expect(verify.body).toMatchObject({ ok: true, state: 'checked' });

    // restore the published limits (a new version, again dual-approved)
    const restored = await changeConfig('pool-dice', { minBet: '0.10', maxBet: '1000.00' });
    expect(restored.decided.version).toBe(base + 2);
    await dice(player, '60.00').expect(201);
  });

  it('a request can be rejected or withdrawn; an unanswered request expires and changes nothing', async () => {
    const rejected = await changeConfig('double-side', { maxBet: '100.00' }, { approve: false });
    const approver = await actor('compliance', 'K. Osei');
    await post(approver, `/admin/games/requests/${rejected.proposed.approvalId}/decision`, {
      decision: 'reject',
      reason: 'Not needed for this title right now',
      mfaCode: await approver.code(),
    }).expect(200);
    expect((await t.http().get('/games/double-side').expect(200)).body.play.maxBet).toBe('1000.00');
    const page = (await get(approver, '/admin/games/config/double-side').expect(200)).body;
    expect(page.pending).toBeNull();
    expect(page.history[0]).toMatchObject({ state: 'rejected', ref: rejected.proposed.ref });

    // withdraw: only the requester
    const w = await changeConfig('double-side', { maxBet: '100.00' }, { approve: false });
    await post(approver, `/admin/games/requests/${w.proposed.approvalId}/withdraw`, {
      reason: 'Not mine to withdraw',
    }).expect(403);
    const done = await post(
      w.requester,
      `/admin/games/requests/${w.proposed.approvalId}/withdraw`,
      {
        reason: 'Changed my mind, will resubmit',
      },
    ).expect(200);
    expect(done.body.status).toBe('cancelled');
    await post(approver, `/admin/games/requests/${w.proposed.approvalId}/decision`, {
      decision: 'approve',
      reason: 'Too late, it was withdrawn',
      mfaCode: '000000',
    }).expect(409);

    // expiry
    const e = await changeConfig('double-side', { maxBet: '100.00' }, { approve: false });
    await tamperApprovals(t.prisma, (db) => db
      .$executeRaw`UPDATE admin_approvals SET payload = jsonb_set(payload, '{expiresAt}', to_jsonb(${new Date(Date.now() - 60_000).toISOString()}::text)) WHERE id = ${e.proposed.approvalId}::uuid`);
    const late = await post(approver, `/admin/games/requests/${e.proposed.approvalId}/decision`, {
      decision: 'approve',
      reason: 'Approving an expired request',
      mfaCode: '000000',
    }).expect(409);
    expect(late.body.error.message).toMatch(/expired/);
    expect((await t.http().get('/games/double-side').expect(200)).body.play.maxBet).toBe('1000.00');
    // an expired request no longer blocks a new one
    const again = await changeConfig('double-side', { maxBet: '100.00' }, { approve: false });
    await post(again.requester, `/admin/games/requests/${again.proposed.approvalId}/withdraw`, {
      reason: 'Cleaning up the e2e request',
    }).expect(200);
  });

  it('roulette: per-spot and per-spin limits; a title can be switched off in regions and disabled, never opened wider', async () => {
    const player = await newPlayer(t);
    const spin = (amounts: string[]) =>
      playerPost(player, '/games/pool-roulette/bets', {
        params: {
          bets: amounts.map((amount, i) => ({ type: 'straight', numbers: [i + 1], amount })),
        },
        idempotencyKey: key(),
      });
    await changeConfig('pool-roulette', { maxBet: '50.00', tableMax: '120.00' });
    const spot = await spin(['60.00']).expect(400);
    expect(spot.body.error.details).toMatchObject({ reason: 'BET_ABOVE_MAX', limit: '50.00' });
    const table = await spin(['50.00', '50.00', '50.00']).expect(400);
    expect(table.body.error.details).toMatchObject({ reason: 'BET_ABOVE_MAX', limit: '120.00' });
    await spin(['50.00', '50.00']).expect(201);
    await changeConfig('pool-roulette', { maxBet: '1000.00', tableMax: '5000.00' });

    // region switch (the test env's request location and the player's declared country are both PT)
    await changeConfig('skyline', { blockedRegions: ['PT'] });
    const skyline = () =>
      playerPost(player, '/games/skyline/bets', {
        stake: '1.00',
        params: { target: '2.00' },
        idempotencyKey: key(),
      });
    const blocked = await skyline().expect(451);
    expect(blocked.body.error.details).toMatchObject({
      reason: 'GAME_REGION_BLOCKED',
      game: 'skyline',
    });
    await dice(player, '1.00').expect(201); // other titles are not affected
    await changeConfig('skyline', { blockedRegions: [] });
    await skyline().expect(201);

    // disabled ("not offered"): hidden from the lobby, refuses NEW stakes with the documented 503 GAME_DISABLED (fx12, power#1: it
    // used to answer 404 because the activation mirrored `enabled` into games.enabled and gameRow threw first)
    await changeConfig('fortune-ring', { enabled: false });
    expect(
      (await t.http().get('/games').expect(200)).body.map((g: { slug: string }) => g.slug),
    ).not.toContain('fortune-ring');
    const off = await playerPost(player, '/games/fortune-ring/bets', {
      stake: '1.00',
      params: { risk: 'medium', segments: 30 },
      idempotencyKey: key(),
    }).expect(503);
    expect(off.body.error.details).toMatchObject({ reason: 'GAME_DISABLED', game: 'fortune-ring', flag: 'games.fortune-ring.disabled' });
    const a = await actor('read_only', 'E. Auditor');
    const list = (await get(a, '/admin/games/catalogue?pageSize=100').expect(200)).body;
    expect(list.items.find((i: { slug: string }) => i.slug === 'fortune-ring').state).toBe(
      'disabled',
    );
    await changeConfig('fortune-ring', { enabled: true });
    await playerPost(player, '/games/fortune-ring/bets', {
      stake: '1.00',
      params: { risk: 'medium', segments: 30 },
      idempotencyKey: key(),
    }).expect(201);
  });

  it('no field, route or method can touch odds, house edge, seeds, outcomes or payouts', async () => {
    const requester = await actor('super_admin', 'S. Probe');
    // unknown fields are stripped, never stored
    const base = defaultGameSettings('pool-keno');
    const page = (await get(requester, '/admin/games/config/pool-keno').expect(200)).body;
    const res = await post(requester, '/admin/games/config/pool-keno/changes', {
      settings: {
        ...base,
        maxBet: '800.00',
        houseEdgePercent: '0.10',
        rtp: '99.9',
        outcome: 'win',
      },
      houseEdge: '0.10',
      baseVersion: page.inForce.version,
      reason: 'Probe with forbidden fields',
      mfaCode: await requester.code(),
    }).expect(201);
    const v = await t.prisma.gameConfigVersion.findFirstOrThrow({
      where: { approvalId: res.body.approvalId },
    });
    expect(JSON.stringify(v.settings)).not.toMatch(/houseEdge|rtp|outcome/i);
    await post(requester, `/admin/games/requests/${res.body.approvalId}/withdraw`, {
      reason: 'Probe finished, nothing to apply',
    }).expect(200);
    const id = '00000000-0000-0000-0000-000000000000';
    for (const [method, path] of [
      ['post', '/admin/games/pool-dice/outcome'],
      ['post', '/admin/games/orbit-rush/rounds/1/crash-point'],
      ['post', '/admin/games/rounds/1/settle'],
      ['post', '/admin/games/rounds/1/retry'],
      ['post', '/admin/games/rounds/1/refund'],
      ['post', `/admin/games/history/${id}/void`],
      ['patch', `/admin/games/history/${id}`],
      ['delete', `/admin/games/history/${id}`],
      ['post', '/admin/games/pf/seeds'],
      ['post', '/admin/games/config/pool-dice/odds'],
      ['put', '/admin/games/config/pool-dice'],
      ['post', '/admin/games/credits/adjust'],
    ] as const) {
      await t.http()[method](path).set(bearer(requester.token)).send({}).expect(404);
    }
  });
});

describe('ADM-G3 status: pause NEW bets, maintenance window, resume', () => {
  it('a pause refuses new bets and rounds only — a round already open can be finished, a replay is answered', async () => {
    const p = await newPlayer(t);
    const opened = await playerPost(p, '/games/vault-sweeper/rounds', {
      stake: '2.00',
      mines: 3,
      idempotencyKey: 'open-before-pause',
    }).expect(201);
    expect(opened.body.status).toBe('active');
    const placed = await playerPost(p, '/games/double-side/bets', {
      stake: '1.00',
      params: { pick: 'heads' },
      idempotencyKey: 'ds-before-pause',
    }).expect(201);

    const r = await setStatus('vault-sweeper', 'pause', {
      publicMessage: 'Paused while we check the board service',
    });
    await setStatus('double-side', 'pause');
    expect(r.decided).toMatchObject({ decision: 'approve', state: 'paused' });
    expect(r.decided.ref).toMatch(/^GS-\d{4}$/);

    // new bets / rounds are refused with a clear message (nothing booked); the kill-switch shape the web already understands
    const refused = await playerPost(p, '/games/vault-sweeper/rounds', {
      stake: '2.00',
      mines: 3,
      idempotencyKey: key(),
    }).expect(503);
    expect(refused.body.error.details).toMatchObject({
      flag: 'games.vault-sweeper.paused',
      reason: 'GAME_PAUSED',
      publicMessage: 'Paused while we check the board service',
    });
    const ds = await playerPost(p, '/games/double-side/bets', {
      stake: '1.00',
      params: { pick: 'tails' },
      idempotencyKey: key(),
    }).expect(503);
    expect(ds.body.error.details.reason).toBe('GAME_PAUSED');
    // status events are append-only as well (the trigger fires per row, so this is asserted once a row exists)
    await expect(
      t.prisma.$executeRaw`UPDATE game_status_events SET reason = 'edited'`,
    ).rejects.toThrow(/GP_APPEND_ONLY/);
    await expect(t.prisma.$executeRaw`DELETE FROM game_status_events`).rejects.toThrow(
      /GP_APPEND_ONLY/,
    );
    // the round that was already open can be played to its end (reveal + cash out), never cancelled or altered
    const rev = await playerPost(p, `/games/vault-sweeper/rounds/${opened.body.id}/reveal`, {
      tile: 0,
      idempotencyKey: key(),
    }).expect(200);
    if (rev.body.status === 'active') {
      await playerPost(p, `/games/vault-sweeper/rounds/${opened.body.id}/cashout`, {
        idempotencyKey: key(),
      }).expect(200);
    }
    // a replay of an accepted bet is still answered
    const replay = await playerPost(p, '/games/double-side/bets', {
      stake: '1.00',
      params: { pick: 'heads' },
      idempotencyKey: 'ds-before-pause',
    }).expect(201);
    expect(replay.body).toMatchObject({ id: placed.body.id, replayed: true });
    // the public catalogue says so
    expect(
      (await t.http().get('/games/double-side').expect(200)).body.play.availability,
    ).toMatchObject({ state: 'paused' });
    // Orbit Rush's pause answers before the round-window check
    await setStatus('orbit-rush', 'pause');
    const crash = await playerPost(p, '/games/orbit-rush/bets', {
      stake: '1.00',
      idempotencyKey: key(),
    }).expect(503);
    expect(crash.body.error.details.reason).toBe('GAME_PAUSED');

    // the admin page shows it
    const a = await actor('support', 'R. Duarte');
    const status = (await get(a, '/admin/games/status').expect(200)).body;
    expect(status.cards.find((c: { slug: string }) => c.slug === 'double-side')).toMatchObject({
      state: 'paused',
    });
    expect(status.capabilities.notAvailable).toContain('Cancel, re-run or replay a round');
    expect(status.health.paused).toBeGreaterThanOrEqual(3);

    // resume (dual-approved as well); pausing an already paused title is refused
    const again = await actor('super_admin', 'S. Iyer');
    await post(again, '/admin/games/status/double-side/requests', {
      action: 'pause',
      reason: 'Pause twice',
      mfaCode: '000000',
    }).expect(409);
    for (const slug of ['vault-sweeper', 'double-side', 'orbit-rush'])
      await setStatus(slug, 'resume');
    await playerPost(p, '/games/vault-sweeper/rounds', {
      stake: '2.00',
      mines: 3,
      idempotencyKey: key(),
    }).expect(201);
    await playerPost(p, '/games/double-side/bets', {
      stake: '1.00',
      params: { pick: 'tails' },
      idempotencyKey: key(),
    }).expect(201);
  });

  it('a maintenance window refuses new bets until it ends; resume ends it early; bad windows are refused', async () => {
    const p = await newPlayer(t);
    const requester = await actor('super_admin', 'S. Iyer');
    const past = new Date(Date.now() - 3_600_000).toISOString();
    await post(requester, '/admin/games/status/pinfall/requests', {
      action: 'maintenance',
      startsAt: past,
      endsAt: past,
      reason: 'Window in the past',
      mfaCode: '000000',
    }).expect(400);
    const end = new Date(Date.now() + 30 * 60_000).toISOString();
    const m = await setStatus('pinfall', 'maintenance', {
      endsAt: end,
      publicMessage: 'Deploying a certified build',
    });
    expect(m.decided).toMatchObject({ state: 'maintenance', endsAt: end });
    const refused = await playerPost(p, '/games/pinfall/bets', {
      stake: '1.00',
      params: { rows: 16, risk: 'medium' },
      idempotencyKey: key(),
    }).expect(503);
    expect(refused.body.error.details).toMatchObject({ reason: 'GAME_MAINTENANCE', until: end });
    const a = await actor('read_only', 'E. Auditor');
    const status = (await get(a, '/admin/games/status').expect(200)).body;
    expect(
      status.windows.find((w: { game: { slug: string } }) => w.game.slug === 'pinfall').active,
    ).toMatchObject({ until: end });
    await setStatus('pinfall', 'resume');
    await playerPost(p, '/games/pinfall/bets', {
      stake: '1.00',
      params: { rows: 16, risk: 'medium' },
      idempotencyKey: key(),
    }).expect(201);
  });
});

describe('ADM-G4 statistics, G5 rounds, G6 history, G7 provably fair logs', () => {
  let player: TestPlayer;
  let revealedBetId: string;
  let revealedRef: string;
  let sealedBetId: string;
  let sealedRef: string;
  let activeSeed: string;

  beforeAll(async () => {
    player = await newPlayer(t);
    // bets on a revealed pair (pool-dice) and on a still-sealed pair (double-side)
    for (let n = 0; n < 3; n++) await dice(player, '2.00').expect(201);
    const last = await dice(player, '2.00').expect(201);
    revealedBetId = last.body.id;
    revealedRef = last.body.ref;
    await playerPost(player, '/games/pool-dice/seeds/rotate', {}).expect(200);
    const sealed = await playerPost(player, '/games/double-side/bets', {
      stake: '3.00',
      params: { pick: 'heads' },
      idempotencyKey: key(),
    }).expect(201);
    sealedBetId = sealed.body.id;
    sealedRef = sealed.body.ref;
    const pair = await t.prisma.gameSession.findFirstOrThrow({
      where: { userId: player.userId, status: 'active', game: { slug: 'double-side' } },
    });
    activeSeed = decryptSecret(pair.serverSeedEnc!, t.app.get(AppConfig).totpKey);
  });

  it('G4: exact decimal aggregates per title, honest checks, distribution, audited CSV', async () => {
    const a = await actor('support', 'R. Duarte');
    const s = (await get(a, '/admin/games/stats?period=30d').expect(200)).body;
    expect(s).toMatchObject({ period: '30d', currency: 'DEMO', isDemo: true });
    const row = s.perTitle.find((p: { slug: string }) => p.slug === 'pool-dice');
    expect(row.bets).toBeGreaterThanOrEqual(4);
    expect(row.wagered).toMatch(/^\d+(\.\d+)?$/);
    expect(row.certifiedEdge).toBe('1.00');
    // realised edge = GGR ÷ wagered (2 dp)
    const expectedEdge = ((Number(row.ggr) / Number(row.wagered)) * 100).toFixed(2);
    expect(Math.abs(Number(row.realisedEdge) - Number(expectedEdge))).toBeLessThan(0.011);
    expect(['insufficient', 'in_tolerance', 'review']).toContain(row.check);
    expect(s.perTitle.find((p: { slug: string }) => p.slug === 'twenty-one').check).toBe(
      'not_compared',
    ); // decision-dependent
    expect(s.distribution.histogram).toHaveLength(20);
    expect(s.checks.map((c: { key: string }) => c.key)).toEqual([
      'realised_edge',
      'dice_uniform',
      'crash_distribution',
      'commits',
      'flags',
    ]);
    // The commitments check is a global audit of the shared test database (other specs insert fixture rows with their own
    // clocks), so it is cross-checked against an independent query; the rows THIS spec's engine flow created never violate it.
    const rawBad = await t.prisma.$queryRaw<{ bad: number }[]>`
      SELECT (
        (SELECT COUNT(*) FROM game_results r JOIN game_sessions s ON s.id = r.session_id WHERE r.created_at < s.created_at) +
        (SELECT COUNT(*) FROM crash_bets b JOIN crash_rounds r ON r.id = b.round_id WHERE b.created_at < r.betting_opens_at)
      )::int AS bad`;
    expect(s.checks.find((c: { key: string }) => c.key === 'commits').state).toBe(
      rawBad[0]!.bad === 0 ? 'in_tolerance' : 'review',
    );
    const ownBad = await t.prisma.$queryRaw<{ bad: number }[]>`
      SELECT COUNT(*) FILTER (WHERE r.created_at < s.created_at)::int AS bad
      FROM game_results r JOIN game_sessions s ON s.id = r.session_id WHERE r.user_id = ${player.userId}::uuid`;
    expect(ownBad[0]!.bad).toBe(0);
    expect(s.totals.wagered).toMatch(/^\d+(\.\d+)?$/);
    // an unknown period is a validation error
    await get(a, '/admin/games/stats?period=1y').expect(400);
  });

  it('G5: monitoring only — the live crash point is never exposed; flags are audit notes that change nothing', async () => {
    const a = await actor('support', 'R. Duarte');
    const r = (await get(a, '/admin/games/rounds').expect(200)).body;
    expect(r.controls.notAvailable).toEqual(
      expect.arrayContaining([
        'Edit a drawn number, card or crash point',
        'Settle a round by hand',
      ]),
    );
    expect(JSON.stringify(r)).not.toMatch(/crashPoint"\s*:\s*"[0-9]/);
    expect(r.kpis).toMatchObject({ idleHours: 6 });
    // an open Vault Sweeper round shows as an open round (no board, no mine positions)
    const open = await playerPost(player, '/games/vault-sweeper/rounds', {
      stake: '1.00',
      mines: 3,
      idempotencyKey: key(),
    }).expect(201);
    const r2 = (await get(a, '/admin/games/rounds').expect(200)).body;
    const row = r2.rows.find((x: { game: { slug: string } }) => x.game.slug === 'vault-sweeper');
    expect(row.phase.kind).toBe('open');
    const list = (await get(a, '/admin/games/rounds/vault-sweeper/open').expect(200)).body;
    expect(JSON.stringify(list)).not.toMatch(/board|mines":\s*\[/);
    expect(list.items.some((i: { id: string }) => i.id === open.body.id)).toBe(true);
    await playerPost(player, `/games/vault-sweeper/rounds/${open.body.id}/reveal`, {
      tile: 0,
      idempotencyKey: key(),
    });
    // flag for Compliance: a reason is required, it is audited, and nothing else changes
    // fx8 (security#0 / power#9): a flag is a WRITE to the hash-chained audit log — the read permission is not enough
    const auditRows = () => t.prisma.auditLog.count({ where: { action: 'games.round.flagged' } });
    const flagsBefore = await auditRows();
    const flagBody = { game: 'orbit-rush', ref: 'CR-1', reason: 'Read-only roles must not write audit rows' };
    for (const role of ['support', 'read_only'] as const) {
      const reader = await actor(role, `Reader ${role}`);
      const denied = await post(reader, '/admin/games/rounds/flags', flagBody).expect(403);
      expect(denied.body.error.details.missingPermissions).toEqual(['games.configure']);
      await get(reader, '/admin/games/rounds').expect(200); // reading flags stays on games.read
    }
    expect(await auditRows()).toBe(flagsBefore);
    const compliance = await actor('compliance', 'R. Duarte');
    await post(compliance, '/admin/games/rounds/flags', {
      game: 'orbit-rush',
      ref: 'CR-1',
      reason: 'x',
    }).expect(400);
    const stakeBefore = await t.prisma.gameResult.count();
    const flagged = await post(compliance, '/admin/games/rounds/flags', {
      game: 'orbit-rush',
      ref: 'CR-1',
      reason: 'Crash 1.00x streak to look at',
    }).expect(201);
    expect(flagged.body.auditSeq).toBeTruthy();
    expect(await t.prisma.gameResult.count()).toBe(stakeBefore);
    const row2 = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'games.round.flagged' },
      orderBy: { seq: 'desc' },
    });
    expect(row2).toMatchObject({ actorLabel: 'R. Duarte', targetId: 'orbit-rush' });
    expect((await get(a, '/admin/games/rounds').expect(200)).body.flags[0]).toMatchObject({
      game: 'orbit-rush',
      by: 'R. Duarte',
    });
  });

  it('G6: searchable append-only history with proof; a sealed server seed is never returned', async () => {
    const a = await actor('read_only', 'E. Auditor');
    const list = (await get(a, `/admin/games/history?game=pool-dice&q=${revealedRef}`).expect(200))
      .body;
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({
      ref: revealedRef,
      game: { slug: 'pool-dice' },
      status: 'settled',
      proof: { revealed: true, label: 'Seed revealed' },
    });
    expect(list.items[0].result.text).toMatch(/^Rolled \d+\.\d\d$/);
    const byHandle = (
      await get(a, `/admin/games/history?q=@${player.handle}&pageSize=50`).expect(200)
    ).body;
    expect(byHandle.total).toBeGreaterThanOrEqual(5);
    expect(
      (byHandle.items as { player: { handle: string } }[]).every(
        (i) => i.player.handle === player.handle,
      ),
    ).toBe(true);
    const byStake = (
      await get(a, `/admin/games/history?q=@${player.handle}&minStake=3.00`).expect(200)
    ).body;
    expect((byStake.items as { stake: string }[]).every((i) => Number(i.stake) >= 3)).toBe(true);
    await get(a, '/admin/games/history?minStake=3').expect(400);

    // revealed pair: the API re-derives the result and it matches
    const detail = (await get(a, `/admin/games/history/${revealedBetId}`).expect(200)).body;
    expect(detail.fairness).toMatchObject({ revealed: true, commitmentValid: true, matches: true });
    expect(detail.fairness.serverSeed).toMatch(/^[0-9a-f]{64}$/);
    expect(detail.ledger.length).toBeGreaterThan(0);
    // sealed pair: hash only, and the secret appears nowhere in any admin response
    const sealed = await get(a, `/admin/games/history/${sealedBetId}`).expect(200);
    expect(sealed.body.fairness).toMatchObject({
      revealed: false,
      serverSeed: null,
      matches: null,
    });
    expect(sealed.body.fairness.serverSeedHash).toMatch(/^[0-9a-f]{64}$/);
    const everything = [
      JSON.stringify(sealed.body),
      JSON.stringify(
        (await get(a, `/admin/games/history?q=@${player.handle}&pageSize=50`).expect(200)).body,
      ),
      JSON.stringify((await get(a, '/admin/games/pf/logs?pageSize=100').expect(200)).body),
      JSON.stringify((await get(a, '/admin/games/pf/summary').expect(200)).body),
      JSON.stringify(
        (await get(a, `/admin/games/pf/verify?game=double-side&ref=${sealedRef}`).expect(200)).body,
      ),
    ].join('\n');
    expect(everything).not.toContain(activeSeed);
    // the endpoint exposes no field that could carry it
    expect(everything).not.toMatch(/server_?seed_?enc|serverSeedEnc/);
  });

  it('G7: commit · reveal log, sampled re-derivation, the re-verify tool and the VRF panel (read-only)', async () => {
    const a = await actor('read_only', 'E. Auditor');
    const logs = (await get(a, `/admin/games/pf/logs?q=@${player.handle}&pageSize=50`).expect(200))
      .body;
    const kinds = (logs.items as { kind: string }[]).map((i) => i.kind);
    expect(kinds).toEqual(expect.arrayContaining(['seed_committed', 'seed_revealed']));
    for (const item of logs.items as {
      kind: string;
      status: string;
      revealedSeed: string | null;
      commitment: string;
    }[]) {
      expect(item.commitment).toMatch(/^[0-9a-f]{64}$/);
      if (item.kind === 'seed_committed') expect(item.revealedSeed).toBeNull();
      if (item.kind === 'seed_revealed') expect(item.revealedSeed).toMatch(/^[0-9a-f]{64}$/);
    }
    const revealedOnly = (
      await get(a, `/admin/games/pf/logs?event=seed_revealed&q=@${player.handle}`).expect(200)
    ).body;
    expect(
      (revealedOnly.items as { kind: string }[]).every((i) => i.kind === 'seed_revealed'),
    ).toBe(true);
    const sum = (await get(a, '/admin/games/pf/summary').expect(200)).body;
    expect(sum.seedPairsCommitted.value).toBeGreaterThan(0);
    expect(sum.integrity.mismatches).toBe(0);
    // global audit: equals an independent count (other specs' fixture rows may carry their own clocks); this spec's flow has none
    const rawViolations = await t.prisma.$queryRaw<{ bad: number }[]>`
      SELECT COUNT(*) FILTER (WHERE r.created_at < s.created_at)::int AS bad
      FROM game_results r JOIN game_sessions s ON s.id = r.session_id WHERE r.created_at >= now() - interval '30 days'`;
    expect(sum.committedBeforeFirstBet.violations).toBe(rawViolations[0]!.bad);
    const ownViolations = await t.prisma.$queryRaw<{ bad: number }[]>`
      SELECT COUNT(*) FILTER (WHERE r.created_at < s.created_at)::int AS bad
      FROM game_results r JOIN game_sessions s ON s.id = r.session_id WHERE r.user_id = ${player.userId}::uuid`;
    expect(ownViolations[0]!.bad).toBe(0);
    // re-verify tool
    const ok = (
      await get(a, `/admin/games/pf/verify?game=pool-dice&ref=${revealedRef}`).expect(200)
    ).body;
    expect(ok.fairness).toMatchObject({ revealed: true, commitmentValid: true, matches: true });
    await get(a, '/admin/games/pf/verify?game=pool-dice&ref=XX-1').expect(400);
    await get(a, '/admin/games/pf/verify?game=pool-dice&ref=D-999999999').expect(404);
    await get(a, '/admin/games/pf/verify?game=not-a-game&ref=D-1').expect(404);
    const vrf = (await get(a, '/admin/games/pf/vrf').expect(200)).body;
    expect(vrf.note).toMatch(/cannot request, re-request, reject or delay randomness/);
    // searching by a commitment prefix finds the pair's events
    const hash = (logs.items as { commitment: string }[])[0]!.commitment;
    const byHash = (await get(a, `/admin/games/pf/logs?q=${hash.slice(0, 12)}`).expect(200)).body;
    expect(byHash.total).toBeGreaterThan(0);
    // the PF routes cannot change randomness
    await t.http().post('/admin/games/pf/vrf/request').set(bearer(a.token)).send({}).expect(404);
  });

  it('exports are permissioned, masked, watermarked and written to the audit log with their filters', async () => {
    const compliance = await actor('compliance', 'K. Osei');
    await post(compliance, '/admin/games/exports', {
      dataset: 'history',
      reason: 'Compliance sample',
    }).expect(403);
    const admin = await actor('super_admin', 'S. Iyer');
    await post(admin, '/admin/games/exports', { dataset: 'history', reason: 'x' }).expect(400);
    const res = (
      await post(admin, '/admin/games/exports', {
        dataset: 'history',
        game: 'pool-dice',
        reason: 'Quarterly fairness review',
      }).expect(200)
    ).body;
    expect(res).toMatchObject({ format: 'csv', dataset: 'history' });
    expect(res.content).toMatch(/^# GLOBAL POOL · DEMO · games history/);
    expect(res.content).toContain('time_utc,bet_ref,game,player');
    expect(res.content).not.toContain(`@${player.handle}`); // masked
    expect(res.sha256).toMatch(/^[0-9a-f]{64}$/);
    const log = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'games.exported' },
      orderBy: { seq: 'desc' },
    });
    expect(log.metadata).toMatchObject({
      dataset: 'history',
      filters: { game: 'pool-dice' },
      sha256: res.sha256,
    });
    expect(log.reason).toBe('Quarterly fairness review');
    const stats = (
      await post(admin, '/admin/games/exports', {
        dataset: 'statistics',
        period: '7d',
        reason: 'Weekly numbers',
      }).expect(200)
    ).body;
    expect(stats.content).toContain('game,wagered_demo_credits,ggr_demo_credits');
    const pf = (
      await post(admin, '/admin/games/exports', {
        dataset: 'pf_logs',
        reason: 'Proof package for an auditor',
      }).expect(200)
    ).body;
    expect(pf.format).toBe('json');
    expect(pf.content).not.toContain(activeSeed);
  });
});

describe('the engine stays DEMO-only', () => {
  it('a configuration version has no currency or mode field, and the REAL_MONEY guard is unchanged', async () => {
    const player = await newPlayer(t);
    const res = await playerPost(player, '/games/pool-dice/bets', {
      stake: '1.00',
      currency: 'USDT',
      params: { target: '50.50', condition: 'over' },
      idempotencyKey: randomUUID(),
    }).expect(403);
    expect(res.body.error.code).toBe('REAL_MONEY_DISABLED');
    const cols = await t.prisma.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'game_config_versions'`;
    expect(cols.map((c) => c.column_name).join(',')).not.toMatch(
      /currency|mode|odds|edge|seed|payout|outcome/,
    );
  });
});

// ── fx12: verify wave 3 pass 2 ────────────────────────────────────────────────────────────────────────────────────
describe('fx12 (power#1): "not offered" refuses NEW stakes only — the player keeps history, seeds, open-round recovery, reveal, cash-out and verify', () => {
  it('a disabled Vault Sweeper keeps every read route and the open round; a new round answers 503 GAME_DISABLED', async () => {
    const p = await newPlayer(t);
    const opened = (
      await playerPost(p, '/games/vault-sweeper/rounds', { stake: '2.00', mines: 3, idempotencyKey: key() }).expect(201)
    ).body as { id: string };
    const settled = (
      await dice(p, '1.00').expect(201)
    ).body as { id: string };
    await changeConfig('vault-sweeper', { enabled: false });
    try {
      // the catalogue flag is untouched (no mirroring): only the configuration in force says "not offered"
      expect((await t.prisma.game.findUniqueOrThrow({ where: { slug: 'vault-sweeper' } })).enabled).toBe(true);
      const refused = await playerPost(p, '/games/vault-sweeper/rounds', { stake: '1.00', mines: 3, idempotencyKey: key() }).expect(503);
      expect(refused.body.error.details).toMatchObject({ reason: 'GAME_DISABLED', game: 'vault-sweeper' });
      // lobby: hidden; the title page still loads and says why
      expect((await t.http().get('/games').expect(200)).body.map((g: { slug: string }) => g.slug)).not.toContain('vault-sweeper');
      expect((await t.http().get('/games/vault-sweeper').expect(200)).body.play.availability).toMatchObject({ state: 'disabled' });
      // the player's own routes (these answered 404 before)
      const cur = await t.http().get('/games/vault-sweeper/rounds/current').set(bearer(p.token)).expect(200);
      expect(cur.body.active).toMatchObject({ id: opened.id, status: 'active' });
      await t.http().get('/games/vault-sweeper/bets').set(bearer(p.token)).expect(200);
      expect((await t.http().get('/games/vault-sweeper/seeds').set(bearer(p.token)).expect(200)).body.active.status).toBe('active');
      // reveal + cash-out of the open round still work (by id), and a settled bet is verifiable
      const rev = (await playerPost(p, `/games/vault-sweeper/rounds/${opened.id}/reveal`, { tile: 0, idempotencyKey: key() }).expect(200)).body as { status: string };
      if (rev.status === 'active') await playerPost(p, `/games/vault-sweeper/rounds/${opened.id}/cashout`, { idempotencyKey: key() }).expect(200);
      await t.http().get(`/games/bets/${opened.id}/verify`).set(bearer(p.token)).expect(200);
      // seeds rotate (nothing open now) and the other title's history is untouched
      await playerPost(p, '/games/vault-sweeper/seeds/rotate', {}).expect(200);
      await t.http().get('/games/pool-dice/bets').set(bearer(p.token)).expect(200);
      expect(settled.id).toBeTruthy();
    } finally {
      await changeConfig('vault-sweeper', { enabled: true });
    }
    await playerPost(p, '/games/vault-sweeper/rounds', { stake: '1.00', mines: 3, idempotencyKey: key() }).expect(201);
    expect((await t.http().get('/games').expect(200)).body.map((g: { slug: string }) => g.slug)).toContain('vault-sweeper');
  });

  it('a disabled instant title keeps its history and seeds too (Skyline)', async () => {
    const p = await newPlayer(t);
    await playerPost(p, '/games/skyline/bets', { stake: '1.00', params: { target: '2.00' }, idempotencyKey: key() }).expect(201);
    await changeConfig('skyline', { enabled: false });
    try {
      const refused = await playerPost(p, '/games/skyline/bets', { stake: '1.00', params: { target: '2.00' }, idempotencyKey: key() }).expect(503);
      expect(refused.body.error.details.reason).toBe('GAME_DISABLED');
      expect((await t.http().get('/games/skyline/bets').set(bearer(p.token)).expect(200)).body.items).toHaveLength(1);
      await t.http().get('/games/skyline/seeds').set(bearer(p.token)).expect(200);
      await playerPost(p, '/games/skyline/seeds/rotate', {}).expect(200);
    } finally {
      await changeConfig('skyline', { enabled: true });
    }
  });

  it('the game status publicMessage refuses links and wallet addresses (fx12, security#5)', async () => {
    const requester = await actor('super_admin', 'S. Message');
    for (const publicMessage of ['Paused. Claim your refund at https://evil.example/claim', 'evil[.]example/claim', 'Send funds to 0x' + 'ab12'.repeat(10)]) {
      await post(requester, '/admin/games/status/skyline/requests', { action: 'pause', publicMessage, reason: 'E2E: probe text', mfaCode: await requester.code() }).expect(400);
    }
  });
});

describe('fx12 (security#3): the per-admin flag limit holds under parallel requests', () => {
  it('15 parallel notes by one admin write at most 10 audit rows (the old count-then-insert wrote all 15); the note text says nobody was told', async () => {
    const compliance = await actor('compliance', 'C. Parallel');
    const body = { game: 'orbit-rush', ref: 'CR-1', reason: 'Parallel burst probe' };
    const rows = () => t.prisma.auditLog.count({ where: { action: 'games.round.flagged', actorId: compliance.id } });
    const results = await Promise.all(Array.from({ length: 15 }, () => post(compliance, '/admin/games/rounds/flags', body)));
    const created = results.filter((r) => r.status === 201);
    const limited = results.filter((r) => r.status === 429);
    expect(created.length).toBe(10);
    expect(limited.length).toBe(5);
    expect(await rows()).toBe(10);
    expect(created[0]!.body.note).toBe('Recorded in the audit log. Nobody was notified. Nothing about the round changed.');
    const row = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'games.round.flagged', actorId: compliance.id }, orderBy: { seq: 'desc' } });
    expect(JSON.stringify(row.metadata)).not.toMatch(/Compliance review/);
  });
});

describe('fx12 (power#9): a decision claims the request only while it has not lapsed', () => {
  it('a request that lapses between the expiry check and the claim (during the fresh-code check) is NOT approved and changes nothing', async () => {
    const svc = t.app.get(GameConfigAdminService);
    const e = await changeConfig('double-side', { maxBet: '90.00' }, { approve: false });
    const approver = await actor('compliance', 'C. Late');
    // it lapses in 700 ms: the expiry pre-check passes, the (slow) code check outlasts the deadline, the claim must refuse
    await tamperApprovals(t.prisma, (db) =>
      db.$executeRaw`UPDATE admin_approvals SET payload = jsonb_set(payload, '{expiresAt}', to_jsonb(${new Date(Date.now() + 700).toISOString()}::text)) WHERE id = ${e.proposed.approvalId}::uuid`,
    );
    const slow = vi.spyOn(svc['security'], 'assertSensitive').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 1_400));
      return PERMISSION_POLICY['games.configure'];
    });
    try {
      const res = await post(approver, `/admin/games/requests/${e.proposed.approvalId}/decision`, {
        decision: 'approve',
        reason: 'E2E: deciding at the very last moment',
        mfaCode: '123456',
      });
      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/expired/);
    } finally {
      slow.mockRestore();
    }
    const row = await t.prisma.adminApproval.findUniqueOrThrow({ where: { id: e.proposed.approvalId } });
    expect(row.status).toBe('pending'); // the claim refused, so the row was not decided …
    expect(row.decidedByAdminId).toBeNull();
    const page = (await get(approver, '/admin/games/config/double-side').expect(200)).body;
    expect(page.inForce.settings.maxBet).not.toBe('90.00'); // … and nothing was applied
    // lazy expiry then closes it (and nobody can approve it afterwards)
    await post(approver, `/admin/games/requests/${e.proposed.approvalId}/decision`, { decision: 'approve', reason: 'E2E: too late now', mfaCode: await approver.code() }).expect(409);
    expect((await t.prisma.adminApproval.findUniqueOrThrow({ where: { id: e.proposed.approvalId } })).status).toBe('expired');
  });
});
