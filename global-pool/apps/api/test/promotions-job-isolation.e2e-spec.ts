/**
 * promotions job isolation (verify3 money#7): one tournament whose freeze or distribution throws must not stop the other due
 * tournaments, and a failing settlement must never skip the welcome-bonus release / expiry sweep that follows it in the
 * minute job. Failures are INJECTED (a spy on the private steps / on the services the processor calls).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { GameClock } from '../src/modules/games/engine/games-common';
import {
  PROMOTIONS_TICK,
  PromotionsProcessor,
} from '../src/modules/promotions/promotions.processor';
import { TournamentService } from '../src/modules/promotions/tournament.service';
import { WelcomeService } from '../src/modules/promotions/welcome.service';
import { createTestApp, newPlayer, uid, type TestApp, type TestPlayer } from './helpers';
import { pickFreeWeeks } from './promotions-weeks';

const DAY = 86_400_000;

let t: TestApp;
let clock: GameClock;
let chainId: string;
let roundIndex = 1;

beforeAll(async () => {
  t = await createTestApp();
  clock = t.app.get(GameClock);
  const chain = await t.prisma.crashChain.create({
    data: {
      length: 10,
      terminalSeedEnc: 'e2e',
      commitment: `isolation-${uid()}`,
      salt: 'e2e-salt',
      active: false,
      nextIndex: 11,
    },
  });
  chainId = chain.id;
});
afterAll(async () => {
  clock.set(null);
  vi.restoreAllMocks();
  await t.close();
});

const at = (base: number, day: number, hhmmss = '00:00:00') => {
  const [h, m, s] = hhmmss.split(':').map(Number);
  return new Date(base + day * DAY + ((h! * 60 + m!) * 60 + s!) * 1000);
};

async function insertCrashBet(p: TestPlayer, stake: string, when: Date) {
  const round = await t.prisma.crashRound.create({
    data: {
      chainId,
      chainIndex: roundIndex++,
      status: 'crashed',
      commitment: 'c'.repeat(64),
      seed: 's'.repeat(64),
      crashPoint: '2.00',
      bettingOpensAt: when,
      startedAt: when,
      crashedAt: when,
    },
  });
  await t.prisma.crashBet.create({
    data: {
      roundId: round.id,
      userId: p.userId,
      stake,
      status: 'lost',
      payout: '0',
      currency: 'DEMO',
      idempotencyKey: `k-${uid()}${uid()}`,
      createdAt: when,
    },
  });
}

/** A due tournament week with one ranked player; returns the window id and the player. */
async function dueWeek(): Promise<{ base: number; id: string; player: TestPlayer }> {
  const base = await pickFreeWeeks(t.prisma, 1);
  const player = await newPlayer(t);
  await insertCrashBet(player, '3000.00', at(base, 1, '10:00:00'));
  clock.set(at(base, 3, '12:00:00'));
  const res = await t.http().get('/promotions/tournament').expect(200);
  clock.set(null);
  return { base, id: res.body.tournament.id as string, player };
}

type Private = {
  freeze: (id: string, now: Date) => Promise<boolean>;
  markDistributed: (id: string, now: Date) => Promise<void>;
};

