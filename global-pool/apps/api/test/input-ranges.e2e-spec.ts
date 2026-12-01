/**
 * Input-range validation of the wave-2 / pool read and claim endpoints (verify3 money#4 + runner#2): a value no round and no
 * week can have answers 400 / 404 — never a 500 from date arithmetic that overflows or an Int column that does.
 */
import { CASHBACK_FIRST_WEEK } from '@gp/shared/promotions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { GameClock } from '../src/modules/games/engine/games-common';
import { bearer, createTestApp, newPlayer, uid, type TestApp, type TestPlayer } from './helpers';

let t: TestApp;
let clock: GameClock;
let p: TestPlayer;

beforeAll(async () => {
  t = await createTestApp();
  clock = t.app.get(GameClock);
  p = await newPlayer(t);
});
afterAll(async () => {
  clock.set(null);
  await t.close();
});

const key = () => `k-${uid()}${uid()}`;
const post = (path: string, body: object) => t.http().post(path).set(bearer(p.token)).send(body);
const get = (path: string) => t.http().get(path).set(bearer(p.token));

describe('money#4: the cashback week is a real Monday inside a sane window', () => {
  it('POST /promotions/cashback/claim answers 400 for a week beyond the calendar, before the platform or not yet started — never 500', async () => {
    clock.set(new Date('2026-12-01T12:00:00Z')); // Tuesday; the current week starts Monday 30 Nov
    const probe = async (week: string) => {
      const res = await post('/promotions/cashback/claim', { week, idempotencyKey: key() });
      return { status: res.status, code: res.body.error?.code, details: res.body.error?.details };
    };
    // the probes of the finding
    expect((await probe('9999-12-27')).status).toBe(400);
    expect((await probe('9999-12-20')).status).toBe(400);
    expect((await probe('0001-01-07')).status).toBe(400);
    expect((await probe('0000-01-03')).status).toBe(400);
    // the edges of the window
    expect((await probe('2099-12-28')).status).toBe(400); // inside the schema, but a week that has not started
    expect((await probe('2100-01-04')).status).toBe(400); // beyond the schema ceiling
    expect(CASHBACK_FIRST_WEEK).toBe('2025-01-06');
    expect((await probe('2024-12-30')).status).toBe(400); // the Monday before the floor
    expect((await probe('2025-01-06')).status).toBe(409); // the floor itself is a real week: nothing to claim
    // not a date / not a Monday
    expect((await probe('2026-02-30')).status).toBe(400);
    expect((await probe('2026-11-17')).status).toBe(400);
    // a week that has not started is a 400 (not a confusing 409); the current week stays "not claimable yet"
    const next = await probe('2026-12-07');
    expect(next.status).toBe(400);
    expect(next.code).toBe('BAD_REQUEST');
    const current = await probe('2026-11-30');
    expect(current.status).toBe(409);
    expect(current.details?.reason).toBe('NOT_CLAIMABLE_YET');
    // a finished week without a loss is the normal "nothing to claim"
    const past = await probe('2026-11-23');
    expect(past.status).toBe(409);
    expect(past.details?.reason).toBe('NOTHING_TO_CLAIM');
  });

  it('GET /promotions/cashback/older validates the `before` cursor the same way', async () => {
    clock.set(new Date('2026-12-01T12:00:00Z'));
    for (const before of ['9999-12-27', '2100-01-04', '0001-01-07', '2024-12-30', '2026-02-30', '2026-12-07']) {
      const res = await get(`/promotions/cashback/older?before=${before}`);
      expect(res.status, before).toBe(400);
    }
    expect((await get('/promotions/cashback/older?before=2026-11-30')).status).toBe(200);
    expect((await get('/promotions/cashback/older')).status).toBe(200);
  });
});

describe('runner#2: a round number beyond the Int column is "no such round", never a 500', () => {
  const huge = '99999999999999999999';
  const routes = (n: string) => [
    `/pool/rounds/${n}`,
    `/pool/rounds/${n}/verify`,
    `/pool/rounds/${n}/feed`,
    `/pool/rounds/${n}/chain`,
    `/pool/rounds/${n}/manifest`,
    `/pool/rounds/${n}/payouts`,
    `/games/orbit-rush/rounds/${n}`,
    `/games/orbit-rush/rounds/${n}/verify`,
  ];

  it.each([huge, '2147483648', '2147483647', '0', '-1', '-99999999999999999999'])(
    'a round number of %s answers 404 on every public round route (anonymous AND signed in)',
    async (n) => {
      for (const path of routes(n)) {
        const anon = await t.http().get(path);
        expect(anon.status, `anonymous ${path}`).toBe(404);
        expect(anon.body.error.code).toBe('NOT_FOUND');
        const signed = await get(path);
        expect(signed.status, `signed in ${path}`).toBe(404);
      }
    },
  );

  it.each(['abc', '1.5', '1e3', '0x10', ' ', '12abc'])(
    'a round number of "%s" answers 400 (not a whole number)',
    async (n) => {
      for (const path of routes(encodeURIComponent(n))) {
        const res = await t.http().get(path);
        expect(res.status, path).toBe(400);
      }
    },
  );

  it('the ?number= filters are bounded too', async () => {
    const hugeQuery = await t.http().get(`/pool/rounds?number=${huge}`);
    expect(hugeQuery.status).toBe(400);
    expect((await t.http().get('/pool/rounds?number=2147483648')).status).toBe(400);
    expect((await t.http().get('/pool/rounds?number=2147483647')).status).toBe(200);
    // Orbit Rush: the "CR-<n>" / "<n>" search is capped at 9 digits by its schema (< 2^31), so it can never overflow the Int column
    for (const search of ['CR-999999999', '999999999', 'CR-0']) {
      const res = await t.http().get(`/games/orbit-rush/rounds?search=${encodeURIComponent(search)}`);
      expect(res.status, search).toBe(200);
      expect(res.body.items).toEqual([]);
    }
    for (const search of [`CR-${huge}`, '99999999999']) {
      const res = await t.http().get(`/games/orbit-rush/rounds?search=${encodeURIComponent(search)}`);
      expect(res.status, search).toBe(400);
    }
  });

  it('an existing round still answers 200 (the pipe only refuses what cannot exist)', async () => {
    const round = await t.prisma.round.findFirst({ orderBy: { number: 'desc' } });
    if (!round) return; // an empty database has no round to read
    const res = await t.http().get(`/pool/rounds/${round.number}`);
    expect(res.status).toBe(200);
    expect(res.body.number).toBe(round.number);
  });
});
