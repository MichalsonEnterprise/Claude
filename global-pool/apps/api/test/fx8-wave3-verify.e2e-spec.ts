/**
 * fx8 — fixes of the wave-3 admin verification (docs/reports-p1-interfaces-web-admin-verify1.json), proven against the real app.
 * Every test here FAILS on the code that was verified and passes on the fix:
 *
 *  · power#0   a request-location region block cannot be bypassed by the URL spelling, on EVERY stake-placing route
 *  · power#5   a module request is withdrawn at its own endpoint (generic withdraw: 400 + decideAt / withdrawAt)
 *  · power#6   "one open request per target": two parallel proposals -> exactly one 201, the other 409
 *  · power#16  expiring several lapsed requests: one UPDATE, one audit row each, chain still valid
 *  · power#9 / security#0   the flag route is a write (games.configure) with a per-admin rate limit
 *  · security#7 / runner#0   public status text refuses links and wallet addresses; maintenance cannot announce withdrawals
 *  · runner#12  server-side blockchain exports (audited, formula-guarded)
 *  · truth#9    honest health checks (named queries, no hard-coded "ok")
 *  · runner#5   pf_logs export masks handles
 */
import { DEMO } from '@gp/shared/demo';
import { FAIR_GAME_SLUGS, type defaultGameSettings } from '@gp/shared/fair';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PublicStatusService } from '../src/modules/public-status/public-status.service';
import { createAdmin, adminLogin, bearer, createTestApp, ensureChainChecked, newPlayer, totp, uid, type TestApp } from './helpers';

let t: TestApp;

interface Actor {
  id: string;
  name: string;
  token: string;
  /** A fresh authenticator code every time: each accepted step is remembered, so the stored step is reset first. */
  mfa: () => Promise<string>;
}
async function actor(role: Parameters<typeof createAdmin>[1], name: string): Promise<Actor> {
  const admin = await createAdmin(t, role, name);
  const token = await adminLogin(t, admin, 0);
  return {
    id: admin.id,
    name,
    token,
    mfa: async () => {
      await t.prisma.totpSecret.updateMany({ where: { adminUserId: admin.id }, data: { lastUsedStep: null } });
      return totp(admin.secret, 0);
    },
  };
}
const get = (a: Actor, path: string) => t.http().get(path).set(bearer(a.token));
const post = (a: Actor, path: string, body: Record<string, unknown> = {}) =>
  t.http().post(path).set(bearer(a.token)).send(body);
/** POST with a fresh authenticator code; chainable like supertest (`.expect(status)`). */
function postMfa(a: Actor, path: string, body: Record<string, unknown> = {}) {
  const p = (async () => post(a, path, { ...body, mfaCode: await a.mfa() }))();
  return Object.assign(p, {
    expect: async (status: number) => {
      const res = await p;
      expect(res.status, `POST ${path} → ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`).toBe(status);
      return res;
    },
  });
}
const idem = () => `fx8-${uid()}${uid()}`;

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
}

let requester: Actor; // super admin
let approver: Actor; // compliance

beforeAll(async () => {
  t = await createTestApp();
  await ensureGames();
  [requester, approver] = await Promise.all([actor('super_admin', 'S. Fx8'), actor('compliance', 'C. Fx8')]);
  // free every open games request a previous run may have left (one open request per game)
  await t.prisma.adminApproval.updateMany({
    where: { action: { in: ['games.config.change', 'games.status.change'] }, status: 'pending' },
    data: { status: 'cancelled' },
  });
}, 120_000);

afterAll(async () => {
  await t?.close();
});

