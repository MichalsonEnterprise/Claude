/**
 * fx19 — verify wave 4, the games API:
 *
 *  · games#0  a High Card run can ALWAYS end: after 200 cards a SKIP is refused (409 ACTION_NOT_ALLOWED) but a call and a cash-out stay
 *             allowed, the run settles, the player can start another round, and the public verify route reproduces the run;
 *  · games#1  Orbit Rush results are classified by NET: a cash-out at 1.00x is a bet back (net 0.00), never a win;
 *  · games#2  a Twenty-One double / split / insurance (new stake on an open hand) meets the controls of a NEW round: gaming_blocked
 *             and the request location; hit / stand stay allowed so a dealt hand can always be finished without more risk;
 *  · games#3  GET /games and GET /games/:slug publish the exact edge range where a multiplier is truncated.
 */
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AppConfig } from '../src/config/app-config';
import { parseEnv } from '../src/config/env';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { bearer, createAdmin, createTestApp, ensureGameRow, newPlayer, uid, type TestApp, type TestPlayer } from './helpers';

let t: TestApp;
let cdn: TestApp;
const key = () => `k-${uid()}${uid()}`;

async function appWith(env: Record<string, string>): Promise<TestApp> {
  const config = new AppConfig(parseEnv({ ...process.env, ...env }));
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(AppConfig).useValue(config).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
  return { app, http: () => request(app.getHttpServer()), prisma: app.get(PrismaService), close: () => app.close() };
}

beforeAll(async () => {
  t = await createTestApp();
  cdn = await appWith({ TRUST_PROXY: 'true', GEO_COUNTRY_HEADER: 'x-country' });
  for (const slug of ['high-card', 'twenty-one', 'orbit-rush', 'pool-dice', 'vault-sweeper', 'pool-keno', 'pinfall', 'skyline']) await ensureGameRow(t.prisma, slug);
}, 120_000);
afterAll(async () => {
  await cdn?.close();
  await t?.close();
});

const post = (p: TestPlayer, path: string, body: object, app: TestApp = t) => app.http().post(path).set(bearer(p.token)).send(body);
const get = (p: TestPlayer, path: string, app: TestApp = t) => app.http().get(path).set(bearer(p.token));

describe('games#0: a High Card run always has a way out', () => {
  it('after 199 skips the 200th is refused, a call is allowed, the run settles, another round can start, and the verifier reproduces it', async () => {
    const p = await newPlayer(t);
    const start = await post(p, '/games/high-card/rounds', { stake: '0.10', idempotencyKey: key() }).expect(201);
    const id = start.body.id as string;
    expect(start.body.round).toMatchObject({ status: 'active', cardsDrawn: 1, maxCards: 200, skipAllowed: true });
    for (let i = 0; i < 199; i++) {
      const r = await post(p, `/games/high-card/rounds/${id}/action`, { action: 'skip', idempotencyKey: key() }).expect(200);
      if (i === 198) expect(r.body.round).toMatchObject({ status: 'active', cardsDrawn: 200, skipAllowed: false });
    }
    // the 200th skip is refused: a typed 409 that says what to do instead — and the round stays open with the stake held
    const refused = await post(p, `/games/high-card/rounds/${id}/action`, { action: 'skip', idempotencyKey: key() }).expect(409);
    expect(refused.body.error).toMatchObject({ code: 'CONFLICT', details: { reason: 'ACTION_NOT_ALLOWED' } });
    expect(refused.body.error.message).toMatch(/Card limit reached.*make a call or cash out/);
    const current = await get(p, '/games/high-card/rounds/current').expect(200);
    expect(current.body.active).toMatchObject({ id, status: 'active', round: { skipAllowed: false, cardsDrawn: 200 } });
    // while it is open nothing else can start (the reported stuck state) — but now the run can end: a call is allowed
    await post(p, '/games/high-card/rounds', { stake: '0.10', idempotencyKey: key() }).expect(409);
    // cash-out is still refused until a right call was made (unchanged rule)…
    const early = await post(p, `/games/high-card/rounds/${id}/cashout`, { idempotencyKey: key() }).expect(409);
    expect(early.body.error.message).toMatch(/right call/);
    // …a call at the limit is allowed: it wins (the run goes on and can be cashed out) or loses (the run ends)
    let view = current.body.active;
    for (let i = 0; i < 60 && view.status === 'active' && view.round.rightCalls === 0; i++) {
      const offer = view.round.offer as { higher_or_same: unknown; lower_or_same: unknown };
      const action = offer.higher_or_same ? 'higher_or_same' : 'lower_or_same';
      view = (await post(p, `/games/high-card/rounds/${id}/action`, { action, idempotencyKey: key() }).expect(200)).body;
    }
    if (view.status === 'active') {
      expect(view.round.rightCalls).toBeGreaterThan(0);
      expect(view.round.skipAllowed).toBe(false); // still closed past 200 cards
      view = (await post(p, `/games/high-card/rounds/${id}/cashout`, { idempotencyKey: key() }).expect(200)).body;
      expect(view.round.status).toBe('cashed_out');
    } else {
      expect(view.round.status).toBe('lost');
    }
    expect(view.status).toBe('settled');
    // the public verify route reproduces the run (199 skips + the calls past the limit) once the seed pair is revealed
    await post(p, '/games/high-card/seeds/rotate', {}).expect(200);
    const verify = await get(p, `/games/bets/${id}/verify`).expect(200);
    expect(verify.body).toMatchObject({ revealed: true, replayable: true, matches: true, commitmentValid: true });
    const actions = (verify.body.verify.params as { actions: string[] }).actions;
    expect(actions.slice(0, 199).every((a) => a === 'skip')).toBe(true);
    expect(actions.length).toBeGreaterThanOrEqual(200); // at least one call past the limit
    // the stake is no longer held: another round starts
    const next = await post(p, '/games/high-card/rounds', { stake: '0.10', idempotencyKey: key() }).expect(201);
    expect(next.body.round).toMatchObject({ status: 'active', skipAllowed: true });
  }, 240_000);
});

