import { Injectable, Logger } from '@nestjs/common';
import { CHAINS } from '@gp/shared/chains';
import type { PlatformIncident } from '@prisma/client';

import { PublicTextWithholder } from '../../common/public-text-guard';
import { AppConfig } from '../../config/app-config';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BlockchainService } from '../blockchain/blockchain.service';
import { errorSummary } from '../blockchain/chain-errors';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { SETTING_KEYS } from './settings.schemas';
import {
  CHAIN_HEAD_STALE_SECONDS,
  NOTICE_LEAD_HOURS,
  VRF_DELAYED_AFTER_MINUTES,
  buildBanners,
  classifyChain,
  classifyControl,
  classifyVrf,
  headline,
  maintenanceIsActive,
  overallStatus,
  type ChainProbe,
} from './status.logic';
import type {
  IncidentUpdate,
  IncidentView,
  MaintenanceScope,
  MaintenanceState,
  PublicStatus,
  StatusComponent,
} from './status.types';
import { SystemSettingsService } from './system-settings.service';

/** How long one RPC / DB probe may take before the component counts as not answering. */
const PROBE_TIMEOUT_MS = 2_500;
const DAY_MS = 86_400_000;
const RECENT_INCIDENT_DAYS = 30;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export function incidentView(row: PlatformIncident): IncidentView {
  const updates = Array.isArray(row.updates) ? (row.updates as unknown as IncidentUpdate[]) : [];
  return {
    id: row.id,
    reference: `INC-${row.number}`,
    title: row.title,
    summary: row.summary,
    status: row.status,
    impact: row.impact,
    components: row.components,
    startedAt: row.startedAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    updates: updates.filter((u) => u && typeof u.at === 'string' && typeof u.message === 'string'),
    isDemo: row.isDemo,
  };
}

/**
 * `GET /public/status`: the live component table, the maintenance flag, platform banners and incidents — computed
 * from real state on every request (cached for a few seconds so a public page cannot hammer the DB / RPC).
 * Read-only: no code path here changes any setting, flag, incident or balance.
 */