/** Propose + approve a configuration version for one game (two different admins). */
async function setConfig(slug: string, patch: Partial<ReturnType<typeof defaultGameSettings>>) {
  const page = (await get(requester, `/admin/games/config/${slug}`).expect(200)).body;
  const settings = { ...(page.inForce.settings as object), ...patch };
  const proposed = await postMfa(requester, `/admin/games/config/${slug}/changes`, {
    settings,
    baseVersion: page.inForce.version,
    reason: 'fx8 e2e: change the regions switched off',
  }).expect(201);
  await postMfa(approver, `/admin/games/requests/${proposed.body.approvalId}/decision`, {
    decision: 'approve',
    reason: 'fx8 e2e: inside the bounds',
  }).expect(200);
}

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('power#0 · the request-location region block holds for every URL spelling on every stake-placing route', () => {
  /** [slug, canonical path, body]. The game-specific params are not needed: the region check runs before the engine rules. */
  const ROUTES: [string, string, Record<string, unknown>][] = [
    ['pool-dice', '/games/pool-dice/bets', { stake: '1.00', params: { target: '50.50', condition: 'over' } }],
    ['double-side', '/games/double-side/bets', { stake: '1.00', params: { pick: 'heads' } }],
    ['pool-roulette', '/games/pool-roulette/bets', { params: { bets: [{ type: 'red', amount: '1.00' }] } }],
    ['skyline', '/games/skyline/bets', { stake: '1.00', params: { target: '2.00' } }],
    ['fortune-ring', '/games/fortune-ring/bets', { stake: '1.00', params: { risk: 'low', segments: 10 } }],
    ['pool-keno', '/games/pool-keno/bets', { stake: '1.00', params: { picks: [1, 2, 3], risk: 'classic' } }],
    ['pinfall', '/games/pinfall/bets', { stake: '1.00', params: { rows: 8, risk: 'low' } }],
    ['twenty-one', '/games/twenty-one/hands', { stake: '1.00' }],
    ['vault-sweeper', '/games/vault-sweeper/rounds', { stake: '1.00', mines: 3 }],
    ['high-card', '/games/high-card/rounds', { stake: '1.00' }],
    ['orbit-rush', '/games/orbit-rush/bets', { stake: '1.00' }],
  ];
  /** The same route as Express resolves it: case-insensitive, trailing slash tolerated, doubled slash (a proxy artefact). */
  const spellings = (path: string) => [
    path,
    path.replace('/games/', '/GAMES/'), // the finding's /GAMES/pool-dice/bets
    path.replace('/games/', '/Games/').replace(/\/(bets|hands|rounds)$/, (m) => `/${m[1]!.toUpperCase()}${m.slice(2)}`), // /Games/pool-dice/Bets
    `/${path}`, // //games/…
    `${path}/`, // trailing slash
    path.toUpperCase(), // the slug itself is case-sensitive in the service: a safe 404 there, 451 at the edge
  ];

  it('is refused (451 GAME_REGION_BLOCKED) in every spelling, books nothing, and the bet is accepted again once the region is switched on', async () => {
    expect(ROUTES.map((r) => r[0]).sort()).toEqual([...FAIR_GAME_SLUGS].sort()); // every engine title, none forgotten
    const player = await newPlayer(t);
    // declared country DE (permitted): ONLY the request location (the dev override PT in this environment) can block
    await t.prisma.userProfile.update({ where: { userId: player.userId }, data: { country: 'DE' } });
    const betsBefore = await t.prisma.gameResult.count({ where: { userId: player.userId } });
    const crashBefore = await t.prisma.crashBet.count({ where: { userId: player.userId } });

    for (const [slug] of ROUTES) await setConfig(slug, { blockedRegions: ['PT'] });
    try {
      for (const [slug, path, body] of ROUTES) {
        for (const spelled of spellings(path)) {
          const res = await t
            .http()
            .post(spelled)
            .set(bearer(player.token))
            .send({ ...body, idempotencyKey: idem() });
          // Express does not route a DOUBLED leading slash at all (404: it never reaches a controller, so nothing can be booked);
          // every spelling it DOES route must be refused for the region
          if (spelled.startsWith('//') || spelled === path.toUpperCase()) {
            expect([404, 451], `${slug} ${spelled} → ${res.status}`).toContain(res.status);
            if (res.status === 404) continue;
          }
          expect(res.status, `${slug} ${spelled} → ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`).toBe(451);
          expect(res.body.error.details, `${slug} ${spelled}`).toMatchObject({ reason: 'GAME_REGION_BLOCKED', game: slug });
        }
      }
      expect(await t.prisma.gameResult.count({ where: { userId: player.userId } })).toBe(betsBefore);
      expect(await t.prisma.crashBet.count({ where: { userId: player.userId } })).toBe(crashBefore);
    } finally {
      for (const [slug] of ROUTES) await setConfig(slug, { blockedRegions: [] });
    }
    // the block lifted: the same bet in the SAME odd spelling is placed (so the 451 above was the region rule, nothing else)
    const ok = await t
      .http()
      .post('/GAMES/pool-dice/Bets')
      .set(bearer(player.token))
      .send({ stake: '1.00', params: { target: '50.50', condition: 'over' }, idempotencyKey: idem() });
    expect(ok.status).toBe(201);
  }, 600_000);

  it('region codes of a game version must be real ISO 3166-1 codes (ZZ is refused)', async () => {
    const page = (await get(requester, '/admin/games/config/pool-dice').expect(200)).body;
    const res = await postMfa(requester, '/admin/games/config/pool-dice/changes', {
      settings: { ...page.inForce.settings, blockedRegions: ['ZZ'] },
      baseVersion: page.inForce.version,
      reason: 'fx8 e2e: a made-up region',
    }).expect(400);
    expect(JSON.stringify(res.body)).toMatch(/ISO 3166-1/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('power#5 / truth#19 · requests another module owns', () => {
  it('the generic withdraw refuses a games request (400 + where to withdraw it); the module endpoint withdraws it with its own audit action', async () => {
    const proposed = await postMfa(requester, '/admin/games/status/skyline/requests', {
      action: 'pause',
      reason: 'fx8 e2e: pause to test the withdraw route',
    }).expect(201);
    const id = proposed.body.approvalId as string;
    const generic = await post(requester, `/admin/approvals/${id}/withdraw`, { reason: 'Withdrawing via the generic route' }).expect(400);
    expect(generic.body.error.details).toMatchObject({
      decideAt: '/admin/games/status?game=skyline',
      withdrawAt: `/admin/games/requests/${id}/withdraw`,
    });
    expect((await t.prisma.adminApproval.findUniqueOrThrow({ where: { id } })).status).toBe('pending');
    // approve / reject through the generic route were already refused; the requester now sees "You requested"
    const inbox = (await get(requester, '/admin/approvals/inbox?view=open').expect(200)).body;
    expect(inbox.items.find((i: { id: string }) => i.id === id)).toMatchObject({ yourRole: 'requester', decideAt: expect.any(String) });
    const other = (await get(approver, '/admin/approvals/inbox?view=open').expect(200)).body;
    expect(other.items.find((i: { id: string }) => i.id === id)).toMatchObject({ yourRole: 'external' });
    const support = await actor('support', 'R. Fx8 Support');
    const none = (await get(support, '/admin/approvals/inbox?view=open').expect(200)).body;
    expect(none.items.find((i: { id: string }) => i.id === id)?.yourRole ?? 'hidden').toMatch(/not_eligible|hidden/);
    // the module's own endpoint does the job, with the module's own audit action
    await post(requester, `/admin/games/requests/${id}/withdraw`, { reason: 'Withdrawn at the games endpoint' }).expect(200);
    expect((await t.prisma.adminApproval.findUniqueOrThrow({ where: { id } })).status).toBe('cancelled');
    const actions = (await t.prisma.auditLog.findMany({ where: { metadata: { path: ['approvalId'], equals: id } }, orderBy: { seq: 'asc' } })).map((a) => a.action);
    expect(actions).toContain('games.request.withdrawn');
    expect(actions).not.toContain('approval.withdrawn');
  });

  it('a native four-eyes request is still withdrawn through the generic route (and so is a circuit-breaker request)', async () => {
    const breaker = await t.prisma.adminApproval.create({
      data: {
        action: 'pool.entries.pause',
        targetType: 'feature_flag',
        targetId: 'pool.entries.enabled',
        requestedByAdminId: requester.id,
        requestReason: 'fx8 e2e breaker drill',
        payload: { decideAt: '/admin/pool/policy', expiresAt: new Date(Date.now() + 600_000).toISOString() },
      },
    });
    await post(requester, `/admin/approvals/${breaker.id}/withdraw`, { reason: 'Withdrawing my own breaker request' }).expect(200);
    expect((await t.prisma.adminApproval.findUniqueOrThrow({ where: { id: breaker.id } })).status).toBe('cancelled');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('power#6 · one open request per target holds under concurrency', () => {
  it('two parallel status requests for one game: exactly one 201, the other 409 OPEN_REQUEST', async () => {
    const a = await actor('super_admin', 'S. Parallel A');
    const b = await actor('super_admin', 'S. Parallel B');
    const body = (n: string) => ({ action: 'pause', reason: `fx8 e2e parallel proposal ${n}` });
    const [r1, r2] = await Promise.all([
      postMfa(a, '/admin/games/status/pinfall/requests', body('A')),
      postMfa(b, '/admin/games/status/pinfall/requests', body('B')),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    expect(loser.body.error.details).toMatchObject({ reason: 'OPEN_REQUEST' });
    const open = await t.prisma.adminApproval.findMany({ where: { action: 'games.status.change', targetId: 'pinfall', status: 'pending' } });
    expect(open).toHaveLength(1);
    await t.prisma.adminApproval.updateMany({ where: { id: open[0]!.id }, data: { status: 'cancelled' } });
  });

  it('two parallel configuration proposals and two parallel generic change requests (geo, maintenance) behave the same', async () => {
    const a = await actor('super_admin', 'S. Parallel C');
    const b = await actor('super_admin', 'S. Parallel D');
    const page = (await get(a, '/admin/games/config/skyline').expect(200)).body;
    const cfg = (n: string) => ({
      settings: { ...page.inForce.settings, maxBet: n },
      baseVersion: page.inForce.version,
      reason: `fx8 e2e parallel config ${n}`,
    });
    const [c1, c2] = await Promise.all([
      postMfa(a, '/admin/games/config/skyline/changes', cfg('900.00')),
      postMfa(b, '/admin/games/config/skyline/changes', cfg('800.00')),
    ]);
    expect([c1.status, c2.status].sort()).toEqual([201, 409]);
    await t.prisma.adminApproval.updateMany({ where: { action: 'games.config.change', targetId: 'skyline', status: 'pending' }, data: { status: 'cancelled' } });

    await t.prisma.adminApproval.updateMany({ where: { action: 'compliance.geo_rule.change', targetId: 'NZ', status: 'pending' }, data: { status: 'cancelled' } });
    const geo = (who: Actor, n: string) =>
      postMfa(who, '/admin/compliance/restricted-countries/changes', {
        countryCode: 'NZ',
        change: 'restrict',
        reason: `fx8 e2e parallel geo proposal ${n}`,
        idempotencyKey: idem(),
      });
    const g1 = await actor('compliance', 'C. Parallel E');
    const g2 = await actor('compliance', 'C. Parallel F');
    const [r1, r2] = await Promise.all([geo(g1, 'E'), geo(g2, 'F')]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    expect(await t.prisma.adminApproval.count({ where: { action: 'compliance.geo_rule.change', targetId: 'NZ', status: 'pending' } })).toBe(1);
    await t.prisma.adminApproval.updateMany({ where: { action: 'compliance.geo_rule.change', targetId: 'NZ', status: 'pending' }, data: { status: 'cancelled' } });
  });

  it('two parallel blockchain address proposals for one entry: one 201, one 409', async () => {
    const f1 = await actor('finance', 'A. Parallel G');
    const f2 = await actor('compliance', 'C. Parallel H');
    await t.prisma.adminApproval.updateMany({ where: { action: 'chain.address.change', status: 'pending' }, data: { status: 'cancelled' } });
    const propose = (who: Actor, addr: string) =>
      postMfa(who, '/admin/blockchain/address-changes', {
        entryKey: 'signer_keeper',
        newAddress: addr,
        reason: 'fx8 e2e parallel address proposal',
        idempotencyKey: idem(),
      });
    const [r1, r2] = await Promise.all([
      propose(f1, '0x1111111111111111111111111111111111111111'),
      propose(f2, '0x2222222222222222222222222222222222222222'),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    await t.prisma.adminApproval.updateMany({ where: { action: 'chain.address.change', status: 'pending' }, data: { status: 'cancelled' } });
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('power#16 · expiring several lapsed requests', () => {
  it('marks every lapsed request expired in one statement, writes ONE audit row each, and the chain still verifies', async () => {
    const past = new Date(Date.now() - 3_600_000).toISOString();
    const mk = (target: string) =>
      t.prisma.adminApproval.create({
        data: {
          action: 'games.status.change',
          targetType: 'game_status',
          targetId: target,
          requestedByAdminId: requester.id,
          requestReason: 'fx8 e2e lapsed request',
          payload: { action: 'pause', startsAt: null, endsAt: null, publicMessage: null, expiresAt: past, decideAt: `/admin/games/status?game=${target}` },
        },
      });
    const [one, two] = await Promise.all([mk('fortune-ring'), mk('pool-keno')]);
    // any call that sweeps this module's requests expires them (here: the module's own list)
    await get(approver, '/admin/games/requests').expect(200);
    const rows = await t.prisma.adminApproval.findMany({ where: { id: { in: [one.id, two.id] } } });
    expect(rows.map((r) => r.status)).toEqual(['expired', 'expired']);
    const audit = await t.prisma.auditLog.findMany({ where: { action: 'approval.expired', targetType: 'game_status' } });
    const mine = audit.filter((a) => [one.id, two.id].includes((a.metadata as { approvalId: string }).approvalId));
    expect(mine).toHaveLength(2);
    // sweeping again expires nothing twice
    await get(approver, '/admin/games/requests').expect(200);
    const again = await t.prisma.auditLog.count({ where: { action: 'approval.expired', targetId: { in: ['fortune-ring', 'pool-keno'] } } });
    expect(again).toBeGreaterThanOrEqual(2);
    expect(await t.prisma.auditLog.count({ where: { action: 'approval.expired', metadata: { path: ['approvalId'], equals: one.id } } })).toBe(1);
    await ensureChainChecked(t);
    expect(((await t.http().get('/admin/audit-logs/verify').set(bearer(approver.token)).expect(200)).body as { ok: boolean }).ok).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('power#9 / security#0 · flagging a round is a write with a limit', () => {
  it('needs games.configure, and is limited per admin', async () => {
    const limited = await actor('compliance', 'C. Flagger');
    const body = (n: number) => ({ game: 'orbit-rush', ref: `CR-${n}`, reason: `fx8 e2e flag ${n}` });
    let ok = 0;
    for (let i = 0; i < 10; i += 1) {
      const res = await post(limited, '/admin/games/rounds/flags', body(i));
      if (res.status === 201) ok += 1;
    }
    expect(ok).toBe(10);
    const over = await post(limited, '/admin/games/rounds/flags', body(11)).expect(429);
    expect(over.body.error.details).toMatchObject({ limit: 10, windowMinutes: 10 });
    // another admin has an allowance of their own
    const other = await actor('super_admin', 'S. Flagger');
    await post(other, '/admin/games/rounds/flags', body(1)).expect(201);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('runner#0 / security#7 · public status text', () => {
  const maintenance = (over: Record<string, unknown> = {}) => ({
    value: {
      active: true,
      title: 'Planned upgrade',
      message: 'We are upgrading the platform.',
      startsAt: null,
      endsAt: new Date(Date.now() + 3_600_000).toISOString(),
      affects: ['games'],
      ...over,
    },
    reason: 'fx8 e2e maintenance request',
    idempotencyKey: idem(),
  });

  it('maintenance may not name withdrawals (400): the product never obstructs a withdrawal', async () => {
    await postMfa(requester, '/admin/system/config/maintenance-requests', maintenance({ affects: ['games', 'withdrawals'] })).expect(400);
    expect(await t.prisma.adminApproval.count({ where: { action: 'system.maintenance.change', status: 'pending' } })).toBe(0);
    const created = await postMfa(requester, '/admin/system/config/maintenance-requests', maintenance()).expect(201);
    await post(requester, `/admin/system/requests/${created.body.request.id}/withdraw`, { reason: 'Only a validation test' }).expect(200);
  });

  it('banner messages, the web state and incidents refuse links and wallet addresses (plain text only)', async () => {
    const version = ((await get(requester, '/admin/system/config').expect(200)).body.notices.meta.version ?? null) as number | null;
    const note = (message: string) => ({
      notices: [{ id: `n-${uid()}`, kind: 'info', title: 'Notice', message, startsAt: null, endsAt: null, showFrom: null, components: [] }],
      expectedVersion: version,
      reason: 'fx8 e2e notice text',
    });
    const put = async (path: string, body: Record<string, unknown>) => t.http().put(path).set(bearer(requester.token)).send({ ...body, mfaCode: await requester.mfa() });
    for (const bad of [
      'Deposit now at https://phish.example/claim',
      'Send funds to 0x1111111111111111111111111111111111111111 to be safe',
      'Visit www.pool-bonus.com today',
      'Use bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq for the refund',
    ]) {
      const res = await put('/admin/system/config/notices', note(bad));
      expect(res.status, bad).toBe(400);
    }
    expect((await put('/admin/system/config/web-component', { status: 'degraded', note: 'See https://evil.example', expectedVersion: null, reason: 'fx8 e2e web note' })).status).toBe(400);
    const incident = await postMfa(requester, '/admin/system/config/incidents', {
      title: 'Delays on deposits',
      summary: 'Details at http://status.example.net/inc/1',
      status: 'investigating',
      impact: 'minor',
      components: ['deposits'],
      message: 'We are looking into it.',
      reason: 'fx8 e2e incident text',
      idempotencyKey: idem(),
    });
    expect(incident.status).toBe(400);
    // plain text is fine
    const okRes = await put('/admin/system/config/notices', note('Short maintenance on Thursday 22:00 UTC, about 20 minutes.'));
    expect(okRes.status).toBe(200);
    t.app.get(PublicStatusService).invalidate();
    // and it is removed again (version compare-and-set)
    const cfg = (await get(requester, '/admin/system/config').expect(200)).body;
    await t.http().put('/admin/system/config/notices').set(bearer(requester.token)).send({ notices: [], expectedVersion: cfg.notices.meta.version, reason: 'fx8 e2e cleanup', mfaCode: await requester.mfa() }).expect(200);
  });

  it('GET /admin/system/config says when the web state was never set', async () => {
    const cfg = (await get(requester, '/admin/system/config').expect(200)).body;
    expect(cfg.webComponent).toHaveProperty('neverSet');
    expect(cfg.webComponent.sourceLabel).toMatch(/^Operator-reported/);
    if (cfg.webComponent.meta.version === null) {
      expect(cfg.webComponent.neverSet).toBe(true);
      expect(cfg.webComponent.sourceLabel).toMatch(/never set/);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('runner#12 · server-side blockchain exports', () => {
  it('exports the address book and the events with a reason, a watermark, a checksum and ONE audit row', async () => {
    const finance = await actor('finance', 'A. Fx8 Finance');
    const support = await actor('support', 'R. Fx8 Support');
    const marketing = await actor('marketing', 'L. Fx8 Marketing');
    await post(marketing, '/admin/blockchain/exports', { dataset: 'addresses', reason: 'Marketing has no chain access' }).expect(403);
    const noExport = await post(support, '/admin/blockchain/exports', { dataset: 'addresses', reason: 'Support cannot export' }).expect(403);
    expect(noExport.body.error.details.missingPermissions).toEqual(['reports.export']);
    await post(finance, '/admin/blockchain/exports', { dataset: 'addresses', reason: 'x' }).expect(400); // a real reason
    await post(finance, '/admin/blockchain/exports', { dataset: 'secrets', reason: 'Not a dataset' }).expect(400);
    const before = await t.prisma.auditLog.count({ where: { action: 'chain.exported' } });
    const res = (await post(finance, '/admin/blockchain/exports', { dataset: 'addresses', reason: 'Quarterly address book review' }).expect(201)).body;
    expect(res).toMatchObject({ dataset: 'addresses', contentType: 'text/csv; charset=utf-8' });
    expect(res.csv.split('\r\n')[0]).toMatch(/^# GLOBAL POOL · DEMO · blockchain addresses · exported .* by A\. Fx8 Finance$/);
    expect(res.csv).toContain('key,label,type,config_slot,address,shares_operator_key,description');
    expect(res.csv).toContain('pool_contract');
    expect(res.csv).not.toMatch(/PRIVATE_KEY|0x[0-9a-fA-F]{64}\b/); // config slots are names only, never a key
    const { createHash } = await import('node:crypto');
    expect(res.sha256).toBe(createHash('sha256').update(res.csv, 'utf8').digest('hex'));
    expect(await t.prisma.auditLog.count({ where: { action: 'chain.exported' } })).toBe(before + 1);
    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'chain.exported' }, orderBy: { seq: 'desc' } });
    expect(audit).toMatchObject({ actorLabel: 'A. Fx8 Finance', reason: 'Quarterly address book review' });
    expect(audit.metadata).toMatchObject({ dataset: 'addresses', sha256: res.sha256 });
    const events = (await post(finance, '/admin/blockchain/exports', { dataset: 'events', days: 30, reason: 'Month-end events review' }).expect(201)).body;
    expect(events.csv).toContain('at,event,category,source,status,round,block,tx_hash,summary,demo');
    expect(await t.prisma.auditLog.count({ where: { action: 'chain.exported' } })).toBe(before + 2);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('truth#9 · honest engine checks', () => {
  it('names what each check looks at; "seed pairs" is derived from a query, never a literal ok', async () => {
    const status = (await get(requester, '/admin/games/status').expect(200)).body;
    const checks = Object.fromEntries((status.checks as { key: string; label: string; tone: string; detail: string }[]).map((c) => [c.key, c]));
    expect(checks.settlement!.detail).toMatch(
      /^(No Orbit Rush bet is unsettled after a crash and no stateful round has been idle for 6 h|\d+ Orbit Rush bet\(s\) unsettled after the crash · \d+ stateful round\(s\) idle for over 6 h)$/,
    );
    expect(checks.crash_loop!.label).toBe('Orbit Rush round activity');
    expect(checks.crash_loop!.detail).toMatch(/last round activity less than 60 s ago|No round activity in the last 60 s/);
    expect(checks.seed_pairs!.detail).toMatch(/stored commitment hash|no valid stored commitment hash/);
    expect(status.health).toHaveProperty('acceptingNewBets');
    // a corrupted pair (no commitment hash) turns the check amber — proving it is a real query
    const player = await newPlayer(t);
    const pair = await t.prisma.gameSession.create({
      data: { userId: player.userId, gameId: (await t.prisma.game.findFirstOrThrow({ where: { slug: 'pool-dice' } })).id, status: 'active', serverSeedHash: 'not-a-hash', clientSeed: 'fx8-test', nonce: 0 },
    });
    const after = (await get(requester, '/admin/games/status').expect(200)).body;
    expect((after.checks as { key: string; tone: string }[]).find((c) => c.key === 'seed_pairs')!.tone).toBe('warning');
    await t.prisma.gameSession.update({ where: { id: pair.id }, data: { status: 'finished', endedAt: new Date() } });
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('runner#5 · the pf_logs export masks player handles', () => {
  it('carries n•••, never the full handle', async () => {
    const player = await newPlayer(t);
    const handle = `fx8handle${uid()}`;
    await t.prisma.user.update({ where: { id: player.userId }, data: { handle } });
    // a seed pair makes a "Player seed pair · @handle" log row
    await t.http().post('/games/pool-dice/seeds/rotate').set(bearer(player.token)).expect(200);
    const screen = (await get(requester, `/admin/games/pf/logs?pageSize=100`).expect(200)).body;
    expect(JSON.stringify(screen.items)).toContain(`@${handle}`); // the screen itself is unchanged (owner decision)
    const res = (await postMfaLess(requester, '/admin/games/exports', { dataset: 'pf_logs', reason: 'fx8 e2e export check' })).body;
    expect(res.content).not.toContain(handle);
    expect(res.content).toContain(`Player seed pair · ${handle[0]}•••`);
    expect(res.content).toMatch(/handles are masked/);
  });
});
const postMfaLess = (a: Actor, path: string, body: Record<string, unknown>) => post(a, path, body).expect(200);