describe('games#1: Orbit Rush results are classified by NET', () => {
  it('a cash-out at 1.00x is a bet back, not a win: summary.wins, the filters and the per-bet result agree', async () => {
    const p = await newPlayer(t);
    const chain = await t.prisma.crashChain.create({ data: { length: 10, terminalSeedEnc: 'enc', commitment: `fx19-${uid()}${uid()}`, salt: 's', active: false, nextIndex: 11 } });
    const when = new Date();
    let index = 1;
    const bet = async (status: 'cashed_out' | 'lost', stake: string, payout: string, multiplier: string | null) => {
      const round = await t.prisma.crashRound.create({
        data: { chainId: chain.id, chainIndex: index++, status: 'crashed', commitment: 'c'.repeat(64), seed: 's'.repeat(64), crashPoint: '2.00', bettingOpensAt: when, startedAt: when, crashedAt: when },
      });
      return t.prisma.crashBet.create({
        data: {
          roundId: round.id,
          userId: p.userId,
          stake,
          status,
          payout,
          ...(multiplier ? { cashOutMultiplier: multiplier, cashOutKind: 'manual', cashedOutAt: when } : {}),
          currency: 'DEMO',
          idempotencyKey: key(),
        },
      });
    };
    const win = await bet('cashed_out', '10', '20', '2.00');
    const back = await bet('cashed_out', '10', '10', '1.00');
    const lose = await bet('lost', '10', '0', null);
    const list = await get(p, '/games/orbit-rush/bets').expect(200);
    expect(list.body.summary).toMatchObject({ bets: 3, wins: 1, losses: 1, outcomes: { win: 1, lose: 1, push: 1 }, net: '0.00' });
    const results = Object.fromEntries((list.body.items as { id: string; result: string; net: string }[]).map((b) => [b.id, [b.result, b.net]]));
    expect(results).toEqual({ [win.id]: ['win', '10.00'], [back.id]: ['bet_back', '0.00'], [lose.id]: ['lose', '-10.00'] });
    const onlyWins = await get(p, '/games/orbit-rush/bets?result=win').expect(200);
    expect(onlyWins.body.items.map((b: { id: string }) => b.id)).toEqual([win.id]);
    expect(onlyWins.body.summary).toMatchObject({ bets: 1, wins: 1, losses: 0 });
    const onlyLoses = await get(p, '/games/orbit-rush/bets?result=lose').expect(200);
    expect(onlyLoses.body.items.map((b: { id: string }) => b.id)).toEqual([lose.id]);
    const pushes = await get(p, '/games/orbit-rush/bets?outcome=push').expect(200);
    expect(pushes.body.items.map((b: { id: string }) => b.id)).toEqual([back.id]);
    expect(pushes.body.summary).toMatchObject({ bets: 1, wins: 0, losses: 0, outcomes: { win: 0, lose: 0, push: 1 } });
  });
});