@Injectable()
export class PublicStatusService {
  private readonly logger = new Logger(PublicStatusService.name);
  /** verify5 security#2: operator text that fails the public-text guard is withheld on every read (a request stored before the guard, a hand-written row). */
  private readonly texts = new PublicTextWithholder(this.logger);
  private cache: { at: number; value: Promise<PublicStatus> } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly blockchain: BlockchainService,
    private readonly flags: FeatureFlagsService,
    private readonly settings: SystemSettingsService,
  ) {}

  /** Drop the short cache (tests, and after an operator change). */
  invalidate(): void {
    this.cache = null;
  }

  private cacheMs(): number {
    const raw = Number(process.env.PUBLIC_STATUS_CACHE_SECONDS ?? 5);
    return Number.isFinite(raw) && raw >= 0 ? raw * 1000 : 5_000;
  }

  snapshot(now: Date = new Date()): Promise<PublicStatus> {
    const ttl = this.cacheMs();
    if (ttl > 0 && this.cache && now.getTime() - this.cache.at < ttl) return this.cache.value;
    const value = this.compute(now);
    if (ttl > 0) {
      this.cache = { at: now.getTime(), value };
      // never cache a failure
      value.catch(() => {
        if (this.cache?.value === value) this.cache = null;
      });
    }
    return value;
  }

  private chainProbe(): Promise<ChainProbe> {
    const env = this.config.env;
    const configured = Boolean(env.ARBITRUM_SEPOLIA_RPC_URL);
    const base: ChainProbe = {
      configured,
      reachable: false,
      chainId: null,
      expectedChainId: env.EVM_CHAIN_ID,
      headBlock: null,
      headTimestamp: null,
      latencyMs: null,
      watcherBlock: null,
      watcherUpdatedAt: null,
      localDevnet: env.EVM_CHAIN_ID === 31_337,
    };
    const client = this.blockchain.client('arbitrum');
    if (!configured || !client) return Promise.resolve(base);
    const started = performance.now();
    return withTimeout(
      Promise.all([client.getBlock({ blockTag: 'latest' }), client.getChainId()]),
      PROBE_TIMEOUT_MS,
    )
      .then(async ([block, chainId]) => {
        const cursor = await this.prisma.chainCursor
          .findFirst({ where: { key: { startsWith: 'deposits:arbitrum:' } }, orderBy: { updatedAt: 'desc' } })
          .catch(() => null);
        return {
          ...base,
          reachable: true,
          chainId,
          headBlock: block.number,
          headTimestamp: Number(block.timestamp),
          latencyMs: Math.round(performance.now() - started),
          watcherBlock: cursor?.lastBlock ?? null,
          watcherUpdatedAt: cursor?.updatedAt ?? null,
        };
      })
      .catch((err: unknown) => {
        this.logger.warn(`status: chain probe failed: ${errorSummary(err)}`);
        return { ...base, latencyMs: Math.round(performance.now() - started) };
      });
  }

  private async compute(now: Date): Promise<PublicStatus> {
    const env = this.config.env;
    const networkName = env.EVM_CHAIN_ID === 31_337 ? 'local devnet' : CHAINS.arbitrum.testnet.name;

    // 1) database — everything else (flags, settings, incidents, requests) depends on it
    const dbStarted = performance.now();
    const dbUp = await withTimeout(this.prisma.$queryRaw`SELECT 1`, PROBE_TIMEOUT_MS).then(
      () => true,
      () => false,
    );
    const dbLatencyMs = Math.round(performance.now() - dbStarted);

    const [chain, flagStates, vrfRows, maintenance, noticeSetting, componentSetting, incidentRows] =
      await Promise.all([
        this.chainProbe(),
        dbUp
          ? Promise.all([
              this.flags.isEnabled('pool.entries.enabled'),
              this.flags.isEnabled('deposits.enabled'),
              this.flags.isEnabled('withdrawals.enabled'),
              this.flags.isEnabled('games.simulation.enabled'),
            ]).catch(() => null)
          : null,
        dbUp
          ? Promise.all([
              this.prisma.randomnessRequest.findFirst({
                where: { status: 'requested' },
                orderBy: { requestedAt: 'asc' },
                include: { round: { select: { number: true } } },
              }),
              this.prisma.randomnessRequest.findFirst({
                where: { status: 'fulfilled' },
                orderBy: { fulfilledAt: 'desc' },
                select: { fulfilledAt: true },
              }),
            ]).catch(() => null)
          : null,
        dbUp ? this.settings.get(SETTING_KEYS.maintenance).catch(() => null) : null,
        dbUp ? this.settings.get(SETTING_KEYS.notices).catch(() => null) : null,
        dbUp ? this.settings.get(SETTING_KEYS.components).catch(() => null) : null,
        dbUp
          ? this.prisma.platformIncident
              .findMany({
                where: {
                  OR: [
                    { status: { not: 'resolved' } },
                    { resolvedAt: { gte: new Date(now.getTime() - RECENT_INCIDENT_DAYS * DAY_MS) } },
                  ],
                },
                orderBy: { startedAt: 'desc' },
                take: 30,
              })
              .catch(() => [])
          : [],
      ]);

    const [entriesOn, depositsOn, withdrawalsOn, gamesOn] = flagStates ?? [true, true, true, true];
    const openRequest = vrfRows?.[0] ?? null;
    const lastFulfilled = vrfRows?.[1] ?? null;
    const provider = env.RANDOMNESS_PROVIDER === 'chainlink' ? 'chainlink' : 'mock';

    const webReported = componentSetting?.value.web
      ? { ...componentSetting.value.web, note: this.texts.clean('status component web note', componentSetting.value.web.note) }
      : undefined;
    // a maintenance text that fails the guard is replaced by a neutral line: the STATE (active, window, scopes) stays true, the text goes
    const maintenanceValue = maintenance
      ? {
          ...maintenance.value,
          title: this.texts.clean('maintenance title', maintenance.value.title) ?? 'Maintenance',
          message: this.texts.clean('maintenance message', maintenance.value.message) ?? 'The text of this notice is being reviewed.',
        }
      : null;
    // a notice or an incident whose text fails is not shown (a notice) or shown without it (an incident keeps its status and impact)
    const notices = (noticeSetting?.value.notices ?? []).filter(
      (n) => this.texts.clean(`notice ${n.id} title`, n.title) !== null && this.texts.clean(`notice ${n.id} message`, n.message) !== null,
    );
    const maintenanceActive = maintenanceIsActive(maintenanceValue, now);
    const paused = (scope: MaintenanceScope) =>
      maintenanceActive && Boolean(maintenanceValue?.affects.includes(scope));

    const withMaintenance = (
      base: Pick<StatusComponent, 'status' | 'summary'>,
      scope: MaintenanceScope | null,
      label: string,
    ): Pick<StatusComponent, 'status' | 'summary'> =>
      scope !== null && paused(scope) && base.status === 'operational'
        ? {
            status: 'maintenance',
            summary: `Maintenance is announced for ${label.toLowerCase()}; ${label.toLowerCase()} may be affected during the window.`,
          }
        : base;

    const dbDown = !dbUp;
    const chainResult = classifyChain(chain, now, networkName);
    const vrfResult = classifyVrf(
      {
        provider,
        oldestOpen: openRequest
          ? { requestedAt: openRequest.requestedAt, roundNumber: openRequest.round.number }
          : null,
        lastFulfilledAt: lastFulfilled?.fulfilledAt ?? null,
        timeoutHours: env.VRF_TIMEOUT_HOURS,
      },
      now,
    );

    const control = (
      enabled: boolean,
      /** null = a maintenance announcement can never change this row (withdrawals: never obstructed or announced as stopped) */
      scope: MaintenanceScope | null,
      label: string,
      copy: { on: string; off: string },
    ) => {
      const c = classifyControl(enabled, copy);
      const m = withMaintenance(c, scope, label);
      return { ...c, ...m };
    };

    const components: StatusComponent[] = [
      {
        key: 'web',
        name: 'Web app',
        status: (webReported?.status ?? 'operational'),
        source: 'reported',
        summary:
          webReported?.note ??
          (webReported
            ? 'Status reported by an operator.'
            : 'The web app is deployed separately from the API, so this row is operator-reported (default: operational) — the page you are reading is served by it.'),
        metrics: {},
      },
      {
        key: 'api',
        name: 'API and database',
        status: dbDown ? 'outage' : paused('sign_in') ? 'maintenance' : 'operational',
        source: 'measured',
        summary: dbDown
          ? 'The database did not answer. Sign-in, wallet and account data are unavailable until it does.'
          : paused('sign_in')
            ? 'Maintenance is announced for sign-in; sign-in may be affected during the window.'
            : 'The API answered and the database responded.',
        metrics: { databaseLatencyMs: dbLatencyMs, databaseUp: dbUp },
      },
      {
        key: 'chain',
        name: `${networkName === 'local devnet' ? 'Local devnet' : networkName} RPC`,
        ...chainResult,
        source: 'measured',
      },
      {
        key: 'vrf',
        name: 'Draw randomness (Chainlink VRF v2.5)',
        ...(dbDown
          ? {
              status: 'not_configured' as const,
              summary: 'Randomness requests cannot be read while the database is down.',
              metrics: { provider },
            }
          : vrfResult),
        source: 'measured',
      },
      {
        key: 'pool',
        name: 'Global Pool entries',
        ...control(entriesOn, 'pool_entries', 'New Global Pool entries', {
          on: 'New entries are open. The draw, prizes and refunds are not affected by this control.',
          off: 'New entries are paused by an operator safety control. Entries you hold stay in their round; the draw, prizes and refunds follow the round rules.',
        }),
        metrics: { entriesEnabled: entriesOn },
      },
      {
        key: 'deposits',
        name: 'Deposits',
        ...control(depositsOn, 'deposits', 'Deposits', {
          on: 'Deposit addresses and the deposit watcher are switched on (test USDT only).',
          off: 'Deposits are paused by an operator control. A transfer already sent is not lost.',
        }),
        metrics: { enabled: depositsOn },
      },
      {
        key: 'withdrawals',
        name: 'Withdrawals',
        ...control(withdrawalsOn, null, 'Withdrawals', {
          on: 'Withdrawal requests are switched on (test USDT only). Individual accounts can still be on hold.',
          off: 'Withdrawal requests are paused by an operator control. Your balance is not changed.',
        }),
        metrics: { enabled: withdrawalsOn },
      },
      {
        key: 'games',
        name: 'Games (DEMO credits)',
        ...control(gamesOn, 'games', 'Games', {
          on: 'Games run as non-monetary simulations with DEMO credits.',
          off: 'Games are paused by an operator control.',
        }),
        metrics: { enabled: gamesOn },
      },
    ];

    const overall = overallStatus(components, maintenanceActive);
    const vrfOpen =
      openRequest && components.find((c) => c.key === 'vrf')?.status === 'degraded'
        ? {
            roundNumber: openRequest.round.number,
            minutes: Math.floor((now.getTime() - openRequest.requestedAt.getTime()) / 60_000),
          }
        : null;
    const banners = buildBanners({
      now,
      maintenance: maintenanceActive ? maintenanceValue : null,
      notices,
      components,
      vrfOpen,
    });

    const incidents = incidentRows.map((row) => {
      const view = incidentView(row);
      return {
        ...view,
        title: this.texts.clean(`${view.reference} title`, view.title) ?? view.reference,
        summary: this.texts.clean(`${view.reference} summary`, view.summary) ?? 'The details of this incident are being reviewed.',
        updates: view.updates.filter((u, i) => this.texts.clean(`${view.reference} update ${i}`, u.message) !== null),
      };
    });
    const maintenanceState: MaintenanceState | null =
      maintenance && maintenanceValue
        ? {
            active: maintenanceActive,
            title: maintenanceValue.title,
            message: maintenanceValue.message,
            startsAt: maintenanceValue.startsAt,
            endsAt: maintenanceValue.endsAt,
            affects: maintenanceValue.affects,
            version: maintenance.version,
            updatedAt: maintenance.updatedAt.toISOString(),
          }
        : null;

    return {
      status: overall,
      headline: headline(overall, components),
      checkedAt: now.toISOString(),
      environment: {
        demoMode: env.DEMO_MODE,
        chainEnv: env.CHAIN_ENV,
        network: networkName === 'local devnet' ? 'Local devnet (Anvil)' : CHAINS.arbitrum.testnet.name,
        chainId: env.EVM_CHAIN_ID,
        realMoneyEnabled: env.REAL_MONEY_ENABLED,
      },
      contract: {
        configured: Boolean(env.POOL_CONTRACT_ADDRESS),
        address: env.POOL_CONTRACT_ADDRESS ?? null,
        network: CHAINS.arbitrum.testnet.name,
        chainId: env.EVM_CHAIN_ID,
        onchainMirror: env.POOL_ONCHAIN_MIRROR,
        randomnessProvider: provider,
      },
      components,
      maintenance: maintenanceState,
      banners,
      incidents: {
        active: incidents.filter((i) => i.status !== 'resolved'),
        recent: incidents.filter((i) => i.status === 'resolved').slice(0, 10),
      },
      thresholds: {
        chainHeadStaleSeconds: CHAIN_HEAD_STALE_SECONDS,
        vrfDelayedAfterMinutes: VRF_DELAYED_AFTER_MINUTES,
        noticeLeadHours: NOTICE_LEAD_HOURS,
      },
    };
  }
}
