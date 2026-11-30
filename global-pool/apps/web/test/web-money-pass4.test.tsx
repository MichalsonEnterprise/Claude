/**
 * Close-out pass 4 (web-money): P4-R59b (a comma typed after 3 decimals · MAX fills what the field would hold),
 * P4-R41b (the "couldn't confirm" state lives in the persisted draft · locked intent · policy refusals release the
 * participation lock), P4-Q19b (hold copy composed from the whole restriction set · no quote for a held account),
 * P4-Q16 (an unknown pause state is not "entries open") and P4-DEP (no onboarding-gated query before onboarding).
 * UI wiring is covered by e2e/web-money-pass4.spec.ts.
 */
import { lte } from '@gp/shared/money';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { maxAmountFill, sanitizeAmount } from '@/components/domain/amount-input';
import {
  ParticipatePreview,
  ENTRY_DEFINITE_CODES,
  isPolicyRefusal,
} from '@/components/pool/participate-flow';
import { gamingPause, gamingPauseCheck, pausedLabelFor } from '@/components/pool/pool-hub';
import { limitAmountToSave } from '@/components/rg-history/limit-setter';
import {
  AccountPauseNotice,
  accountPause,
  restrictionCopy,
  restrictionPause,
  withdrawalsLine,
  type AccountPause,
} from '@/components/wallet/account-pause';
import {
  applyDraftPatch,
  clearDraft,
  draftPatchBlocked,
  DRAFT_KEY,
  EMPTY_DRAFT,
  loadDraft,
  parseDraft,
  saveDraft,
  type Draft,
} from '@/components/wallet/withdraw-draft';
import {
  maxFillAmount,
  quoteEnabled,
  WITHDRAWAL_DEFINITE_CODES,
} from '@/components/wallet/withdraw-flow';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { AccountStatus } from '@/lib/api/auth';
import { ApiRequestError, writeOutcome } from '@/lib/api/client';
import type { PoolRoundView } from '@/lib/api/pool';
import { playerDataReady, playerOnboarded } from '@/lib/api/player-ready';
import { historyAvailability } from '@/lib/api/rg-history';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';

// ── fixtures ─────────────────────────────────────────────────────────────────────────────────

const status = (over: Partial<AccountStatus> = {}): AccountStatus => ({
  gate: 'ok',
  onboarded: true,
  status: 'active',
  restrictions: [],
  paused: { gaming: false, deposits: false, withdrawals: false },
  selfExclusion: { active: false, startsAt: null, endsAt: null, kind: null, reopen: null },
  region: { current: null, declared: null, permitted: true },
  isDemo: true,
  ...over,
});
const FROZEN = {
  type: 'withdrawals_frozen',
  since: '2026-11-28T09:00:00.000Z',
  reference: 'FRZ-1A2B3C',
} as const;
const frozenAnd = (type: 'deposits_blocked' | 'gaming_blocked' | 'account_suspended') =>
  status({
    gate: type === 'account_suspended' ? 'suspended' : 'under_review',
    restrictions: [{ type, since: '2026-11-28T09:00:00.000Z', reference: 'REV-9Z8Y7X' }, FROZEN],
    paused: {
      gaming: type !== 'deposits_blocked',
      deposits: type !== 'gaming_blocked',
      withdrawals: true,
    },
  });
const onBreak = status({
  gate: 'self_excluded',
  paused: { gaming: true, deposits: true, withdrawals: false },
  selfExclusion: {
    active: true,
    startsAt: '2026-11-28T10:00:00.000Z',
    endsAt: '2026-11-29T10:00:00.000Z',
    kind: 'cooling_off',
    reopen: null,
  },
});
const apiErr = (code: string, statusCode = 403, details?: Record<string, unknown>) =>
  new ApiRequestError(statusCode, '/x', code, code, 'req-1', undefined, details);

const GUEST: AuthContextValue = {
  mode: 'mock',
  status: 'guest',
  user: null,
  signIn: () => undefined,
  signUp: () => undefined,
  signOut: () => Promise.resolve(),
  getAccessToken: () => Promise.resolve(null),
  openAuth: () => undefined,
};
const MEMBER: AuthContextValue = { ...GUEST, status: 'member' };
function render(node: React.ReactNode, auth: AuthContextValue = MEMBER): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <TooltipProvider>{node}</TooltipProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}
/** Visible text of server markup (tags stripped, entities decoded). */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

