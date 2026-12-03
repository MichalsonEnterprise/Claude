/**
 * Close-out pass 3 (web):
 *  - P3-Q15  a member whose gaming is paused never stays on the lobby, however the sign-in dialog was left
 *  - P3-Q06  "Verify this draw" is offered only for rounds whose /verify bundle is complete; the winner count is data
 *  - P3-Q12  the shell, the homepage and the account queries wait for onboarding (no 403 ONBOARDING_REQUIRED noise)
 * UI wiring is covered by e2e/web-closeout-pass3.spec.ts.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { gateGuardTarget, isGateGuarded, postSignInLanding } from '@/components/auth/landing';
import {
  hasVerifiableDraw,
  isSnapshotRound,
  winnerCount,
  winningEntries,
} from '@/components/pool/logic';
import { NextRoundHero, RoundCard } from '@/components/pool/pool-hub';
import { shellMemberData } from '@/components/shell/app-shell';
import type { AccountStatus } from '@/lib/api/auth';
import { playerDataReady, playerOnboarded } from '@/lib/api/player-ready';
import { getRound } from '@/lib/api/pool';
import type { PoolRoundView } from '@/lib/api/pool';

// ── P3-Q15 ───────────────────────────────────────────────────────────────────────────────────────

const status = (
  gate: AccountStatus['gate'],
  paused: Partial<AccountStatus['paused']> = {},
): Pick<AccountStatus, 'gate' | 'paused'> => ({
  gate,
  paused: { gaming: false, deposits: false, withdrawals: false, ...paused },
});

describe('account-gate guard on the lobby (P3-Q15)', () => {
  const breakOrExclusion = status('self_excluded', { gaming: true, deposits: true });

  it('the lobby is guarded; pages that render their own pause are not', () => {
    expect(isGateGuarded('/')).toBe(true);
    expect(isGateGuarded('')).toBe(true);
    expect(isGateGuarded('/?state=member')).toBe(true);
    for (const p of [
      '/pool',
      '/games',
      '/games/pool-dice',
      '/wallet/deposit',
      '/wallet/withdraw',
      '/sign-in',
      '/restricted/self-excluded',
      '/responsible-gaming',
      '/account',
    ])
      expect(isGateGuarded(p), p).toBe(false);
  });

  it('a break / self-exclusion, a suspension and a gaming hold send the lobby to their /restricted page', () => {
    expect(gateGuardTarget({ pathname: '/', status: breakOrExclusion })).toBe(
      '/restricted/self-excluded',
    );
    expect(
      gateGuardTarget({
        pathname: '/',
        status: status('suspended', { gaming: true, deposits: true }),
      }),
    ).toBe('/restricted/suspended');
    expect(
      gateGuardTarget({ pathname: '/', status: status('under_review', { gaming: true }) }),
    ).toBe('/restricted/under-review');
  });

  it('is independent of how the dialog was left: the same target for every path that ends on "/"', () => {
    // Escape / outside click on /sign-in (returnTo "/"), topbar Sign in (stays on "/"), a member opening /sign-in
    // (replace "/"), OAuth return (next ?? "/"): all end with pathname "/" and the same account status.
    for (const via of ['escape', 'outside click', 'topbar sign-in', '/sign-in while signed in'])
      expect(gateGuardTarget({ pathname: '/', status: breakOrExclusion }), via).toBe(
        '/restricted/self-excluded',
      );
  });

  it('leaves everything else alone', () => {
    // no restriction, status unknown (API still refuses gaming), withdrawals-only hold, restricted region
    expect(gateGuardTarget({ pathname: '/', status: status('ok') })).toBeNull();
    expect(gateGuardTarget({ pathname: '/', status: undefined })).toBeNull();
    expect(gateGuardTarget({ pathname: '/', status: null })).toBeNull();
    expect(
      gateGuardTarget({ pathname: '/', status: status('under_review', { withdrawals: true }) }),
    ).toBeNull();
    expect(
      gateGuardTarget({
        pathname: '/',
        status: status('region', { gaming: true, deposits: true }),
      }),
    ).toBeNull();
    // other pages keep their own pause state
    expect(gateGuardTarget({ pathname: '/pool', status: breakOrExclusion })).toBeNull();
    expect(gateGuardTarget({ pathname: '/wallet/withdraw', status: breakOrExclusion })).toBeNull();
  });

  it('the dialog landing is unchanged (Continue / X still go to the matching page)', () => {
    expect(
      postSignInLanding({
        needsOnboarding: false,
        returnTo: '/',
        pathname: '/sign-in',
        status: breakOrExclusion,
      }),
    ).toEqual({ to: '/restricted/self-excluded', mode: 'replace' });
    expect(
      postSignInLanding({
        needsOnboarding: false,
        next: '/wallet/withdraw',
        pathname: '/sign-in',
        status: breakOrExclusion,
      }),
    ).toEqual({ to: '/wallet/withdraw', mode: 'push' });
  });
});

// ── P3-Q06 ───────────────────────────────────────────────────────────────────────────────────────

const VERIFIED_DRAW = {
  provider: 'mock',
  network: 'arbitrum',
  requestId: '0xabc',
  requestIdDisplay: '0xabc',
  requestedAt: '2026-11-26T20:00:04.000Z',
  fulfilledAt: '2026-11-26T20:00:41.000Z',
  confirmations: 20,
  status: 'fulfilled',
  settledAt: '2026-11-26T20:02:10.000Z',
};

async function snapshot(): Promise<PoolRoundView> {
  // DEMO history snapshot #1,247: settled, 13 winners, no randomness record
  return getRound(1247);
}

describe('"Verify this draw" only where /verify can pass (P3-Q06)', () => {
  it('DEMO snapshot rounds (winners but no random word / entry list) are not verifiable', async () => {
    const r = await snapshot();
    expect(r.status).toBe('settled');
    expect(r.draw).toBeNull();
    expect(r.winners.length).toBeGreaterThan(0);
    expect(hasVerifiableDraw(r)).toBe(false);
    expect(isSnapshotRound(r)).toBe(true);
  });

  it('a settled round with a fulfilled randomness request is verifiable', async () => {
    const r = { ...(await snapshot()), draw: VERIFIED_DRAW };
    expect(hasVerifiableDraw(r)).toBe(true);
    expect(isSnapshotRound(r)).toBe(false);
  });

  it('not settled / unfulfilled / no entries are never verifiable, and not "snapshots" either', async () => {
    const base = { ...(await snapshot()), draw: VERIFIED_DRAW };
    expect(hasVerifiableDraw({ ...base, status: 'drawing' })).toBe(false);
    expect(hasVerifiableDraw({ ...base, status: 'cancelled' })).toBe(false);
    expect(isSnapshotRound({ ...base, status: 'cancelled' })).toBe(false);
    expect(hasVerifiableDraw({ ...base, draw: { ...VERIFIED_DRAW, fulfilledAt: null } })).toBe(
      false,
    );
    expect(hasVerifiableDraw({ ...base, entries: 0 })).toBe(false);
  });

  it('the winner count is the round’s data, not a constant', async () => {
    const r = await snapshot();
    expect(winnerCount(r)).toBe(r.winners.length);
    expect(winnerCount({ ...r, winners: r.winners.slice(0, 5) })).toBe(5);
    expect(winnerCount({ ...r, winners: r.winners.slice(0, 1) })).toBe(1);
    // an unsettled round reports what its prize split pays
    expect(winnerCount({ ...r, status: 'open', winners: [] })).toBe(
      r.prizeDistribution.reduce((n, t) => n + t.winners, 0),
    );
    expect(winningEntries(1)).toBe('1 winning entry');
    expect(winningEntries(13)).toBe('13 winning entries');
  });

  it('hub, between rounds: a snapshot is labelled, not offered for verification, and says its own count', async () => {
    const r = await snapshot();
    const html = renderToStaticMarkup(
      <NextRoundHero round={null} phase={null} last={r} now={Date.now()} />,
    );
    expect(html).not.toContain('Verify this draw');
    expect(html).not.toContain(`/pool/rounds/${r.number}/verify`);
    expect(html).toContain('DEMO snapshot — not independently verifiable');
    expect(html).toContain(`${winningEntries(r.winners.length)} shared`);
    // a different winner count is printed as is — never "13"
    const few = renderToStaticMarkup(
      <NextRoundHero
        round={null}
        phase={null}
        last={{ ...r, winners: r.winners.slice(0, 7) }}
        now={Date.now()}
      />,
    );
    expect(few).toContain('7 winning entries shared');
    expect(few).not.toContain('13 winning entries');
  });

  it('hub, between rounds: a verifiable round keeps "Verify this draw" and has no snapshot label', async () => {
    const r = { ...(await snapshot()), draw: VERIFIED_DRAW };
    const html = renderToStaticMarkup(
      <NextRoundHero round={null} phase={null} last={r} now={Date.now()} />,
    );
    expect(html).toContain('Verify this draw');
    expect(html).toContain(`/pool/rounds/${r.number}/verify`);
    expect(html).not.toContain('not independently verifiable');
  });

  it('recent-round cards: verify link only for a complete bundle', async () => {
    const r = await snapshot();
    const snap = renderToStaticMarkup(<RoundCard round={r} />);
    expect(snap).not.toContain('Verify draw');
    expect(snap).toContain('DEMO snapshot — not independently verifiable');
    const ok = renderToStaticMarkup(<RoundCard round={{ ...r, draw: VERIFIED_DRAW }} />);
    expect(ok).toContain('Verify draw');
    expect(ok).not.toContain('not independently verifiable');
  });
});

// ── P3-Q12 ───────────────────────────────────────────────────────────────────────────────────────

describe('queries wait for onboarding (P3-Q12)', () => {
  const profile = (onboardingRequired: boolean) =>
    ({ onboardingRequired, onboarded: !onboardingRequired }) as never;

  it('playerOnboarded: only a member whose profile answered and who has onboarded — on every page', () => {
    expect(playerOnboarded({ status: 'guest' })).toBe(false);
    expect(playerOnboarded({ status: 'loading' })).toBe(false);
    expect(playerOnboarded({ status: 'member', syncing: true, profile: null })).toBe(false);
    expect(playerOnboarded({ status: 'member', syncing: false, profile: profile(true) })).toBe(
      false,
    );
    expect(playerOnboarded({ status: 'member', syncing: false, profile: profile(false) })).toBe(
      true,
    );
    // a failed profile load lets the queries run (they show their own errors) instead of waiting forever
    expect(playerOnboarded({ status: 'member', syncing: false, profile: null })).toBe(true);
  });

  it('unlike playerDataReady it has no exempt pages: /responsible-gaming still waits for onboarding', () => {
    const notOnboarded = { status: 'member', syncing: false, profile: profile(true) } as const;
    expect(playerDataReady(notOnboarded, '/responsible-gaming')).toBe(true);
    expect(playerOnboarded(notOnboarded)).toBe(false);
  });

  it('shell: a not-onboarded member triggers no member calls (balance, unread, my-round); "—" instead of a skeleton', () => {
    const notOnboarded = { status: 'member', syncing: false, profile: profile(true) } as const;
    expect(shellMemberData({ api: true, member: true, auth: notOnboarded })).toEqual({
      live: false,
      idleAvailable: false,
    });
    // profile still loading → skeleton, still no calls
    expect(
      shellMemberData({
        api: true,
        member: true,
        auth: { status: 'member', syncing: true, profile: null },
      }),
    ).toEqual({ live: false, idleAvailable: null });
    // guests and the mock data source never ask
    expect(shellMemberData({ api: true, member: false, auth: { status: 'guest' } }).live).toBe(
      false,
    );
    expect(shellMemberData({ api: false, member: true, auth: notOnboarded }).live).toBe(false);
  });

  it('shell: an onboarded member gets the live figures', () => {
    expect(
      shellMemberData({
        api: true,
        member: true,
        auth: { status: 'member', syncing: false, profile: profile(false) },
      }).live,
    ).toBe(true);
  });
});
