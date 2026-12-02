import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Job, Queue } from 'bullmq';
import {
  announcementAudienceTier,
  isAnnouncementLinkAllowed,
  isEssentialAnnouncement,
  type AnnouncementContent,
  type NotificationContent,
} from '@gp/shared/schemas';

import { AppConfig } from '../../config/app-config';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { utcNow, utcTs } from '../../infra/prisma/utc';
import { AuditService } from '../audit/audit.service';
import { MarketingAudienceService } from './marketing-audience.service';
import { itemRef, servedHref, servedTextProblem } from './marketing-model';

export const MARKETING_QUEUE = 'marketing';
export const MARKETING_TICK = 'marketing.dispatch';
const BATCH = 500;
/** Marks a version whose send finished: players who become eligible LATER (opt in, sign up) never receive an old campaign. */
const RUN_COMPLETE = 'run_complete';
const NOBODY = '00000000-0000-0000-0000-000000000000';
const MAX_BATCHES_PER_RUN = 40;
/** The audit label of who an announcement reached (kept stable: reports read it). */
const AUDIENCE_LABEL = {
  every_account: 'all_active_accounts',
  active_players: 'active_players_not_excluded',
  opted_in: 'opted_in_not_excluded',
} as const;

export interface DispatchResult {
  campaigns: number;
  delivered: number;
  waiting: string[];
  /** Refs whose approved text fails the public-text guard (approved before the guard existed): never delivered (verify4 security#0). */
  withheld: string[];
}

/**
 * Delivery of APPROVED marketing content that goes to inboxes:
 *  · notification campaigns (kind `notification`) reach ONLY players with a recorded marketing opt-in who are not self-excluded,
 *    on a cooling-off break, in a restricted region, suspended or gaming-blocked, and who belong to the chosen segment;
 *  · announcements (kind `announcement`, in-app channel) split by TYPE (verify3 security#0): a REGULATORY notice reaches every
 *    active account (self-excluded and cooling-off players too, the only type that may); MAINTENANCE and WARNING notices reach active
 *    players who finished onboarding and are NOT self-excluded, cooling off, suspended or gaming-blocked; an INFO notice is
 *    delivered like marketing — only to players with the recorded in-app opt-in, never to self-excluded or cooling-off players.
 * Delivery is idempotent per (version, player, channel): a unique key in the append-only `marketing_dispatches` table, so a
 * second run, a parallel worker or a retry can never deliver twice. A send is ONE-TIME: when it has reached everyone eligible at
 * send time it is marked complete, so a player who opts in (or signs up) later never receives an old campaign. In-app only — email and push are not connected.
 *
 * Every BATCH of notification inserts is ONE transaction that also writes its `marketing.dispatched` audit row (and, for the last
 * batch, the completion marker): a crash cannot leave delivered notifications without an audit row, and a database constraint
 * refuses a delivery row committed without it (verify wave 3, power#10).
 */
@Injectable()
export class MarketingDispatchService {
  private readonly logger = new Logger(MarketingDispatchService.name);
  private readonly reported = new Set<string>();
  constructor(
    private readonly prisma: PrismaService,
    private readonly audience: MarketingAudienceService,
    private readonly audit: AuditService,
  ) {}

  async dispatchDue(now = new Date()): Promise<DispatchResult> {
    const due = await this.prisma.$queryRaw<{ id: string; kind: string; number: number; version: number; content: unknown }[]>(Prisma.sql`
      SELECT i.id::text AS id, i.kind, i.number, v.version, v.content
        FROM marketing_items i
        JOIN marketing_versions v ON v.item_id = i.id AND v.version = i.live_version
       WHERE i.retired_at IS NULL AND v.status = 'approved' AND i.kind IN ('notification', 'announcement')
         AND (v.starts_at IS NULL OR v.starts_at <= ${utcTs(now)})
         AND (v.ends_at IS NULL OR v.ends_at > ${utcTs(now)})
         AND NOT EXISTS (SELECT 1 FROM marketing_dispatches d
                          WHERE d.item_id = i.id AND d.version = v.version AND d.channel = ${RUN_COMPLETE})`);
    const result: DispatchResult = { campaigns: 0, delivered: 0, waiting: [], withheld: [] };
    for (const d of due) {
      const ref = itemRef({ kind: d.kind, number: d.number });
      // defence in depth (fx16, verify4 security#0): a notification or an announcement approved BEFORE the public-text guard existed
      // — a link, an address, markup or a credential request — is never put into an inbox; it stays undelivered until a new version passes
      const problem = servedTextProblem(d.kind as 'notification' | 'announcement', d.content);
      if (problem) {
        result.withheld.push(ref);
        if (!this.reported.has(`${ref} v${d.version}`)) {
          this.reported.add(`${ref} v${d.version}`);
          this.logger.warn(`${ref} v${d.version} is approved but its text fails the public-text guard (${problem}): not delivered`);
        }
        continue;
      }
      const delivered =
        d.kind === 'notification'
          ? await this.send(d.id, d.version, ref, 'promo.campaign', d.content as NotificationContent, false, now)
          : (d.content as AnnouncementContent).channels?.inApp
            ? await this.send(d.id, d.version, ref, 'account.announcement', d.content as AnnouncementContent, isEssentialAnnouncement((d.content as AnnouncementContent).type), now)
            : 0;
      if (delivered === null) {
        result.waiting.push(ref);
        continue;
      }
      if (delivered > 0) {
        result.campaigns++;
        result.delivered += delivered;
      }
    }
    if (result.delivered) this.logger.log(`Marketing dispatch: ${JSON.stringify(result)}`);
    return result;
  }