// ── P4-R59b ──────────────────────────────────────────────────────────────────────────────────

describe('P4-R59b · a comma typed after 3 fraction digits never multiplies the amount', () => {
  it('trailing "," on a value with 3 decimals is dropped (6-decimal field: value kept)', () => {
    expect(sanitizeAmount('12.345,', 6)).toBe('12.345');
    expect(sanitizeAmount('0.001,', 6)).toBe('0.001');
    expect(sanitizeAmount('5.000,', 6)).toBe('5.000');
    expect(sanitizeAmount('1.234,', 6)).toBe('1.234');
    expect(sanitizeAmount('4.875,', 6)).toBe('4.875');
    expect(sanitizeAmount('999.999,', 6)).toBe('999.999');
  });
  it('…and in a 2-decimal field it is just the typed value cut to 2 decimals (never ×1000)', () => {
    for (const v of ['12.345,', '0.001,', '5.000,', '1.234,', '4.875,', '999.999,']) {
      const out = sanitizeAmount(v, 2);
      expect(out, v).toBe(v.replace(',', '').replace(/(\.\d\d)\d$/, '$1'));
      expect(out.endsWith('.'), v).toBe(false);
    }
  });
  it('an exhaustive sweep: for every digits.dd[d] value a trailing comma keeps the integer part', () => {
    for (let int = 0; int < 2_000; int += 7) {
      for (const frac of ['000', '001', '345', '999', '5', '50', '505']) {
        const v = `${int}.${frac},`;
        const out = sanitizeAmount(v, 6);
        expect(out, v).toBe(`${int}.${frac}`);
      }
    }
  });
  it('1 and 2 fraction digits still behave (R59b), and pasted amounts keep their thousands', () => {
    expect(sanitizeAmount('0.5,', 2)).toBe('0.5');
    expect(sanitizeAmount('12.50,', 2)).toBe('12.50');
    expect(sanitizeAmount('9,215.30', 2)).toBe('9215.30');
    expect(sanitizeAmount('9.215,30', 2)).toBe('9215.30');
    expect(sanitizeAmount('1.234.567,89', 2)).toBe('1234567.89');
    expect(sanitizeAmount('1,000,000.00', 2)).toBe('1000000.00');
    // a pasted comma-decimal value has digits AFTER its comma
    expect(sanitizeAmount('1.234,5', 2)).toBe('1234.5');
    expect(sanitizeAmount('12.345,67', 2)).toBe('12345.67');
  });
  it('the MAX value is exactly what the field would hold: rounded DOWN to its decimals, never above the cap', () => {
    expect(maxAmountFill('12.345', undefined, 2)).toBe('12.34');
    expect(maxAmountFill('9215.30', undefined, 2)).toBe('9215.30');
    expect(maxAmountFill('0.001', undefined, 2)).toBe('0.00');
    expect(maxAmountFill('12.345', undefined, 6)).toBe('12.345000');
    // the lower of available / max is the cap
    expect(maxAmountFill('500.00', '120.009', 2)).toBe('120.00');
    expect(maxAmountFill('50.00', '120.009', 2)).toBe('50.00');
    // the withdraw flow's MAX chip is the same function
    expect(maxFillAmount('100.005')).toBe('100.00');
    // property: sanitizing the filled value changes nothing, and it never exceeds the cap
    for (const available of [
      '12.345',
      '0.999999',
      '1234.567891',
      '7',
      '100.10',
      '0.01',
      '99999.999',
    ]) {
      for (const dec of [0, 2, 3, 6]) {
        const fill = maxAmountFill(available, undefined, dec);
        expect(sanitizeAmount(fill, dec), `${available}/${dec}`).toBe(fill);
        expect(lte(fill, available), `${available}/${dec}`).toBe(true);
      }
    }
  });
  it('a limit save sends what its field holds — a stored 3-decimal limit is not silently cut to 2 decimals', () => {
    expect(limitAmountToSave('12.345')).toBe('12.345');
    expect(limitAmountToSave('500.00')).toBe('500.00');
    expect(limitAmountToSave('1,000')).toBe('1000');
    expect(limitAmountToSave('0.123456789')).toBe('0.123456');
  });
  it('a typed comma after MAX leaves the shown value unchanged (the reproduction of the report)', () => {
    const shown = maxAmountFill('12.345', undefined, 2); // available 12.345 USDT from an on-chain deposit
    expect(sanitizeAmount(`${shown},`, 2)).toBe(shown);
  });
});