describe('games#2: stake-adding actions on an open Twenty-One hand meet the controls of a new round', () => {
  /** Deal until the hand is still open and a double is on offer (an immediate blackjack settles at once). */
  async function openHand(p: TestPlayer) {
    for (let i = 0; i < 25; i++) {
      const deal = await post(p, '/games/twenty-one/hands', { stake: '2.00', idempotencyKey: key() }).expect(201);
      if (deal.body.status === 'active' && (deal.body.round.allowedActions as string[]).includes('double')) return deal.body.id as string;
      if (deal.body.status === 'active') {
        // an insurance offer or a hand without a double: finish it and deal again
        const hand = deal.body.id as string;
        await post(p, `/games/twenty-one/hands/${hand}/action`, { action: 'insurance', accept: false, idempotencyKey: key() });
        await post(p, `/games/twenty-one/hands/${hand}/action`, { action: 'stand', idempotencyKey: key() });
      }
    }
    throw new Error('could not deal an open hand');
  }
  const act = (p: TestPlayer, id: string, action: string, app: TestApp = t, headers: Record<string, string> = {}) =>
    app.http().post(`/games/twenty-one/hands/${id}/action`).set(bearer(p.token)).set(headers).send({ action, idempotencyKey: key() });

  it('gaming_blocked: double is refused 403 (restriction gaming_blocked); stand is still allowed so the hand can be finished', async () => {
    const p = await newPlayer(t);
    const admin = await createAdmin(t, 'compliance', 'fx19 21');
    const id = await openHand(p);
    const restriction = await t.prisma.userRestriction.create({ data: { userId: p.userId, type: 'gaming_blocked', reason: 'fx19 probe', appliedByAdminId: admin.id } });
    const refused = await act(p, id, 'double').expect(403);
    expect(refused.body.error).toMatchObject({ code: 'FORBIDDEN', details: { restriction: 'gaming_blocked' } });
    // …and split / insurance the same (the check runs for every stake-adding action before the round is touched)
    expect((await act(p, id, 'split')).status).toBe(403);
    const stake = (await t.prisma.gameResult.findUniqueOrThrow({ where: { id } })).stake.toFixed(2);
    expect(stake).toBe('2.00'); // nothing was added
    const stood = await act(p, id, 'stand').expect(200); // a dealt hand can always be finished without adding risk
    expect(stood.body.status).toBe('settled');
    await t.prisma.userRestriction.update({ where: { id: restriction.id }, data: { liftedAt: new Date() } });
  });

  it('a restricted request location: double is refused 451, stand is allowed; the same double from a permitted location works', async () => {
    const p = await newPlayer(t);
    const id = await openHand(p);
    const blocked = await act(p, id, 'double', cdn, { 'x-country': 'US' });
    expect(blocked.status).toBe(451);
    expect(blocked.body.error.code).toBe('GEO_RESTRICTED');
    const open = await get(p, '/games/twenty-one/hands/current').expect(200);
    expect(open.body.active.stake).toBe('2.00'); // nothing was added
    const ok = await act(p, id, 'double', cdn, { 'x-country': 'PT' });
    expect(ok.status).toBe(200);
    expect(ok.body.stake).toBe('4.00'); // permitted: the double goes through as before
  });

  it('a hit after both blocks is not a stake-adding action: it is never refused for a restriction or a location', async () => {
    const p = await newPlayer(t);
    const admin = await createAdmin(t, 'compliance', 'fx19 21b');
    const id = await openHand(p);
    const restriction = await t.prisma.userRestriction.create({ data: { userId: p.userId, type: 'gaming_blocked', reason: 'fx19 probe', appliedByAdminId: admin.id } });
    const hit = await act(p, id, 'hit', cdn, { 'x-country': 'US' });
    expect([200, 409]).toContain(hit.status); // a hit may bust and settle; it is never a 403 / 451
    expect(hit.status).not.toBe(403);
    await t.prisma.userRestriction.update({ where: { id: restriction.id }, data: { liftedAt: new Date() } });
  });
});