  /** null = cannot send yet (a live-data variable has no value); otherwise the number of players reached in this run. */
  private async send(
    itemId: string,
    version: number,
    ref: string,
    type: string,
    c: NotificationContent | AnnouncementContent,
    service: boolean,
    now: Date,
  ): Promise<number | null> {
    let title = 'title' in c ? c.title : '';
    let body = 'body' in c ? c.body : 'message' in c ? c.message : '';
    // live data (never typed by hand): the open round's number and close time
    if (/\{(close_time|round)\}/.test(`${title} ${body}`)) {
      const round = await this.prisma.round.findFirst({ where: { status: 'open' }, orderBy: { closesAt: 'asc' } });
      if (!round) return null;
      const fill = (s: string) =>
        s
          .replaceAll('{round}', `#${round.number}`)
          .replaceAll('{close_time}', `${round.closesAt.toISOString().slice(11, 16)} UTC`);
      title = fill(title);
      body = fill(body);
    }
    // `service` = an ESSENTIAL service notice (maintenance / warning / regulatory); an info notice and every campaign need the opt-in
    const where =
      'type' in c
        ? this.audience.announcementWhere(c.type, now)
        : this.audience.eligibleWhere(c.audience, { marketing: true }, now);
    const data = JSON.stringify({
      ref,
      version,
      ...(('ctaHref' in c && servedHref(c.ctaHref)) ? { href: servedHref(c.ctaHref) } : {}),
      ...(('statusHref' in c && c.statusHref && isAnnouncementLinkAllowed(c.statusHref)) ? { href: c.statusHref } : {}),
      marketing: !service,
      ...('type' in c ? { notice: c.type } : {}),
    });
    let total = 0;
    for (let i = 0; i < MAX_BATCHES_PER_RUN; i++) {
      const n = await this.prisma.tx(async (tx) => {
        const [row] = await tx.$queryRaw<{ n: number }[]>(Prisma.sql`
          WITH batch AS (
            SELECT u.id AS user_id, u.handle FROM users u JOIN user_profiles p ON p.user_id = u.id
             WHERE ${where}
               AND NOT EXISTS (SELECT 1 FROM marketing_dispatches d
                                WHERE d.item_id = ${itemId}::uuid AND d.version = ${version} AND d.user_id = u.id AND d.channel = 'in_app')
             ORDER BY u.id LIMIT ${BATCH}),
          ins AS (
            INSERT INTO marketing_dispatches (id, item_id, version, user_id, channel, notification_id, created_at)
            SELECT gen_random_uuid(), ${itemId}::uuid, ${version}, b.user_id, 'in_app', gen_random_uuid(), ${utcNow} FROM batch b
            ON CONFLICT (item_id, version, user_id, channel) DO NOTHING
            RETURNING user_id, notification_id),
          notif AS (
            INSERT INTO notifications (id, user_id, type, title, body, data, is_demo, created_at, updated_at)
            SELECT i.notification_id, i.user_id, ${type},
                   replace(${title}, '{handle}', COALESCE(b.handle, 'player')),
                   replace(${body}, '{handle}', COALESCE(b.handle, 'player')),
                   ${data}::jsonb, false, ${utcNow}, ${utcNow}
              FROM ins i JOIN batch b ON b.user_id = i.user_id
            RETURNING 1)
          SELECT count(*)::int AS n FROM ins`);
        const delivered = row?.n ?? 0;
        // the audit row of THIS batch, in the same transaction as its inserts
        if (delivered > 0) {
          await this.audit.record(
            {
              actorType: 'system',
              action: 'marketing.dispatched',
              targetType: 'marketing_item',
              targetId: itemId,
              metadata: {
                ref,
                version,
                delivered,
                batch: i + 1,
                channel: 'in_app',
                service,
                ...('type' in c ? { notice: c.type, audience: AUDIENCE_LABEL[announcementAudienceTier(c.type)] } : {}),
              },
            },
            tx,
          );
        }
        if (delivered < BATCH) {
          // everyone who was eligible at send time has it: the send is complete (idempotent marker, append-only)
          await tx.$executeRaw(Prisma.sql`
            INSERT INTO marketing_dispatches (id, item_id, version, user_id, channel, created_at)
            VALUES (gen_random_uuid(), ${itemId}::uuid, ${version}, ${NOBODY}::uuid, ${RUN_COMPLETE}, ${utcNow})
            ON CONFLICT (item_id, version, user_id, channel) DO NOTHING`);
        }
        return delivered;
      });
      total += n;
      if (n < BATCH) break;
    }
    return total;
  }
}

/** Delivery job (every minute, only with JOBS_ENABLED=true). Idempotent: a second run delivers nothing twice. */
@Processor(MARKETING_QUEUE, { autorun: false, concurrency: 1 })
export class MarketingProcessor extends WorkerHost implements OnApplicationBootstrap {
  constructor(
    private readonly dispatch: MarketingDispatchService,
    private readonly config: AppConfig,
    @InjectQueue(MARKETING_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.env.JOBS_ENABLED) return;
    await this.queue.upsertJobScheduler(
      'marketing-dispatch',
      { every: 60_000 },
      { name: MARKETING_TICK, opts: { attempts: 1, removeOnComplete: true, removeOnFail: 100 } },
    );
    void this.worker.run();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== MARKETING_TICK) return null;
    return this.dispatch.dispatchDue();
  }
}