// ── P4-R41b ──────────────────────────────────────────────────────────────────────────────────

const KEY = '3f6c9f6e-0000-4000-8000-000000000001';
const draftWith = (over: Partial<Draft>): Draft => ({
  ...EMPTY_DRAFT,
  address: '0x1111111111111111111111111111111111111111',
  amount: '60.00',
  confirmed: true,
  idempotencyKey: KEY,
  ...over,
});

class MemoryStorage implements Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

describe('P4-R41b · the withdrawal draft keeps the unresolved flag next to the idempotency key', () => {
  it('survives a remount / reload: save → load gives the same key AND the unresolved flag', () => {
    const store = new MemoryStorage();
    saveDraft(store, draftWith({ unresolved: true }));
    const back = loadDraft(store);
    expect(back).toMatchObject({ idempotencyKey: KEY, unresolved: true, amount: '60.00' });
    expect(JSON.parse(store.getItem(DRAFT_KEY)!)).toMatchObject({ unresolved: true });
  });
  it('is dropped with the draft (definite success / discard) — the same key the R38b registry clears', () => {
    const store = new MemoryStorage();
    saveDraft(store, draftWith({ unresolved: true }));
    clearDraft(store);
    expect(loadDraft(store)).toBeNull();
    expect(DRAFT_KEY).toBe('gp.withdrawDraft');
  });
  it('a stored flag without a key does not count; garbage and non-objects give no draft; storage may throw', () => {
    expect(parseDraft('{"unresolved":true,"amount":"1.00"}')?.unresolved).toBe(false);
    expect(parseDraft('not json')).toBeNull();
    expect(parseDraft('[]')).toBeNull();
    expect(parseDraft('"x"')).toBeNull();
    expect(parseDraft(null)).toBeNull();
    // an old draft (before the flag existed) loads as resolved
    expect(
      parseDraft(JSON.stringify({ ...draftWith({}), unresolved: undefined }))?.unresolved,
    ).toBe(false);
    const angry = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('SecurityError');
      },
      removeItem() {
        throw new Error('SecurityError');
      },
    };
    expect(loadDraft(angry)).toBeNull();
    expect(() => saveDraft(angry, EMPTY_DRAFT)).not.toThrow();
    expect(() => clearDraft(angry)).not.toThrow();
  });
  it('while unresolved nothing that defines the withdrawal can change (Back-and-edit cannot book a second one)', () => {
    const locked = draftWith({ unresolved: true });
    for (const patch of [
      { amount: '61.00' },
      { address: '0x2222222222222222222222222222222222222222' },
      { network: 'polygon' as const },
      { idempotencyKey: null },
      { confirmed: false },
      { amount: '61.00', idempotencyKey: null, confirmed: false }, // what AmountStep's onChange sends
    ]) {
      expect(draftPatchBlocked(locked, patch)).toBe(true);
      expect(applyDraftPatch(locked, patch)).toBe(locked);
    }
    // the flag itself: setting it again changes nothing; a definite answer releases it, with the rest of the patch
    expect(applyDraftPatch(locked, { unresolved: true })).toEqual(locked);
    expect(applyDraftPatch(locked, { unresolved: false })).toEqual({
      ...locked,
      unresolved: false,
    });
    expect(
      applyDraftPatch(locked, { unresolved: false, idempotencyKey: null }).idempotencyKey,
    ).toBeNull();
    // resolved drafts edit freely (and sending marks the request as unresolved)
    const free = draftWith({});
    expect(applyDraftPatch(free, { amount: '61.00' }).amount).toBe('61.00');
    expect(applyDraftPatch(free, { unresolved: true }).unresolved).toBe(true);
    expect(draftPatchBlocked(free, { amount: '61.00' })).toBe(false);
  });
  it('a retry of the persisted unresolved request that is refused before the key lookup stays "unknown", never "wasn\'t requested"', () => {
    const restored = loadDraft(
      (() => {
        const s = new MemoryStorage();
        saveDraft(s, draftWith({ unresolved: true }));
        return s;
      })(),
    )!;
    const opts = { pendingUnknown: restored.unresolved, definiteCodes: WITHDRAWAL_DEFINITE_CODES };
    expect(writeOutcome(apiErr('RATE_LIMITED', 429), opts)).toBe('unknown');
    expect(writeOutcome(apiErr('UNAUTHORIZED', 401), opts)).toBe('unknown');
    expect(
      writeOutcome(apiErr('FORBIDDEN', 403, { restriction: 'withdrawals_frozen' }), opts),
    ).toBe('unknown');
    // errors raised inside the idempotent transaction are definite answers
    expect(writeOutcome(apiErr('INSUFFICIENT_FUNDS', 422), opts)).toBe('refused');
  });
});

