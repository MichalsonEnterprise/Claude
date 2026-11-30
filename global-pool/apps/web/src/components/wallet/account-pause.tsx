'use client';

import { MessageCircle } from 'lucide-react';
import Link from 'next/link';

import { RegulatoryNotice } from '@/components/compliance/regulatory-state';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import type { AccountStatus } from '@/lib/api/auth';
import { ApiRequestError } from '@/lib/api/client';
import { useAccountGate } from '@/lib/api/wallet';
import { useAuth } from '@/lib/auth';

/**
 * What the account gate (`GET /auth/account-status`) pauses right now, for one action — so the wallet and Global Pool
 * flows can say it up front (Q16 · Q17 · Q19) instead of letting the player fill in a form the API will refuse.
 * The API stays authoritative: these notices only explain what the server already enforces.
 */
export type PauseAction = 'gaming' | 'deposits' | 'withdrawals';
type RestrictionType = AccountStatus['restrictions'][number]['type'];

export type AccountPause = (
  | { kind: 'cooling_off'; endsAt: string | null }
  | { kind: 'self_excluded'; endsAt: string | null }
  | { kind: 'region'; countryName: string | null }
  | { kind: 'restriction'; restriction: RestrictionType; reference: string | null }
) & {
  /**
   * The same account ALSO has a withdrawals hold (`paused.withdrawals`, an AML freeze). Set by `accountPause()` for the
   * deposits / gaming pauses only when true (absent otherwise), so every notice composes its copy from the full
   * restriction set and never says "withdrawals stay available" next to a hold (P4-Q19b).
   */
  withdrawalsHeld?: true;
};

/** Which restriction pauses which action (mirrors the API route policies in apps/api/src/modules/auth/guards.ts). */
const BLOCKED_BY: Record<PauseAction, RestrictionType[]> = {
  gaming: ['account_suspended', 'gaming_blocked'],
  deposits: ['account_suspended', 'deposits_blocked'],
  // Withdrawals stay open during a break, a self-exclusion, abroad and even while suspended; only an AML freeze holds them.
  withdrawals: ['withdrawals_frozen'],
};

export function accountPause(
  status:
    Pick<AccountStatus, 'paused' | 'restrictions' | 'selfExclusion' | 'region'> | null | undefined,
  action: PauseAction,
): AccountPause | null {
  if (!status || !status.paused[action]) return null;
  const pause = pauseFor(status, action);
  // A break / deposit block / suspension on an account that ALSO has the withdrawals hold: carry that along (P4-Q19b).
  return action !== 'withdrawals' && status.paused.withdrawals
    ? { ...pause, withdrawalsHeld: true }
    : pause;
}

function pauseFor(
  status: Pick<AccountStatus, 'restrictions' | 'selfExclusion' | 'region'>,
  action: PauseAction,
): AccountPause {
  const restriction = status.restrictions.find((r) => BLOCKED_BY[action].includes(r.type));
  // A suspension outranks everything; for withdrawals only the freeze applies.
  if (restriction && (restriction.type === 'account_suspended' || action === 'withdrawals')) {
    return { kind: 'restriction', restriction: restriction.type, reference: restriction.reference };
  }
  if (action !== 'withdrawals' && status.selfExclusion.active) {
    return status.selfExclusion.kind === 'cooling_off'
      ? { kind: 'cooling_off', endsAt: status.selfExclusion.endsAt }
      : { kind: 'self_excluded', endsAt: status.selfExclusion.endsAt };
  }
  if (action !== 'withdrawals' && !status.region.permitted) {
    const where = status.region.current ?? status.region.declared;
    return { kind: 'region', countryName: where?.name ?? null };
  }
  if (restriction) {
    return { kind: 'restriction', restriction: restriction.type, reference: restriction.reference };
  }
  // Paused for a reason this build does not know yet: still say it is paused (never silently allow).
  return { kind: 'restriction', restriction: BLOCKED_BY[action][0]!, reference: null };
}

/**
 * A restriction refusal (`403 FORBIDDEN details.restriction`, e.g. a withdrawals_frozen hold) as an account pause — for
 * surfaces that learn about the hold from the API's answer instead of the account gate.
 */
export function restrictionPause(err: unknown): AccountPause | null {
  if (!(err instanceof ApiRequestError) || err.code !== 'FORBIDDEN') return null;
  const r = (err.details as { restriction?: unknown } | undefined)?.restriction;
  return r === 'withdrawals_frozen' || r === 'account_suspended'
    ? { kind: 'restriction', restriction: r, reference: null }
    : null;
}

/**
 * What the account gate says about WITHDRAWALS, for copy that would otherwise promise them (P5-Q19b):
 *  - `open`    nothing holds them (or there is no account yet) — the "withdrawals stay open" wording is true;
 *  - `held`    an AML freeze applies (`paused.withdrawals`) — say it is on hold, never that withdrawals stay open;
 *  - `unknown` a signed-in member whose account status has not answered (pending / failed) — make NO availability claim.
 */
