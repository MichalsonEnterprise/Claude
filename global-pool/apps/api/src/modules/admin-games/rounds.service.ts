import { Injectable } from '@nestjs/common';
import { FAIR_GAMES, crash, fairGame } from '@gp/shared/fair';
import { money } from '@gp/shared/money';
import type { RoundFlag } from '@gp/shared/schemas';

import { AppError, notFound } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { credits, refOf } from '../games/engine/games-common';
import { CrashEngineService } from '../games/engine/crash.service';
import { GameConfigService } from './game-config.service';
import { STATE_LABEL, titleState, toTitle } from './titles';

const IDLE_HOURS = 6;
/** Flags per admin per window (security#0): a flag appends to the hash-chained audit log. */
const FLAG_LIMIT = 10;
const FLAG_WINDOW_MS = 10 * 60_000;
const shortHash = (h: string | null | undefined) => (h ? `${h.slice(0, 4)}…${h.slice(-4)}` : null);

/**
 * ADM-G5 Round management: READ-ONLY monitoring of rounds in progress plus the controls that exist by design — pausing
 * NEW bets / rounds (Game status, dual-approved) and flagging a round for Compliance (an audit note that changes
 * nothing). The engine settles every bet itself, inside the bet transaction, from the committed seed, so there is no
 * settlement queue to retry and no refund rule that an admin could trigger; there is no endpoint that sets, changes,
 * replays or settles a result. The live Orbit Rush round shows only its seed COMMITMENT: the crash point stays unknown
 * to everyone, admins included, until the round crashes.
 */