describe('P4-R41b · the API kill switch is a definite refusal of a FIRST attempt, never a lost answer', () => {
  const flag = (extra: Record<string, unknown> = { flag: 'withdrawals.enabled' }) =>
    apiErr('SERVICE_UNAVAILABLE', 503, extra);
  it('first attempt: nothing was booked (raised before the idempotency lookup and any write)', () => {
    for (const codes of [WITHDRAWAL_DEFINITE_CODES, ENTRY_DEFINITE_CODES])
      expect(writeOutcome(flag(), { pendingUnknown: false, definiteCodes: codes })).toBe('refused');
  });
  it('a retry of an unanswered attempt, a plain 503 and a proxy 503 still say nothing about it', () => {
    const opts = { pendingUnknown: true, definiteCodes: WITHDRAWAL_DEFINITE_CODES };
    expect(writeOutcome(flag(), opts)).toBe('unknown');
    const first = { pendingUnknown: false, definiteCodes: WITHDRAWAL_DEFINITE_CODES };
    expect(writeOutcome(apiErr('SERVICE_UNAVAILABLE', 503), first)).toBe('unknown');
    expect(writeOutcome(apiErr('HTTP_ERROR', 503), first)).toBe('unknown');
    expect(writeOutcome(apiErr('INTERNAL', 500), first)).toBe('unknown');
    expect(writeOutcome(new Error('Failed to fetch'), first)).toBe('unknown');
  });
});

describe('P4-R41b · participation: a standing policy refusal ends the lock of an unanswered attempt', () => {
  it('SELF_EXCLUDED (break or exclusion) and GEO_RESTRICTED are policy refusals; others are not', () => {
    expect(isPolicyRefusal(apiErr('SELF_EXCLUDED', 403, { kind: 'cooling_off' }))).toBe(true);
    expect(isPolicyRefusal(apiErr('SELF_EXCLUDED', 403))).toBe(true);
    expect(isPolicyRefusal(apiErr('GEO_RESTRICTED', 403, { country: 'US' }))).toBe(true);
    expect(isPolicyRefusal(apiErr('RATE_LIMITED', 429))).toBe(false);
    expect(isPolicyRefusal(apiErr('KYC_REQUIRED', 403))).toBe(false);
    expect(isPolicyRefusal(apiErr('FORBIDDEN', 403, { restriction: 'gaming_blocked' }))).toBe(
      false,
    );
    expect(isPolicyRefusal(new Error('network'))).toBe(false);
    // …they are NOT among the codes that prove the earlier attempt was not committed
    expect(ENTRY_DEFINITE_CODES).not.toContain('SELF_EXCLUDED');
    expect(
      writeOutcome(apiErr('SELF_EXCLUDED', 403), {
        pendingUnknown: true,
        definiteCodes: ENTRY_DEFINITE_CODES,
      }),
    ).toBe('unknown');
  });
});

// ── P4-Q19b ──────────────────────────────────────────────────────────────────────────────────

