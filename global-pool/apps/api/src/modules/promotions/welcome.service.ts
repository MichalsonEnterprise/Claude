import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FAIR_GAMES } from '@gp/shared/fair';
import { money } from '@gp/shared/money';
import {
  PROMO_TERMS_VERSION,
  WELCOME_OFFER,
  startOfUtcDay,
  wageringProgress,
  welcomeConsent,
  welcomeContribution,
  welcomeContributionPercent,
  welcomeWageringRequired,
  type WelcomeStatus,
  type WelcomeTimelineEvent,
  type WelcomeView,
} from '@gp/shared/promotions';

import { AppError } from '../../common/errors';
import type { AuthUser, GpRequest, RequestMeta } from '../../common/request';
import { PrismaService, type Tx } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ResponsibleGamingService } from '../compliance/responsible-gaming.service';
import { CreditsService } from '../games/engine/credits.service';
import { GameClock } from '../games/engine/games-common';
import { IdempotencyService } from '../idempotency/idempotency.service';
import { BetsQueryService } from './bets-query.service';
import { PromoEligibilityService } from './eligibility.service';
import { PromoPayoutService } from './payout.service';
import { baseView, iso, toJson } from './promotions-common';

type Db = PrismaService | Tx;
type Grant = NonNullable<Awaited<ReturnType<PrismaService['promoBonusGrant']['findUnique']>>>;

const DAY_MS = 86_400_000;
/** Active bonuses read per page by the background sweep (keyset pagination: every active bonus is visited). */
const SWEEP_PAGE = 500;
const gameName = (slug: string) =>
  (FAIR_GAMES as Record<string, { name: string } | undefined>)[slug]?.name ?? slug;

/**
 * Welcome offer (DEMO bonus balance). Opt-in with an UNTICKED explicit consent + the terms version; the bonus is a
 * locked balance shown apart from the play balance. Wagering progress is computed from the player's real settled
 * DEMO bets placed while the bonus is active (Originals 100 %, table games 10 %, Global Pool 0 %); max bet while active
 * is enforced by the games policy BEFORE a bet is placed (the OPENING bet — a Twenty-One double / split adds a stake inside
 * the round and is not capped, see `WELCOME_OFFER.maxBetRule`). Completing the wagering releases the bonus (only) to the
 * play balance; forfeiting or letting it expire removes only the bonus — the play balance is never touched.
 *
 * The release and the expiry are written ONLY by `sweep` (the promotions job, every minute) — reading the offer
 * (`view`, and the hub that composes it) never writes or pays anything. A release for a player who cannot receive it
 * right now (break, self-exclusion, suspension, gaming hold, restricted region — `PromoEligibilityService`) waits.
 */
@Injectable()
export class WelcomeService {
  private readonly logger = new Logger(WelcomeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: GameClock,
    private readonly credits: CreditsService,
    private readonly bets: BetsQueryService,
    private readonly eligibility: PromoEligibilityService,
    private readonly payout: PromoPayoutService,
    private readonly idempotency: IdempotencyService,
    private readonly rg: ResponsibleGamingService,
    private readonly audit: AuditService,
  ) {}

  /** Wagering of a grant: settled bets PLACED while it was active, counted up to its expiry. */
  async wageringOf(db: Db, grant: Grant, now: Date) {
    const to = new Date(Math.min(now.getTime() + 1, grant.expiresAt.getTime()));
    if (to <= grant.creditedAt) return { wagered: '0.00', bets: 0 };
    const rows = await this.bets.settledBySlug(db, grant.userId, {
      from: grant.creditedAt,
      to,
      placedFrom: grant.creditedAt,
    });
    let total = money(0);
    let bets = 0;
    for (const r of rows) {
      bets += r.rounds;
      // Contribution is per bet; with a published flat percentage the sum of stakes × % is exact.
      total = total.plus(money(welcomeContribution(r.slug, r.staked)));
    }
    return { wagered: total.toFixed(2), bets };
  }

