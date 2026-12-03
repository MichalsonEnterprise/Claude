import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  bearer,
  createAdmin,
  createTestApp,
  newPlayer,
  uid,
  type TestApp,
  type TestPlayer,
} from './helpers';

/**
 * Close-out pass 3 (web-money): P3-R27. A player on a break / self-exclusion keeps tracking and finishing a deposit
 * already sent (so its funds are withdrawable), only NEW deposits are refused; only the admin restrictions hold a
 * DEMO deposit, and the tracker says why.
 */
let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t?.close();
});

const simulate = (p: TestPlayer, amount: string, mode?: 'progressive') =>
  t
    .http()
    .post('/dev/deposits/simulate')
    .set(bearer(p.token))
    .send({
      network: 'arbitrum',
      amount,
      idempotencyKey: `dep-${uid()}`,
      ...(mode ? { mode } : {}),
    });

const progressive = async (p: TestPlayer, amount: string) => {
  const res = await simulate(p, amount, 'progressive').expect(200);
  return res.body.reference as string;
};

const advance = (p: TestPlayer, ref: string, confirmations = 100) =>
  t.http().post(`/dev/deposits/${ref}/confirmations`).set(bearer(p.token)).send({ confirmations });

const balances = async (p: TestPlayer) =>
  (await t.http().get('/wallet/balances').set(bearer(p.token)).expect(200)).body as {
    available: string;
    pending: string;
  };

const restrict = async (p: TestPlayer, type: 'deposits_blocked' | 'account_suspended') => {
  const admin = await createAdmin(t, 'compliance');
  return t.prisma.userRestriction.create({
    data: { userId: p.userId, type, reason: 'e2e pass-3 check', appliedByAdminId: admin.id },
  });
};
const lift = (id: string) =>
  t.prisma.userRestriction.update({ where: { id }, data: { liftedAt: new Date() } });

describe('P3-R27 a player on a break finishes a deposit already sent', () => {
  it('lists, tracks and credits it (withdrawable); the address and a NEW deposit stay refused', async () => {
    const p = await newPlayer(t);
    const ref = await progressive(p, '15.00');
    await t
      .http()
      .post('/responsible-gaming/cooling-off')
      .set(bearer(p.token))
      .send({ duration: '24h', confirm: true })
      .expect(200);

    // History and the tracker stay readable; nothing says "held".
    const list = await t.http().get('/deposits').set(bearer(p.token)).expect(200);
    expect(list.body.items).toEqual([expect.objectContaining({ reference: ref, held: null })]);
    const tracked = await t.http().get(`/deposits/ref/${ref}`).set(bearer(p.token)).expect(200);
    expect(tracked.body).toMatchObject({ reference: ref, status: 'confirming', held: null });

    // Mid-way, then at N: credited to Available, not kept in Pending for the whole break.
    const mid = await advance(p, ref, 5).expect(200);
    expect(mid.body).toMatchObject({ status: 'confirming', held: null });
    const done = await advance(p, ref).expect(200);
    expect(done.body).toMatchObject({ status: 'credited', held: null });
    expect(await balances(p)).toMatchObject({ available: '15.00', pending: '0.00' });
    expect(
      await t.prisma.notification.count({ where: { userId: p.userId, type: 'deposit.held' } }),
    ).toBe(0);
    // Withdrawals and history are open, as the RG break screen says.
    await t.http().get('/withdrawals').set(bearer(p.token)).expect(200);

    // Only NEW deposits are refused, with the explanation.
    const address = await t
      .http()
      .get('/deposits/address?network=arbitrum')
      .set(bearer(p.token))
      .expect(403);
    expect(address.body.error.code).toBe('SELF_EXCLUDED');
    const fresh = await simulate(p, '5.00').expect(403);
    expect(fresh.body.error).toMatchObject({
      code: 'SELF_EXCLUDED',
      details: { kind: 'cooling_off' },
    });
    expect(await balances(p)).toMatchObject({ available: '15.00', pending: '0.00' });
  });

  it('the same during a long self-exclusion', async () => {
    const p = await newPlayer(t);
    const ref = await progressive(p, '12.50');
    await t
      .http()
      .post('/responsible-gaming/self-exclusion')
      .set(bearer(p.token))
      .send({ duration: '6m', confirm: true, phrase: 'SELF-EXCLUDE', acknowledged: true })
      .expect(200);
    await t.http().get(`/deposits/ref/${ref}`).set(bearer(p.token)).expect(200);
    const done = await advance(p, ref).expect(200);
    expect(done.body.status).toBe('credited');
    expect(await balances(p)).toMatchObject({ available: '12.50', pending: '0.00' });
    await simulate(p, '5.00').expect(403);
  });

  it('a deposit held by the earlier break rule is credited the next time it is advanced', async () => {
    const p = await newPlayer(t);
    const ref = await progressive(p, '14.00');
    await advance(p, ref, 19).expect(200);
    await t
      .http()
      .post('/responsible-gaming/cooling-off')
      .set(bearer(p.token))
      .send({ duration: '24h', confirm: true })
      .expect(200);
    // The state the pass-2 rule left behind: confirmed, in Pending, "On hold — a break or self-exclusion is active".
    const deposit = await t.prisma.deposit.findFirstOrThrow({
      where: { userId: p.userId, number: Number(ref.replace('DP-', '')) },
    });
    await t.prisma.deposit.update({
      where: { id: deposit.id },
      data: { confirmations: deposit.requiredConfirmations },
    });
    await t.prisma.transaction.updateMany({
      where: { depositId: deposit.id },
      data: {
        status: 'under_review',
        metadata: {
          held: 'a break or self-exclusion is active',
          statusDetail: 'On hold — a break or self-exclusion is active. Not available for play',
        },
      },
    });
    const stuck = await t.http().get(`/deposits/ref/${ref}`).set(bearer(p.token)).expect(200);
    expect(stuck.body.held).toBe('a break or self-exclusion is active');

    const credited = await advance(p, ref, 1).expect(200);
    expect(credited.body).toMatchObject({ status: 'credited', held: null });
    expect(await balances(p)).toMatchObject({ available: '14.00', pending: '0.00' });
  });
});