describe('P4-Q19b · hold copy is composed from the whole restriction set', () => {
  it('never says "withdrawals stay available" next to a withdrawals_frozen hold', () => {
    for (const [type, action] of [
      ['deposits_blocked', 'deposits'],
      ['gaming_blocked', 'gaming'],
      ['account_suspended', 'deposits'],
      ['account_suspended', 'gaming'],
    ] as const) {
      const pause = accountPause(frozenAnd(type), action);
      expect(pause, `${type}/${action}`).toMatchObject({
        kind: 'restriction',
        withdrawalsHeld: true,
      });
      const copy = restrictionCopy(pause as Extract<AccountPause, { kind: 'restriction' }>, action);
      const all = `${copy.title} ${copy.body}`;
      expect(all, `${type}/${action}`).not.toMatch(/withdrawals stay available/i);
      expect(all, `${type}/${action}`).toMatch(/withdrawals are on hold/i);
      // the rendered notice (what the pool hub, participate modal and deposit page show) agrees
      expect(text(render(<AccountPauseNotice pause={pause!} action={action} />))).not.toMatch(
        /withdrawals stay available/i,
      );
    }
  });
  it('still says it when nothing holds withdrawals', () => {
    const blocked = status({
      gate: 'under_review',
      restrictions: [
        { type: 'deposits_blocked', since: '2026-11-28T09:00:00.000Z', reference: 'REV-1' },
      ],
      paused: { gaming: false, deposits: true, withdrawals: false },
    });
    const pause = accountPause(blocked, 'deposits')!;
    expect(pause).not.toHaveProperty('withdrawalsHeld');
    expect(restrictionCopy(pause as never, 'deposits').body).toMatch(/withdrawals stay available/);
    expect(withdrawalsLine({})).toMatch(/withdrawals stay available/);
    expect(withdrawalsLine({ withdrawalsHeld: true })).not.toMatch(/stay available/);
    // a suspended account WITHOUT the freeze keeps its availability sentence
    const suspended = status({
      gate: 'suspended',
      restrictions: [
        { type: 'account_suspended', since: '2026-11-28T09:00:00.000Z', reference: 'SUS-1' },
      ],
      paused: { gaming: true, deposits: true, withdrawals: false },
    });
    expect(restrictionCopy(accountPause(suspended, 'gaming') as never, 'gaming').body).toMatch(
      /withdrawals stay available/,
    );
  });
  it('a break / self-exclusion on a frozen account tells the ERR-05 notice about the hold', () => {
    const both = {
      ...onBreak,
      paused: { gaming: true, deposits: true, withdrawals: true },
      restrictions: [FROZEN],
    };
    const pause = accountPause(both, 'deposits')!;
    expect(pause).toMatchObject({ kind: 'cooling_off', withdrawalsHeld: true });
    const out = text(render(<AccountPauseNotice pause={pause} action="deposits" />));
    expect(out).not.toMatch(/never blocked by a break|withdraw your balance at any time/i);
    // without the freeze the pause carries no flag (and the pass-2 shape is unchanged)
    expect(accountPause(onBreak, 'gaming')).toEqual({
      kind: 'cooling_off',
      endsAt: '2026-11-29T10:00:00.000Z',
    });
  });
  it('the withdrawals page itself: no availability claim; an existing request is not "nothing deducted"', () => {
    const hold = accountPause(frozenAnd('deposits_blocked'), 'withdrawals') as Extract<
      AccountPause,
      { kind: 'restriction' }
    >;
    expect(hold.restriction).toBe('withdrawals_frozen');
    expect(restrictionCopy(hold, 'withdrawals').body).toMatch(/Nothing has been sent or deducted/);
    const existing = restrictionCopy(hold, 'withdrawals', { existingRequest: true });
    expect(existing.body).not.toMatch(/nothing has been sent or deducted/i);
    expect(existing.body).toMatch(/earlier request/i);
    const suspendedForWithdrawals = restrictionCopy(
      { kind: 'restriction', restriction: 'account_suspended', reference: null },
      'withdrawals',
    );
    expect(suspendedForWithdrawals.body).not.toMatch(/stay available/i);
  });
  it('restrictionPause reads a restriction refusal (the API answer) as the same pause', () => {
    expect(
      restrictionPause(apiErr('FORBIDDEN', 403, { restriction: 'withdrawals_frozen' })),
    ).toEqual({
      kind: 'restriction',
      restriction: 'withdrawals_frozen',
      reference: null,
    });
    expect(
      restrictionPause(apiErr('FORBIDDEN', 403, { restriction: 'deposits_blocked' })),
    ).toBeNull();
    expect(restrictionPause(apiErr('RATE_LIMITED', 429))).toBeNull();
    expect(restrictionPause(null)).toBeNull();
  });
  it('no fee quote is requested (or polled) for a held account', () => {
    expect(quoteEnabled('100.00', false)).toBe(true);
    expect(quoteEnabled('100.00', true)).toBe(false);
    expect(quoteEnabled('', false)).toBe(false);
    expect(quoteEnabled('0', false)).toBe(false);
    expect(quoteEnabled('12.', false)).toBe(false);
    expect(quoteEnabled('abc', false)).toBe(false);
  });
});