@Injectable()
export class RoundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crashEngine: CrashEngineService,
    private readonly audit: AuditService,
    private readonly config: GameConfigService,
  ) {}

  async overview(now = new Date()) {
    const hourAgo = new Date(now.getTime() - 3_600_000);
    const dayAgo = new Date(now.getTime() - 86_400_000);
    const idleBefore = new Date(now.getTime() - IDLE_HOURS * 3_600_000);
    const [open, live, settledHour, median, idle, flags, games] = await Promise.all([
      this.prisma.$queryRaw<{ slug: string; n: number; staked: string; oldest: Date }[]>`
        SELECT g.slug AS slug, COUNT(*)::int AS n, COALESCE(SUM(r.stake), 0)::text AS staked, MIN(r.created_at) AS oldest
        FROM game_results r JOIN games g ON g.id = r.game_id
        WHERE r.status = 'active' GROUP BY g.slug`,
      this.crashEngine.snapshot(now),
      this.prisma.$queryRaw<{ n: number }[]>`
        SELECT (SELECT COUNT(*) FROM game_results WHERE status = 'settled' AND COALESCE(settled_at, created_at) >= ${hourAgo})::int
             + (SELECT COUNT(*) FROM crash_bets WHERE status <> 'active' AND updated_at >= ${hourAgo})::int AS n`,
      this.prisma.$queryRaw<{ median: string | null; n: number }[]>`
        SELECT (percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (r.settled_at - r.created_at))))::numeric(12,1)::text AS median,
               COUNT(*)::int AS n
        FROM game_results r JOIN games g ON g.id = r.game_id
        WHERE r.status = 'settled' AND r.settled_at IS NOT NULL AND r.created_at >= ${dayAgo}
          AND g.slug IN ('twenty-one', 'vault-sweeper', 'high-card')`,
      this.prisma.gameResult.count({ where: { status: 'active', updatedAt: { lt: idleBefore } } }),
      this.prisma.auditLog.findMany({
        where: { action: 'games.round.flagged' },
        orderBy: { seq: 'desc' },
        take: 10,
        select: {
          seq: true,
          actorLabel: true,
          reason: true,
          metadata: true,
          createdAt: true,
          hash: true,
        },
      }),
      this.prisma.game.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    ]);

    const names = new Map(games.map((g) => [g.slug, toTitle(g)]));
    const liveRound = live.round && live.round.status !== 'crashed' ? live.round : null;
    const [effective, switchedOff] = await Promise.all([
      this.config.all(['orbit-rush', ...open.map((o) => o.slug)], now),
      this.config.gamesSwitchedOff(),
    ]);

    const rows: {
      key: string;
      game: { slug: string; name: string; category: string; mechanic: string };
      round: string;
      phase: { kind: 'betting' | 'running' | 'open'; label: string; multiplier?: string };
      startedAt: string | null;
      bets: number;
      staked: string;
      seedCommit: { short: string | null; label: string };
      status: string;
    }[] = [];

    if (liveRound) {
      const bets = await this.prisma.crashBet.aggregate({
        where: { roundId: liveRound.id },
        _count: true,
        _sum: { stake: true },
      });
      const t = names.get('orbit-rush');
      const running = liveRound.status === 'running';
      rows.push({
        key: `orbit-rush:${liveRound.number}`,
        game: {
          slug: 'orbit-rush',
          name: t?.name ?? 'Orbit Rush',
          category: t?.categoryLabel ?? 'Originals',
          mechanic: t?.mechanic ?? 'Crash multiplier',
        },
        round: `#${liveRound.number}`,
        phase: running
          ? { kind: 'running', label: `Running · ${live.multiplier}×`, multiplier: live.multiplier }
          : { kind: 'betting', label: 'Betting open' },
        startedAt: liveRound.bettingOpensAt,
        bets: bets._count,
        staked: credits(bets._sum.stake),
        seedCommit: { short: shortHash(liveRound.commitment), label: 'Committed before bets' },
        status:
          STATE_LABEL[
            titleState(
              t!,
              effective.get('orbit-rush')?.config.settings.enabled ?? true,
              effective.get('orbit-rush')?.status.state ?? 'live',
              switchedOff,
            )
          ],
      });
    }
    for (const o of open) {
      const t = names.get(o.slug);
      if (!t || !fairGame(o.slug)) continue;
      const e = effective.get(o.slug);
      rows.push({
        key: `${o.slug}:open`,
        game: { slug: o.slug, name: t.name, category: t.categoryLabel, mechanic: t.mechanic },
        round: `${o.n.toLocaleString('en-US')} open`,
        phase: { kind: 'open', label: 'In progress' },
        startedAt: o.oldest.toISOString(),
        bets: o.n,
        staked: credits(o.staked),
        seedCommit: { short: null, label: 'Per-player seeds' },
        status:
          STATE_LABEL[titleState(t, e?.config.settings.enabled ?? true, e?.status.state ?? 'live', switchedOff)],
      });
    }

    const crashSelected = liveRound
      ? await this.crashDetail(
          liveRound.number,
          live.elapsedMs,
          live.multiplier,
          effective.get('orbit-rush')?.config.version ?? 0,
        )
      : null;

    const openRounds = open.reduce((n, o) => n + o.n, 0) + (liveRound ? 1 : 0);
    return {
      generatedAt: now.toISOString(),
      kpis: {
        inProgress: openRounds,
        settledLastHour: settledHour[0]?.n ?? 0,
        medianRoundSeconds: median[0]?.median ?? null,
        medianSample: median[0]?.n ?? 0,
        idleOpenRounds: idle,
        idleHours: IDLE_HOURS,
        flags30d: flags.length,
      },
      rows,
      liveCrash: crashSelected,
      flags: flags.map((f) => ({
        seq: f.seq.toString(),
        by: f.actorLabel,
        reason: f.reason,
        game: (f.metadata as { game?: string } | null)?.game ?? null,
        ref: (f.metadata as { ref?: string } | null)?.ref ?? null,
        at: f.createdAt.toISOString(),
        hash: f.hash,
      })),
      controls: {
        permitted: [
          {
            key: 'flag',
            label: 'Add an audited note',
            detail: 'An audited note with your reason. Changes nothing.',
          },
          {
            key: 'pause',
            label: 'Pause new bets on a title',
            detail: 'Game status · reason + 2FA + a second approver.',
          },
        ],
        notAvailable: [
          'Edit a drawn number, card or crash point',
          'Settle a round at different odds',
          'Pay or refund selected players only',
          'Re-draw, replay or void a round',
          'Settle a round by hand',
        ],
        settlement:
          'The engine settles each bet itself, in the bet transaction, from the committed seed — there is no settlement queue to retry. A round that cannot continue is handled by the game rules, never by an admin.',
      },
      note: 'Read-only monitoring. Results come from seeds committed before betting opens; nothing on this page can set, change, replay or settle one.',
      currency: 'DEMO',
      isDemo: true,
    };
  }

  /** Open stateful rounds of one game (read-only list: reference, player handle, stake, age). */
  async openRounds(slug: string, now = new Date()) {
    if (!fairGame(slug) || FAIR_GAMES[slug as keyof typeof FAIR_GAMES].mode !== 'stateful') {
      throw notFound('Game with open rounds');
    }
    const rows = await this.prisma.gameResult.findMany({
      where: { status: 'active', session: { game: { slug } } },
      orderBy: { createdAt: 'asc' },
      take: 50,
      include: { session: { include: { user: { select: { handle: true, publicId: true } } } } },
    });
    return {
      game: slug,
      items: rows.map((r) => ({
        id: r.id,
        ref: refOf(slug, r.refNumber),
        player: { handle: r.session.user.handle, publicId: r.session.user.publicId },
        stake: credits(r.stake),
        startedAt: r.createdAt.toISOString(),
        idleMinutes: Math.floor((now.getTime() - r.updatedAt.getTime()) / 60_000),
      })),
      isDemo: true,
    };
  }

  private async crashDetail(
    number: number,
    elapsedMs: number,
    multiplier: string,
    configVersion: number,
  ) {
    const round = await this.prisma.crashRound.findUnique({ where: { number } });
    if (!round) return null;
    const bets = await this.prisma.crashBet.findMany({
      where: { roundId: round.id },
      select: { status: true, stake: true },
    });
    const cashed = bets.filter((b) => b.status === 'cashed_out').length;
    // The curve is a public function of time: it reveals nothing about where this round will crash.
    const maxMs = Math.max(12_000, Math.ceil((elapsedMs + 2_000) / 2_000) * 2_000);
    const points: { t: number; m: string }[] = [];
    for (let ms = 0; ms <= elapsedMs; ms += 500)
      points.push({ t: ms / 1000, m: crash.multiplierAt(ms) });
    if (elapsedMs > 0) points.push({ t: elapsedMs / 1000, m: crash.multiplierAt(elapsedMs) });
    return {
      number,
      phase: round.status,
      multiplier,
      elapsedSeconds: (elapsedMs / 1000).toFixed(1),
      commitment: round.commitment,
      commitmentShort: shortHash(round.commitment),
      committedAt: round.bettingOpensAt.toISOString(),
      bets: bets.length,
      cashedOut: cashed,
      staked: credits(
        bets.reduce((acc, b) => acc.plus(money(b.stake.toFixed())), money(0)).toFixed(),
      ),
      curve: { points, maxSeconds: maxMs / 1000, cap: crash.CRASH_RULES.maxMultiplier },
      configVersion,
      reveal: 'At the crash · public. Admins see the seed hash only.',
      houseEdgePercent: crash.CRASH_RULES.houseEdgePercent,
    };
  }

  async flag(admin: AuthAdmin, input: RoundFlag, meta: RequestMeta) {
    if (!fairGame(input.game)) throw notFound('Game');
    // fx8 (security#0): a flag appends a row to the hash-chained audit log, so it is rate-limited PER ADMIN (counted from the
    // audit log itself: holds across instances and restarts, no extra state). fx12 (security#3): count and insert are ONE
    // transaction under a per-admin advisory lock — the old "count, then record" let parallel requests all see `count < 10`.
    // Lock order: this per-admin lock first, then the audit-chain lock inside `audit.record` (nothing takes them the other way round).
    const since = new Date(Date.now() - FLAG_WINDOW_MS);
    const entry = await this.prisma.tx(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`games-flag:${admin.id}`}, 0))`;
      const recent = await tx.auditLog.count({
        where: { action: 'games.round.flagged', actorId: admin.id, createdAt: { gte: since } },
      });
      if (recent >= FLAG_LIMIT) {
        throw new AppError(
          'RATE_LIMITED',
          `At most ${FLAG_LIMIT} flags per ${FLAG_WINDOW_MS / 60_000} minutes — try again later`,
          { limit: FLAG_LIMIT, windowMinutes: FLAG_WINDOW_MS / 60_000 },
        );
      }
      return this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'games.round.flagged',
          targetType: 'game',
          targetId: input.game,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            game: input.game,
            ref: input.ref ?? null,
            // there is no Compliance queue: the note is an audit row and nothing else (fx12, runner#9)
            effect: 'none — a note recorded for audit review; no queue, nobody notified',
          },
        },
        tx,
      );
    });
    return {
      auditSeq: entry.seq,
      hash: entry.hash,
      note: 'Recorded in the audit log. Nobody was notified. Nothing about the round changed.',
    };
  }
}