describe('games#3: the published edge is the exact range where a multiplier is truncated', () => {
  it('GET /games: the tile label, the nominal figures (unchanged) and the additive `edge` object', async () => {
    const list = await t.http().get('/games').expect(200);
    interface GameRow {
      slug: string;
      edgeLabel: string;
      houseEdgePercent: string;
      edge: unknown;
      play: { houseEdgePercent: string; rtpPercent: string; edge: unknown };
    }
    const by = new Map((list.body as GameRow[]).map((g) => [g.slug, g]));
    const label = (slug: string) => by.get(slug)?.edgeLabel;
    expect(label('vault-sweeper')).toBe('1.00–1.72% house edge');
    expect(label('high-card')).toBe('1.00–1.54% house edge per call');
    expect(label('pool-keno')).toBe('1.00–1.35% house edge');
    expect(label('pinfall')).toBe('0.98–1.02% house edge');
    expect(label('pool-dice')).toBe('1.00–1.01% house edge');
    expect(label('skyline')).toBe('1.00% house edge'); // not truncated: the flat figure stands
    for (const slug of ['vault-sweeper', 'high-card', 'pool-keno', 'pinfall']) {
      const g = by.get(slug)!;
      expect(g.houseEdgePercent).toBe('1.00'); // the nominal field keeps its shape
      expect(g.play.houseEdgePercent).toBe('1.00');
      expect(g.play.rtpPercent).toBe('99.00');
      expect(g.edge).toMatchObject({ kind: 'approx', nominalHouseEdgePercent: '1.00', nominalRtpPercent: '99.00' });
      expect(g.play.edge).toEqual(g.edge);
    }
    expect(by.get('vault-sweeper')!.edge).toMatchObject({ minHouseEdgePercent: '1.00', maxHouseEdgePercent: '1.72', minRtpPercent: '98.28', maxRtpPercent: '99.00', display: '1.00–1.72%' });
    expect(by.get('high-card')!.edge).toMatchObject({ maxHouseEdgePercent: '1.54', minRtpPercent: '98.46' });
    expect(by.get('pinfall')!.edge).toMatchObject({ minRtpPercent: '98.98', maxRtpPercent: '99.02' });
    expect(by.get('skyline')!.edge).toMatchObject({ kind: 'edge', display: '1.00%', detail: null });
  });

  it('GET /games/:slug serves the same range and the rules text carries it (no flat "1.00 % on every cash-out")', async () => {
    const vault = (await t.http().get('/games/vault-sweeper').expect(200)).body;
    expect(vault.edgeLabel).toBe('1.00–1.72% house edge');
    expect(vault.play.rules.join(' ')).toMatch(/98\.28–99\.00 %.*up to 1\.72 %/);
    expect(vault.play.rules.join(' ')).not.toMatch(/1\.00 % on every cash-out/);
    const hc = (await t.http().get('/games/high-card').expect(200)).body;
    expect(hc.play.rules.join(' ')).toMatch(/98\.46–99\.00 %.*0\.99\^k/);
    expect(hc.play.rules.join(' ')).toMatch(/200 cards/);
    const pinfall = (await t.http().get('/games/pinfall').expect(200)).body;
    expect(pinfall.play.rules.join(' ')).toMatch(/98\.98–99\.02 %/);
    expect(pinfall.play.rules.join(' ')).not.toMatch(/98\.98–99\.00/);
  });
});

describe('catalogue-only titles: GET /games/:slug answers 200, not 500 (wave-4 verification, fx20)', () => {
  it('a title without engine rules and the pool itself are served as not playable, with no configuration, status or edge object', async () => {
    for (const slug of ['baccarat-lounge', 'global-pool']) {
      await ensureGameRow(t.prisma, slug);
      const res = await t.http().get(`/games/${slug}`).expect(200);
      expect(res.body.slug).toBe(slug);
      expect(res.body.play).toEqual({ playable: false });
      expect(res.body.edge).toBeNull();
      expect(res.body.realMoney).toBe(false);
    }
  });
});