// ── P4-Q16 ───────────────────────────────────────────────────────────────────────────────────

describe('P4-Q16 · an unknown pause state is not "entries are open"', () => {
  it('a member is "checking" until the account gate (or an RG pause) answers; guests are unchanged', () => {
    expect(gamingPauseCheck(false, { isError: false }, undefined)).toBe('ready');
    expect(gamingPauseCheck(true, { isError: false }, undefined)).toBe('checking');
    expect(gamingPauseCheck(true, { isError: false }, null)).toBe('checking');
    // RG answered first, with nothing paused: still not known (an admin restriction would only be in the gate)
    expect(
      gamingPauseCheck(true, { isError: false }, { selfExclusion: { active: false } } as never),
    ).toBe('checking');
    // RG answered first and shows a break: known (what gamingPause falls back on)
    expect(
      gamingPauseCheck(true, { isError: false }, { selfExclusion: { active: true } } as never),
    ).toBe('ready');
    expect(gamingPauseCheck(true, { data: status(), isError: false }, undefined)).toBe('ready');
    // a failed gate with nothing else: say so (Try again), never an enabled button
    expect(gamingPauseCheck(true, { isError: true }, undefined)).toBe('failed');
    expect(
      gamingPauseCheck(true, { isError: true }, { selfExclusion: { active: false } } as never),
    ).toBe('failed');
  });
  it('the disabled labels: a status while checking, a verdict once known', () => {
    expect(pausedLabelFor(null, 'ready')).toBeNull();
    expect(pausedLabelFor(null, 'checking')).toMatchObject({
      full: 'Checking your account…',
      short: 'Checking…',
      checking: true,
    });
    expect(pausedLabelFor(null, 'failed')?.full).toBe('Couldn’t check your account');
    const brk = gamingPause(onBreak, null)!;
    expect(pausedLabelFor(brk, 'ready')).toMatchObject({
      full: 'Paused during your break',
      short: 'Paused · break',
    });
    // a known pause wins over a (stale) check state
    expect(pausedLabelFor(brk, 'checking')?.full).toBe('Paused during your break');
  });
  describe('ParticipateFlow body with a pause set', () => {
    const round = {
      id: 'r1',
      number: 1248,
      numberLabel: '#1,248',
      status: 'open',
      statusLabel: 'Open',
      opensAt: '2026-11-30T08:00:00.000Z',
      openedAt: '2026-11-30T08:00:00.000Z',
      closesAt: '2026-11-30T20:00:00.000Z',
      closedAt: null,
      entryPrice: '10.00',
      platformFeePerEntry: '0.05',
      participants: 3412,
      entries: 18640,
      poolBalance: '186400.00',
      platformFees: '932.00',
      thresholds: { minParticipants: 1000, minPool: '50000.00', met: true },
      prizeDistribution: [],
      draw: null,
      winners: [],
      cancellation: null,
      settledAt: null,
      isDemo: true,
    } as PoolRoundView;
    const body = (extra: Partial<React.ComponentProps<typeof ParticipatePreview>> = {}) =>
      text(
        render(
          <ParticipatePreview
            open
            onOpenChange={() => undefined}
            round={round}
            myEntries={0}
            available="9215.30"
            limits={[]}
            limitsStatus="ready"
            defaultEntries={1}
            error={null}
            unknownOutcome={false}
            alreadyUsed={false}
            earlierUnknown={false}
            staleRound={false}
            onCancel={() => undefined}
            onSubmit={() => Promise.resolve()}
            desktop
            {...extra}
          />,
        ),
      );
    const confirmDisabled = (html: string) => /<button[^>]*type="submit"[^>]*disabled/.test(html);
    const raw = (extra: Partial<React.ComponentProps<typeof ParticipatePreview>> = {}) =>
      render(
        <ParticipatePreview
          open
          onOpenChange={() => undefined}
          round={round}
          myEntries={0}
          available="9215.30"
          limits={[]}
          limitsStatus="ready"
          defaultEntries={1}
          error={null}
          unknownOutcome={false}
          alreadyUsed={false}
          earlierUnknown={false}
          staleRound={false}
          onCancel={() => undefined}
          onSubmit={() => Promise.resolve()}
          desktop
          {...extra}
        />,
      );
    it('a break: the notice is shown, the limit meter is not, Confirm is disabled', () => {
      const paused = gamingPause(onBreak, null);
      const html = raw({ paused });
      const out = text(html);
      expect(out).toMatch(/break until/i);
      expect(out).not.toMatch(/Within your|No participation limit set/);
      expect(confirmDisabled(html)).toBe(true);
    });
    it('an admin gaming restriction on a frozen account: the notice does not claim withdrawals stay available', () => {
      const paused = accountPause(frozenAnd('gaming_blocked'), 'gaming');
      const out = body({ paused });
      expect(out).toMatch(/Global Pool entries and games are paused while we review your account/);
      expect(out).not.toMatch(/withdrawals stay available/i);
    });
    it('the pause state is not known yet: "Checking your account…", Confirm disabled even with consent', () => {
      const html = raw({ pauseUnknown: true });
      expect(text(html)).toMatch(/Checking your account…/);
      expect(confirmDisabled(html)).toBe(true);
    });
    it('a locked retry keeps working while the pause is unknown (it re-sends the same key)', () => {
      const html = raw({
        pauseUnknown: true,
        unknownOutcome: true,
        error: new Error('Failed to fetch'),
      });
      expect(text(html)).toMatch(/couldn’t confirm your entries/i);
      expect(text(html)).not.toMatch(/Checking your account…/);
    });
    it('a policy refusal that ended the lock: the ERR-05 notice AND the earlier attempt are both visible', () => {
      const err = apiErr('SELF_EXCLUDED', 403, {
        kind: 'cooling_off',
        endsAt: '2026-12-01T10:00:00.000Z',
      });
      const out = body({ error: err, earlierUnknown: true });
      expect(out).toMatch(/break/i);
      expect(out).toMatch(/couldn’t confirm your earlier attempt/i);
      expect(out).toMatch(/may already be placed/);
      expect(out).not.toMatch(/Nothing was charged/);
    });
    it('after a round roll-over the locked attempt keeps its own round (no odds for a round the hub moved past)', () => {
      const old = {
        ...round,
        id: 'r0',
        number: 1247,
        closesAt: '2026-11-29T20:00:00.000Z',
      };
      const out = body({
        round: old,
        staleRound: true,
        unknownOutcome: true,
        error: new Error('Failed to fetch'),
      });
      expect(out).not.toMatch(/chance of 1st prize/);
      expect(body({ round: old, staleRound: false })).toMatch(/chance of 1st prize/);
    });
  });
});