export type WithdrawalsState = 'open' | 'held' | 'unknown';

/** Pure form of `useWithdrawalsState` (unit-tested): `status` = the `GET /auth/account-status` answer, if any. */
export function withdrawalsStateOf(
  status: Pick<AccountStatus, 'paused'> | null | undefined,
): WithdrawalsState {
  if (!status) return 'unknown';
  return status.paused.withdrawals ? 'held' : 'open';
}

/**
 * Withdrawals state of the current visitor: a guest has no account to hold (`open` — product wording applies); a
 * member follows the account gate, and is `unknown` until it answers. Every "withdrawals stay open / you can still
 * withdraw / withdrawable now" sentence in the wallet, Global Pool and responsible-gaming screens is composed from it.
 */
export function useWithdrawalsState(): WithdrawalsState {
  const auth = useAuth();
  const gate = useAccountGate();
  if (auth.status === 'guest') return 'open';
  return withdrawalsStateOf(gate.data);
}

/** Picks the copy for a withdrawals state. All three variants are required: no caller can forget the hold. */
export function byWithdrawals<T>(
  state: WithdrawalsState,
  copy: { open: T; held: T; unknown: T },
): T {
  return copy[state];
}

const WHAT: Record<PauseAction, string> = {
  gaming: 'Global Pool entries and games',
  deposits: 'Deposits',
  withdrawals: 'Withdrawals',
};

/**
 * What the player is told about their money next to a pause that is NOT the withdrawals hold itself: composed from the
 * whole restriction set, so "withdrawals stay available" is only said when nothing holds them.
 */
export function withdrawalsLine(pause: Pick<AccountPause, 'withdrawalsHeld'>): string {
  return pause.withdrawalsHeld
    ? 'Your balance stays yours. Withdrawals are on hold too while we review.'
    : 'Your balance stays yours and withdrawals stay available.';
}

/**
 * Copy for an admin restriction (never the internal reason — only the case reference). `existingRequest`: the notice
 * sits on the page of a withdrawal that was requested BEFORE the hold, so it must not say nothing was deducted.
 */
export function restrictionCopy(
  pause: Extract<AccountPause, { kind: 'restriction' }>,
  action: PauseAction,
  opts: { existingRequest?: boolean } = {},
): { title: string; body: string } {
  const ref = pause.reference ? ` (case ${pause.reference})` : '';
  if (pause.restriction === 'account_suspended') {
    // For withdrawals themselves no availability is promised either way — the suspension is the reason given.
    const money =
      action === 'withdrawals'
        ? 'Your money is safe.'
        : pause.withdrawalsHeld
          ? 'Your money is safe, but withdrawals are on hold too.'
          : 'Your money is safe and withdrawals stay available.';
    return {
      title: 'Your account is suspended while a required check is completed',
      body: `${WHAT[action]} are paused${ref}. ${money} Support can tell you exactly what we need.`,
    };
  }
  if (action === 'withdrawals') {
    return {
      title: 'Withdrawals are on hold while we review your account',
      body: opts.existingRequest
        ? `A compliance hold applies to withdrawals${ref}. Your earlier request is shown below as it stands, and your balance stays in your account. Support can explain what’s needed.`
        : `A compliance hold applies to withdrawals${ref}. Nothing has been sent or deducted — your balance stays in your account. Support can explain what’s needed.`,
    };
  }
  return {
    title: `${WHAT[action]} are paused while we review your account`,
    body: `Our team is completing a review${ref}. ${withdrawalsLine(pause)} Support can explain what’s needed.`,
  };
}

/** Inline notice for a paused action: the shared ERR-05 notice for breaks / region, a review notice otherwise. */
export function AccountPauseNotice({
  pause,
  action,
  className,
  existingRequest,
}: {
  pause: AccountPause;
  action: PauseAction;
  className?: string;
  /** On the page of a withdrawal requested before the hold (see `restrictionCopy`). */
  existingRequest?: boolean;
}) {
  if (pause.kind === 'cooling_off' || pause.kind === 'self_excluded') {
    return (
      <RegulatoryNotice
        kind={pause.kind}
        ctx={{ endsAt: pause.endsAt, withdrawalsPaused: pause.withdrawalsHeld }}
        className={className}
      />
    );
  }
  if (pause.kind === 'region') {
    return (
      <RegulatoryNotice
        kind="region"
        ctx={{ countryName: pause.countryName, withdrawalsPaused: pause.withdrawalsHeld }}
        className={className}
      />
    );
  }
  const copy = restrictionCopy(pause, action, { existingRequest });
  return (
    <Alert
      type="restricted"
      title={copy.title}
      className={className}
      actions={
        <>
          <Button asChild size="s" variant="secondary" leadingIcon={<MessageCircle />}>
            <Link href="/support">Contact support</Link>
          </Button>
          <Button asChild size="s" variant="ghost">
            <Link href="/restricted">Account status</Link>
          </Button>
        </>
      }
    >
      {copy.body}
    </Alert>
  );
}
