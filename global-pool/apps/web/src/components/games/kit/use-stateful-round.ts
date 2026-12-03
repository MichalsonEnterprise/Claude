'use client';

import { money } from '@gp/shared/money';
import { useQueryClient, type QueryKey, type UseQueryResult } from '@tanstack/react-query';
import * as React from 'react';

import { holdRealityCheck } from '@/components/rg-history/reality-check';
import { authKeys } from '@/lib/api/auth';
import { applySettledBet, gameKeys, gamesApi, type GameBetView } from '@/lib/api/games';
import { rgKeys } from '@/lib/api/rg-history';

import { presentGate, type BetFreeze } from './freeze';
import { useBetRunner, type BetRunner } from './use-bet-runner';
import type { GameGateState } from './use-game-gate';
import { useReducedMotion } from './use-reduced-motion';

/** A bet view of a server-held round (Vault Sweeper board, High Card run): the write responses add `round` + `balance`. */
export type StatefulBet = GameBetView & { round?: unknown; balance?: string };

/** Refusal kinds that mean "a limit or restriction now applies" (the RG / account caches are refreshed). */
export const PAUSED_KINDS = ['loss_limit', 'time_limit', 'self_excluded', 'region', 'blocked'] as const;

interface Intent<B> {
  kind: 'start' | 'action';
  prev: B | null;
  send: (idempotencyKey: string) => Promise<B>;
}

export interface StatefulRoundOptions<B extends StatefulBet> {
  slug: string;
  /** From `useGameGate()` — the credits / gate the screen shows are frozen from an intent until its result has landed. */
  gate: GameGateState;
  /** `GET …/rounds/current` — the open round (recovery after a reload / reconnect). */
  current: UseQueryResult<B | null>;
  currentKey: QueryKey;
  /**
   * How long a SETTLING response takes to land on screen (tile flip, card turn) — 0 shows it at once. Reduced motion
   * always shows it at once. Nothing that states the result (balance, history, session bar, result card) moves before.
   */
  landMs: (prev: B | null, next: B) => number;
  /**
   * `GET /games/bets/:id` (used when a round was finished in another tab / device) carries no `round` view. Rebuild it
   * from the stored settled outcome so the table, the stat tiles and the history strip tell the same story as the banner.
   */
  hydrateSettled?: (bet: B) => B;
}

export interface StatefulRound<B extends StatefulBet> {
  /** What the table shows: the open round, or the settled round once its reveal has landed (null = no round). */
  bet: B | null;
  round: B['round'] | null;
  /** The round is open on the server (stake taken, result still to come). */
  open: boolean;
  /** A settling response is on screen but its reveal has not landed yet (result card / balance / history wait). */
  landing: boolean;
  /** A settled round whose reveal has landed — the result may be stated. */
  settledShown: boolean;
  runner: BetRunner<B>;
  /** A start / action request is in flight (or reconnecting). */
  busy: boolean;
  starting: boolean;
  reconnecting: boolean;
  /** The gate / credits / loss meter as shown: frozen from an intent until its result has landed. */
  shown: GameGateState;
  /** The balance stake checks read (frozen while an intent is in flight). */
  balance: string | null;
  /** A round recovered from the server (reload, another tab) — drives the "restored" banner. */
  restored: B | null;
  dismissRestored: () => void;
  /** A request whose answer never arrived (the server may have it) — offer "Reload round". */
  lostRequest: boolean;
  reload: () => void;
  /** Show a settled round again as "no round" (the player changes the bet / mines). */
  clearSettled: () => void;
  /** Send one intent: freezes what the screen shows, one idempotency key, retried with the same key. */
  run: (kind: 'start' | 'action', send: (idempotencyKey: string) => Promise<B>, stakeMinus: string | null) => Promise<B | null>;
  /** Reality checks wait while this is true. */
  inPlay: boolean;
}

/**
 * Shared engine of the server-held round screens (Vault Sweeper, High Card) — what Twenty-One does for a hand:
 *
 * - every intent (start, tile, call, skip, cash-out) is ONE request with ONE idempotency key (`useBetRunner`), retried with
 *   the same key after a dropped connection, so it is applied at most once;
 * - **no early reveal**: a settling response is held (`landing`) until its reveal has landed; the balance, session bar,
 *   history and result card only move then, and everything the screen states about balance / loss limit is the snapshot
 *   taken when the intent started (P5-Q28);
 * - recovery: an open round from `GET …/rounds/current` is restored as it was; a round finished in another tab is loaded
 *   as settled; coming back online re-syncs; reality checks are held from the start to the landed result.
 */