// ── P4-DEP ───────────────────────────────────────────────────────────────────────────────────

describe('P4-DEP · no onboarding-gated query before onboarding, also on pages exempt from the redirect', () => {
  const profile = (onboardingRequired: boolean) => ({ onboardingRequired }) as never;
  it('playerDataReady lets exempt pages (RG) through — history queries use the strict gate instead', () => {
    const notOnboarded = { status: 'member', syncing: false, profile: profile(true) } as const;
    expect(playerDataReady(notOnboarded, '/responsible-gaming/cooling-off')).toBe(true);
    expect(playerOnboarded(notOnboarded)).toBe(false);
    expect(playerOnboarded({ status: 'member', syncing: true, profile: null })).toBe(false);
    expect(playerOnboarded({ status: 'guest', syncing: false, profile: null })).toBe(false);
    expect(playerOnboarded({ status: 'member', syncing: false, profile: profile(false) })).toBe(
      true,
    );
    // a failed profile load lets the queries run (and show their own errors) instead of waiting forever
    expect(playerOnboarded({ status: 'member', syncing: false, profile: null })).toBe(true);
  });
  it('historyAvailability: loading → onboarding (say so) → ready', () => {
    expect(historyAvailability({ status: 'guest', syncing: false, profile: null })).toBe('loading');
    expect(historyAvailability({ status: 'member', syncing: true, profile: null })).toBe('loading');
    expect(historyAvailability({ status: 'member', syncing: false, profile: profile(true) })).toBe(
      'onboarding',
    );
    expect(historyAvailability({ status: 'member', syncing: false, profile: profile(false) })).toBe(
      'ready',
    );
  });
});