describe('money#7: a failing tournament never blocks the others', () => {
  it('a throwing FREEZE is logged and listed in `failed`; the other due tournaments settle, the failed one is retried by the next run', async () => {
    const svc = t.app.get(TournamentService);
    const a = await dueWeek();
    const b = await dueWeek();
    const now = at(Math.max(a.base, b.base), 8, '00:05:00');
    const real = (svc as unknown as Private).freeze.bind(svc);
    const spy = vi
      .spyOn(svc as unknown as Private, 'freeze')
      .mockImplementation(async (id, when) => {
        if (id === a.id) throw new Error('injected freeze failure');
        return real(id, when);
      });
    const run = await svc.settleDue(now);
    expect(run.failed).toEqual([a.id]);
    expect(run.settled).toContain(b.id);
    expect(run.settled).not.toContain(a.id);
    expect((await t.prisma.promoTournament.findUniqueOrThrow({ where: { id: a.id } })).status).toBe(
      'scheduled',
    );
    expect((await t.prisma.promoTournament.findUniqueOrThrow({ where: { id: b.id } })).status).toBe(
      'settled',
    );
    spy.mockRestore();
    const retry = await svc.settleDue(now);
    expect(retry.failed).toEqual([]);
    expect(retry.settled).toContain(a.id);
    expect((await t.prisma.promoTournament.findUniqueOrThrow({ where: { id: a.id } })).status).toBe(
      'settled',
    );
  });

  it('a throwing markDistributed after a successful freeze is isolated too, and the next run finishes the distribution', async () => {
    const svc = t.app.get(TournamentService);
    const a = await dueWeek();
    const b = await dueWeek();
    const now = at(Math.max(a.base, b.base), 8, '00:05:00');
    const real = (svc as unknown as Private).markDistributed.bind(svc);
    const spy = vi
      .spyOn(svc as unknown as Private, 'markDistributed')
      .mockImplementation(async (id, when) => {
        if (id === a.id) throw new Error('injected markDistributed failure');
        return real(id, when);
      });
    const run = await svc.settleDue(now);
    expect(run.failed).toEqual([a.id]);
    // the ranking of A IS frozen (and its prize credited); only the completion marker failed
    expect(run.settled).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(
      (await t.prisma.promoTournament.findUniqueOrThrow({ where: { id: a.id } })).payoutsCompletedAt,
    ).toBeNull();
    expect(
      (await t.prisma.promoTournament.findUniqueOrThrow({ where: { id: b.id } })).payoutsCompletedAt,
    ).not.toBeNull();
    spy.mockRestore();
    const retry = await svc.settleDue(now);
    expect(retry.failed).toEqual([]);
    expect(retry.distributed).toContain(a.id);
    expect(
      (await t.prisma.promoTournament.findUniqueOrThrow({ where: { id: a.id } })).payoutsCompletedAt,
    ).not.toBeNull();
    // the prize was credited exactly once
    expect(
      await t.prisma.promoClaim.count({ where: { userId: a.player.userId, kind: 'tournament_prize' } }),
    ).toBe(1);
  });
});

describe('money#7: the welcome sweep runs even when the tournament settlement fails', () => {
  it('process() runs sweepAll after a throwing settleDue (and still fails the job)', async () => {
    const processor = t.app.get(PromotionsProcessor);
    const tournaments = t.app.get(TournamentService);
    const welcome = t.app.get(WelcomeService);
    const settle = vi.spyOn(tournaments, 'settleDue').mockRejectedValue(new Error('boom'));
    const sweep = vi.spyOn(welcome, 'sweepAll').mockResolvedValue(3);
    try {
      await expect(processor.process({ name: PROMOTIONS_TICK } as never)).rejects.toThrow('boom');
      expect(settle).toHaveBeenCalledTimes(1);
      expect(sweep).toHaveBeenCalledTimes(1);
    } finally {
      settle.mockRestore();
      sweep.mockRestore();
    }
  });

  it('process() returns the failed tournaments and the sweep count when only a tournament step failed', async () => {
    const processor = t.app.get(PromotionsProcessor);
    const tournaments = t.app.get(TournamentService);
    const welcome = t.app.get(WelcomeService);
    const settle = vi
      .spyOn(tournaments, 'settleDue')
      .mockResolvedValue({ settled: ['s1'], distributed: [], failed: ['f1'] });
    const sweep = vi.spyOn(welcome, 'sweepAll').mockResolvedValue(5);
    try {
      await expect(processor.process({ name: PROMOTIONS_TICK } as never)).resolves.toEqual({
        settled: ['s1'],
        distributed: [],
        failed: ['f1'],
        bonusesChecked: 5,
      });
      // any other job name is ignored
      await expect(processor.process({ name: 'other' } as never)).resolves.toBeNull();
    } finally {
      settle.mockRestore();
      sweep.mockRestore();
    }
  });
});