describe('P3-R27 an admin restriction still holds a DEMO deposit, and the tracker says why', () => {
  it('held under deposits_blocked (view + list + DEMO notification), credited once lifted — also during a break', async () => {
    const p = await newPlayer(t);
    const ref = await progressive(p, '25.00');
    const restriction = await restrict(p, 'deposits_blocked');
    await t
      .http()
      .post('/responsible-gaming/cooling-off')
      .set(bearer(p.token))
      .send({ duration: '24h', confirm: true })
      .expect(200);

    const held = await advance(p, ref).expect(200);
    expect(held.body).toMatchObject({
      status: 'confirming',
      held: 'deposits are blocked on this account',
    });
    expect(held.body.confirmations.current).toBe(held.body.confirmations.required);
    expect(await balances(p)).toMatchObject({ available: '0.00', pending: '25.00' });
    // The tracker and the list read the same reason.
    const tracked = await t.http().get(`/deposits/ref/${ref}`).set(bearer(p.token)).expect(200);
    expect(tracked.body.held).toBe('deposits are blocked on this account');
    const list = await t.http().get('/deposits').set(bearer(p.token)).expect(200);
    expect(list.body.items[0]).toMatchObject({ reference: ref, held: expect.any(String) });
    // markHeld() flags a DEMO deposit's notice as DEMO.
    const notices = await t.prisma.notification.findMany({
      where: { userId: p.userId, type: 'deposit.held' },
    });
    expect(notices).toHaveLength(1);
    expect(notices[0]!.isDemo).toBe(true);
    // Advancing again while it applies stays held and does not notify twice.
    await advance(p, ref, 1).expect(200);
    expect(
      await t.prisma.notification.count({ where: { userId: p.userId, type: 'deposit.held' } }),
    ).toBe(1);

    // Lifting the restriction credits it on the next advance, although the break goes on.
    await lift(restriction.id);
    const credited = await advance(p, ref, 1).expect(200);
    expect(credited.body).toMatchObject({ status: 'credited', held: null });
    expect(await balances(p)).toMatchObject({ available: '25.00', pending: '0.00' });
    await simulate(p, '5.00').expect(403);
  });

  it('a suspension holds it too', async () => {
    const p = await newPlayer(t);
    const ref = await progressive(p, '11.00');
    const restriction = await restrict(p, 'account_suspended');
    const held = await advance(p, ref).expect(200);
    expect(held.body.held).toBe('the account is suspended');
    expect(await balances(p)).toMatchObject({ available: '0.00', pending: '11.00' });
    await lift(restriction.id);
    expect((await advance(p, ref, 1).expect(200)).body.status).toBe('credited');
  });
});