export function useStatefulRound<B extends StatefulBet>(opts: StatefulRoundOptions<B>): StatefulRound<B> {
  const { slug, gate, current, currentKey, landMs, hydrateSettled } = opts;
  const qc = useQueryClient();
  const reduced = useReducedMotion();

  const initial = current.data ?? null;
  const [bet, setBet] = React.useState<B | null>(initial);
  const [landing, setLanding] = React.useState(false);
  const [restored, setRestored] = React.useState<B | null>(initial && initial.status === 'active' ? initial : null);
  const [locked, setLocked] = React.useState<BetFreeze | null>(null);
  const [lostRequest, setLostRequest] = React.useState(false);
  const settledPending = React.useRef<B | null>(null);
  const landTimer = React.useRef<number | null>(null);
  const intent = React.useRef<Intent<B> | null>(null);
  const betRef = React.useRef<B | null>(bet);
  betRef.current = bet;

  const finalize = React.useCallback(() => {
    if (landTimer.current !== null) {
      window.clearTimeout(landTimer.current);
      landTimer.current = null;
    }
    const settled = settledPending.current;
    settledPending.current = null;
    if (settled) {
      applySettledBet(qc, slug, settled);
      void qc.invalidateQueries({ queryKey: currentKey });
    }
    setLocked(null);
    setLanding(false);
  }, [qc, slug, currentKey]);

  /** Show a server response; a settling one lands first, then the balance / history / result may move. */
  const apply = React.useCallback(
    (next: B, prev: B | null) => {
      setBet(next);
      setRestored(null);
      setLostRequest(false);
      // keep the open-round cache in step with what the table shows (recovery compares against it)
      qc.setQueryData(currentKey, next.status === 'active' ? next : null);
      if (next.status === 'settled') {
        settledPending.current = next;
        const ms = reduced ? 0 : landMs(prev, next);
        if (ms <= 0) finalize();
        else {
          setLanding(true);
          if (landTimer.current !== null) window.clearTimeout(landTimer.current);
          landTimer.current = window.setTimeout(finalize, ms);
        }
      } else {
        // the stake is already taken (start) or nothing changed (a safe step): patch the balance, thaw the snapshot
        applySettledBet(qc, slug, next);
        setLocked(null);
      }
    },
    [qc, slug, currentKey, reduced, landMs, finalize],
  );

  // left the page mid-reveal: the round is settled on the server — sync balance + history now
  React.useEffect(
    () => () => {
      if (landTimer.current !== null) window.clearTimeout(landTimer.current);
      const settled = settledPending.current;
      if (settled) applySettledBet(qc, slug, settled);
    },
    [qc, slug],
  );

  const runner = useBetRunner<B>((key) => intent.current!.send(key), {
    onSettled: (b) => apply(b, intent.current?.prev ?? null),
    onError: (e) => {
      setLocked(null);
      if ((PAUSED_KINDS as readonly string[]).includes(e.kind)) {
        void qc.invalidateQueries({ queryKey: rgKeys.all });
        void qc.invalidateQueries({ queryKey: authKeys.accountStatus });
      }
      if (e.kind === 'network') setLostRequest(true);
      if (e.kind === 'conflict' || e.kind === 'action_not_allowed' || e.kind === 'round_in_progress' || e.kind === 'network') void current.refetch();
      void qc.invalidateQueries({ queryKey: gameKeys.credits });
    },
  });

  // ── recovery: an open round on the server is restored as it was ────────────────────────────────
  const c = current.data;
  React.useEffect(() => {
    if (current.isPending || current.isFetching || runner.busy || landing) return;
    const shownNow = betRef.current;
    if (c && c.status === 'active') {
      if (!shownNow || shownNow.id !== c.id || shownNow.status !== 'active' || JSON.stringify(shownNow.round) !== JSON.stringify(c.round)) {
        const fresh = !shownNow || shownNow.id !== c.id;
        setBet(c);
        if (fresh) setRestored(c);
        setLostRequest(false);
      }
      return;
    }
    // the round we show as open was finished elsewhere (another tab / device): load its settled view
    if (c === null && shownNow && shownNow.status === 'active') {
      const id = shownNow.id;
      void gamesApi.bet(id).then(
        (b) => {
          if (b.status !== 'settled') return;
          const settled = { ...(b as unknown as B) };
          apply(hydrateSettled && !settled.round ? hydrateSettled(settled) : settled, shownNow);
        },
        () => undefined,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c, current.isPending, current.isFetching, runner.busy, landing]);

  // back online with an open round: resync from the server
  React.useEffect(() => {
    if (gate.online && betRef.current?.status === 'active' && !runner.busy) void current.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gate.online]);

  const open = bet?.status === 'active';
  const inPlay = open || landing || runner.busy;
  // reality checks only between rounds: hold from the start to the landed result
  React.useEffect(() => {
    if (!inPlay) return;
    return holdRealityCheck();
  }, [inPlay]);

  const shown = presentGate(gate, locked);

  const run = React.useCallback<StatefulRound<B>['run']>(
    (kind, send, stakeMinus) => {
      const cr = shown.credits;
      setLocked(
        cr
          ? {
              gate: shown.gate,
              credits: { ...cr, balance: money(cr.balance).minus(money(stakeMinus ?? '0')).toFixed() },
              lossLimit: shown.lossLimit,
              balance: cr.balance,
            }
          : null,
      );
      setLostRequest(false);
      if (kind === 'start') {
        setBet(null);
        setRestored(null);
      }
      intent.current = { kind, prev: betRef.current, send };
      return runner.run();
    },
    [shown.credits, shown.gate, shown.lossLimit, runner],
  );

  return {
    bet,
    round: bet?.round ?? null,
    open,
    landing,
    settledShown: bet?.status === 'settled' && !landing,
    runner,
    busy: runner.busy,
    starting: runner.busy && intent.current?.kind === 'start',
    reconnecting: runner.phase === 'reconnecting',
    shown,
    balance: locked ? locked.balance : (gate.credits?.balance ?? null),
    restored,
    dismissRestored: () => setRestored(null),
    lostRequest,
    reload: () => {
      setLostRequest(false);
      void current.refetch();
    },
    clearSettled: () => {
      if (betRef.current?.status === 'settled' && !landing) setBet(null);
    },
    run,
    inPlay,
  };
}