  private async lockGrant(tx: Tx, id: string): Promise<Grant> {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM promo_bonus_grants WHERE id = ${id}::uuid FOR UPDATE`,
    );
    return tx.promoBonusGrant.findUniqueOrThrow({ where: { id } });
  }

  /**
   * Moves an active grant to its next state if it is due: wagering complete → bonus released to the play balance; else
   * past its expiry → expired. Idempotent (player lock + row lock + status check; the claim key and the grant key make a
   * second release impossible). The release is HELD — nothing is paid, the bonus stays active — while the player cannot
   * receive it (break, self-exclusion, suspension, gaming hold, restricted region); it happens on the first sweep after
   * that. Lock order = every claim: player lock → grant row → account row → audit lock.
   */
  async sweep(
    userId: string,
    now: Date = this.clock.now(),
  ): Promise<'released' | 'expired' | 'held' | 'none'> {
    const pending = await this.prisma.promoBonusGrant.findUnique({
      where: { userId_offerKey: { userId, offerKey: WELCOME_OFFER.key } },
    });
    if (!pending || pending.status !== 'active') return 'none';
    const wag0 = await this.wageringOf(this.prisma, pending, now);
    const due =
      wageringProgress(wag0.wagered, pending.wageringRequired.toFixed()).complete ||
      now >= pending.expiresAt;
    if (!due) return 'none';
    return this.prisma.tx(async (tx) => {
      await this.payout.lockPlayer(tx, userId);
      const grant = await this.lockGrant(tx, pending.id);
      if (grant.status !== 'active') return 'none';
      const wag = await this.wageringOf(tx, grant, now);
      const progress = wageringProgress(wag.wagered, grant.wageringRequired.toFixed());
      if (progress.complete) {
        const eligibility = await this.eligibility.forUserId(userId, tx, now);
        if (!eligibility.canClaim) return 'held';
        await this.payout.pay(tx, {
          userId,
          kind: 'welcome_release',
          claimKey: `welcome_release:${grant.id}`,
          amount: grant.bonusAmount.toFixed(),
          periodKey: grant.id,
          details: { grantId: grant.id, wagered: progress.wagered, required: progress.required },
          idempotencyKey: `welcome-release:${grant.id}`,
          now,
          actor: 'system',
        });
        await tx.promoBonusGrant.update({
          where: { id: grant.id },
          data: {
            status: 'completed',
            closedAt: now,
            wageredAtClose: progress.wagered,
            releasedAmount: grant.bonusAmount,
          },
        });
        await this.audit.record(
          {
            actorType: 'system',
            actorLabel: 'promotions',
            action: 'user.promotions.welcome_completed',
            targetType: 'promo_bonus_grant',
            targetId: grant.id,
            metadata: {
              userId,
              wagered: progress.wagered,
              released: grant.bonusAmount.toFixed(),
              currency: 'DEMO',
            },
          },
          tx,
        );
        return 'released';
      }
      if (now >= grant.expiresAt) {
        await tx.promoBonusGrant.update({
          where: { id: grant.id },
          data: { status: 'expired', closedAt: grant.expiresAt, wageredAtClose: progress.wagered },
        });
        await this.audit.record(
          {
            actorType: 'system',
            actorLabel: 'promotions',
            action: 'user.promotions.welcome_expired',
            targetType: 'promo_bonus_grant',
            targetId: grant.id,
            metadata: {
              userId,
              wagered: progress.wagered,
              required: progress.required,
              currency: 'DEMO',
            },
          },
          tx,
        );
        return 'expired';
      }
      return 'none';
    });
  }

  /**
   * Background sweep (the promotions job): completes / expires EVERY active grant that is due. Keyset-paginated by id, so
   * more than one page of active bonuses is fully visited; a failure on one grant is logged and does not stop the rest.
   * Returns how many active grants were checked.
   */
  async sweepAll(now: Date = this.clock.now(), pageSize = SWEEP_PAGE): Promise<number> {
    let after: string | undefined;
    let checked = 0;
    for (;;) {
      const page = await this.prisma.promoBonusGrant.findMany({
        where: { status: 'active', ...(after ? { id: { gt: after } } : {}) },
        orderBy: { id: 'asc' },
        select: { id: true, userId: true },
        take: pageSize,
      });
      for (const g of page) {
        try {
          await this.sweep(g.userId, now);
        } catch (err) {
          this.logger.error(
            `Welcome sweep failed for grant ${g.id} (retried next run): ${String(err)}`,
          );
        }
        checked++;
      }
      if (page.length < pageSize) break;
      after = page[page.length - 1]!.id;
    }
    return checked;
  }

  private timeline(
    grant: Grant,
    effective: { status: string; closedAt: Date | null },
    wagered: string,
    now: Date,
  ): WelcomeTimelineEvent[] {
    const events: WelcomeTimelineEvent[] = [
      {
        at: grant.consentAt.toISOString(),
        label: 'Opted in',
        note: 'box ticked by you',
        tone: 'done',
      },
      {
        at: grant.creditedAt.toISOString(),
        label: `${money(grant.bonusAmount.toFixed()).toFixed(2)} DEMO bonus credits added`,
        note: 'locked bonus balance, apart from your play balance',
        tone: 'done',
      },
    ];
    const required = grant.wageringRequired.toFixed();
    if (effective.status === 'active') {
      const p = wageringProgress(wagered, required);
      events.push({
        at: now.toISOString(),
        label: `Wagering ${p.percent}% — ${p.remaining} to go`,
        note: 'updates as bets settle',
        tone: 'live',
      });
      events.push({
        at: grant.expiresAt.toISOString(),
        label: 'Bonus expires if unfinished',
        note: null,
        tone: 'pending',
      });
    } else if (effective.status === 'completed') {
      events.push({
        at: (effective.closedAt ?? now).toISOString(),
        label: `Wagering ${money(required).toFixed(2)} complete`,
        note: null,
        tone: 'done',
      });
      events.push({
        at: (effective.closedAt ?? now).toISOString(),
        label: `${grant.releasedAmount.toFixed()} bonus credits moved to your play balance`,
        note: 'added to your DEMO credits',
        tone: 'done',
      });
    } else if (effective.status === 'forfeited') {
      events.push({
        at: (effective.closedAt ?? now).toISOString(),
        label: 'Bonus forfeited by you',
        note: 'only the bonus was removed — your play balance was not changed',
        tone: 'done',
      });
    } else {
      events.push({
        at: (effective.closedAt ?? grant.expiresAt).toISOString(),
        label: 'Bonus expired',
        note: 'only the bonus was removed — your play balance was not changed',
        tone: 'done',
      });
    }
    return events;
  }

  /**
   * GET /promotions/welcome — SIDE-EFFECT FREE: nothing is released, expired or paid by reading. A bonus whose wagering is
   * complete stays `active` with `wagering.releasePending` (the job releases it within about a minute) or
   * `releasePaused` (the account cannot receive it right now); a bonus that is past its expiry unfinished is SHOWN as
   * `expired` (what the job will persist) and no longer caps the bet.
   */
  async view(user: AuthUser, req?: GpRequest): Promise<WelcomeView> {
    const now = this.clock.now();
    const [grant, balance, eligibility] = await Promise.all([
      this.prisma.promoBonusGrant.findUnique({
        where: { userId_offerKey: { userId: user.id, offerKey: WELCOME_OFFER.key } },
      }),
      this.credits.balance(user.id),
      this.eligibility.forUser(user, req),
    ]);
    const required = welcomeWageringRequired();
    let status: WelcomeStatus = (grant?.status as WelcomeStatus | undefined) ?? 'available';
    let closedAt: Date | null = grant?.closedAt ?? null;
    let wagering: WelcomeView['wagering'] = null;
    let activity: WelcomeView['activity'] = [];
    let wageredNow = '0';
    if (grant) {
      const live = grant.status === 'active';
      const wag = live ? await this.wageringOf(this.prisma, grant, now) : null;
      const wagered = live ? wag!.wagered : (grant.wageredAtClose?.toFixed() ?? '0');
      wageredNow = wagered;
      const p = wageringProgress(wagered, grant.wageringRequired.toFixed());
      if (live && !p.complete && now >= grant.expiresAt) {
        status = 'expired';
        closedAt = grant.expiresAt;
      }
      // the release is decided by the same rules the job applies (declared country, no request location)
      const releaseEligibility =
        live && p.complete && status === 'active'
          ? await this.eligibility.forUserId(user.id, this.prisma, now)
          : null;
      wagering = {
        required: p.required,
        wagered: p.wagered,
        remaining: p.remaining,
        percent: p.percent,
        complete: p.complete,
        releasePaused: releaseEligibility !== null && !releaseEligibility.canClaim,
        releasePending: releaseEligibility !== null && releaseEligibility.canClaim,
        settledBets: wag?.bets ?? 0,
      };
      const to = new Date(Math.min(now.getTime() + 1, (closedAt ?? grant.expiresAt).getTime() + 1));
      const latest = await this.bets.latestSettled(this.prisma, user.id, grant.creditedAt, to, 5);
      activity = latest.map((r) => ({
        at: r.at.toISOString(),
        game: gameName(r.slug),
        stake: money(r.stake).toFixed(2),
        countsPercent: welcomeContributionPercent(r.slug),
        toward: welcomeContribution(r.slug, r.stake),
      }));
    }
    return {
      ...baseView(now, balance, eligibility),
      status,
      terms: {
        bonus: WELCOME_OFFER.bonus,
        wageringMultiple: WELCOME_OFFER.wageringMultiple,
        wageringRequired: required,
        durationDays: WELCOME_OFFER.durationDays,
        maxBet: WELCOME_OFFER.maxBet,
        maxBetRule: WELCOME_OFFER.maxBetRule,
        contribution: { ...WELCOME_OFFER.contributionPercent },
        consentText: welcomeConsent(),
      },
      canOptIn: status === 'available' && eligibility.canClaim,
      optInBlocked: status === 'available' ? eligibility.blocked : null,
      bonusBalance:
        status === 'active' && grant ? money(grant.bonusAmount.toFixed()).toFixed(2) : '0.00',
      grant: grant
        ? {
            id: grant.id,
            bonusAmount: money(grant.bonusAmount.toFixed()).toFixed(2),
            creditedAt: grant.creditedAt.toISOString(),
            expiresAt: grant.expiresAt.toISOString(),
            closedAt: iso(closedAt),
            termsVersion: grant.termsVersion,
            maxBet: money(grant.maxBet.toFixed()).toFixed(2),
            releasedAmount: money(grant.releasedAmount.toFixed()).toFixed(2),
          }
        : null,
      wagering,
      activity,
      timeline: grant ? this.timeline(grant, { status, closedAt }, wageredNow, now) : [],
    };
  }

  /** POST /promotions/welcome/opt-in — explicit consent + terms version; one welcome offer per player. */
  async optIn(
    user: AuthUser,
    body: { termsVersion: string; idempotencyKey: string },
    meta: RequestMeta,
  ) {
    const { value, replayed } = await this.idempotency.run(
      {
        scope: 'promotions.welcome.optin',
        ownerId: user.id,
        key: body.idempotencyKey,
        request: { termsVersion: body.termsVersion },
      },
      async (tx) => {
        const now = this.clock.now();
        await this.payout.lockPlayer(tx, user.id);
        await this.rg.assertNotSelfExcluded(user.id, tx);
        if (body.termsVersion !== PROMO_TERMS_VERSION) {
          throw new AppError(
            'CONFLICT',
            'The offer terms changed — read the current terms and opt in again',
            {
              reason: 'TERMS_CHANGED',
              termsVersion: PROMO_TERMS_VERSION,
            },
          );
        }
        const existing = await tx.promoBonusGrant.findUnique({
          where: { userId_offerKey: { userId: user.id, offerKey: WELCOME_OFFER.key } },
          select: { status: true },
        });
        if (existing) {
          throw new AppError('CONFLICT', 'The welcome offer can be taken once per player', {
            reason: 'WELCOME_ALREADY_USED',
            status: existing.status,
          });
        }
        const expiresAt = new Date(
          startOfUtcDay(new Date(now.getTime() + WELCOME_OFFER.durationDays * DAY_MS)).getTime() +
            DAY_MS -
            1000,
        );
        const consentText = welcomeConsent();
        const grant = await tx.promoBonusGrant.create({
          data: {
            userId: user.id,
            offerKey: WELCOME_OFFER.key,
            termsVersion: PROMO_TERMS_VERSION,
            consentText,
            consentAt: now,
            bonusAmount: WELCOME_OFFER.bonus,
            wageringRequired: welcomeWageringRequired(),
            maxBet: WELCOME_OFFER.maxBet,
            status: 'active',
            creditedAt: now,
            expiresAt,
            idempotencyKey: body.idempotencyKey,
          },
        });
        await this.audit.record(
          {
            actorType: 'user',
            actorId: user.id,
            action: 'user.promotions.welcome_opt_in',
            targetType: 'promo_bonus_grant',
            targetId: grant.id,
            metadata: {
              termsVersion: PROMO_TERMS_VERSION,
              consentText,
              bonus: WELCOME_OFFER.bonus,
              wageringRequired: welcomeWageringRequired(),
              maxBet: WELCOME_OFFER.maxBet,
              expiresAt: expiresAt.toISOString(),
              currency: 'DEMO',
              cashValue: false,
            },
            ip: meta.ip,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
          },
          tx,
        );
        return toJson({
          status: 'active' as const,
          grantId: grant.id,
          bonusBalance: money(grant.bonusAmount.toFixed()).toFixed(2),
          expiresAt: expiresAt.toISOString(),
        });
      },
    );
    return {
      ...(value as { status: 'active'; grantId: string; bonusBalance: string; expiresAt: string }),
      replayed,
    };
  }

  /** POST /promotions/welcome/forfeit — removes ONLY the locked bonus; the play balance is never touched. */
  async forfeit(user: AuthUser, idempotencyKey: string, meta: RequestMeta) {
    const { value, replayed } = await this.idempotency.run(
      { scope: 'promotions.welcome.forfeit', ownerId: user.id, key: idempotencyKey, request: {} },
      async (tx) => {
        const now = this.clock.now();
        await this.payout.lockPlayer(tx, user.id);
        const found = await tx.promoBonusGrant.findUnique({
          where: { userId_offerKey: { userId: user.id, offerKey: WELCOME_OFFER.key } },
        });
        if (!found) throw new AppError('NOT_FOUND', 'You have no welcome bonus');
        const grant = await this.lockGrant(tx, found.id);
        if (grant.status !== 'active') {
          throw new AppError('CONFLICT', 'The bonus is no longer active', {
            reason: 'NOT_ACTIVE',
            status: grant.status,
          });
        }
        const wag = await this.wageringOf(tx, grant, now);
        await tx.promoBonusGrant.update({
          where: { id: grant.id },
          data: { status: 'forfeited', closedAt: now, wageredAtClose: wag.wagered },
        });
        await this.audit.record(
          {
            actorType: 'user',
            actorId: user.id,
            action: 'user.promotions.welcome_forfeited',
            targetType: 'promo_bonus_grant',
            targetId: grant.id,
            metadata: {
              forfeited: grant.bonusAmount.toFixed(),
              wagered: wag.wagered,
              required: grant.wageringRequired.toFixed(),
              playBalanceChanged: false,
              currency: 'DEMO',
            },
            ip: meta.ip,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
          },
          tx,
        );
        return {
          status: 'forfeited' as const,
          forfeited: money(grant.bonusAmount.toFixed()).toFixed(2),
        };
      },
    );
    return { ...value, replayed };
  }
}
