/**
 * Pure status logic (no I/O): classification of the measured inputs, banner selection and the overall verdict.
 * Unit-tested in status.logic.spec.ts; `PublicStatusService` only gathers the inputs.
 */
import type { MaintenanceSetting, Notice } from './settings.schemas';
import type {
  ComponentKey,
  ComponentStatus,
  MaintenanceScope,
  OverallStatus,
  StatusBanner,
  StatusComponent,
} from './status.types';

/** A chain head older than this (seconds) means the RPC is serving a stalled or lagging node → degraded. */
export const CHAIN_HEAD_STALE_SECONDS = 60;
/** A randomness request still open after this many minutes → "VRF delayed". */
export const VRF_DELAYED_AFTER_MINUTES = 15;
/** Scheduled maintenance is announced this many hours before it starts (unless the notice sets `showFrom`). */
export const NOTICE_LEAD_HOURS = 72;

const HOUR = 3_600_000;
const MINUTE = 60_000;

const RANK: Record<ComponentStatus, number> = {
  not_configured: 0,
  operational: 0,
  maintenance: 1,
  paused: 1,
  degraded: 2,
  outage: 3,
};

/** Rank used to pick the worst state (0 = fine / neutral … 3 = outage). */
export const statusRank = (s: ComponentStatus): number => RANK[s];

/** The maintenance flag counts only inside its real window: an end time in the past switches it off by itself. */
export function maintenanceIsActive(
  setting: Pick<MaintenanceSetting, 'active' | 'startsAt' | 'endsAt'> | null,
  now: Date,
): boolean {
  if (!setting?.active) return false;
  if (setting.endsAt && now >= new Date(setting.endsAt)) return false;
  return true;
}

export function overallStatus(
  components: readonly Pick<StatusComponent, 'status'>[],
  maintenanceActive: boolean,
): OverallStatus {
  const worst = Math.max(0, ...components.map((c) => RANK[c.status]));
  if (worst >= 3) return 'outage';
  if (worst === 2) return 'degraded';
  if (maintenanceActive || components.some((c) => c.status === 'maintenance')) return 'maintenance';
  // A paused control (circuit breaker / kill switch) is a deliberate, partial restriction — not "all operational".
  if (components.some((c) => c.status === 'paused')) return 'degraded';
  return 'operational';
}

export function headline(
  overall: OverallStatus,
  components: readonly Pick<StatusComponent, 'key' | 'name' | 'status'>[],
): string {
  if (overall === 'operational') return 'All systems operational';
  const named = (pred: (s: ComponentStatus) => boolean) =>
    components.filter((c) => pred(c.status)).map((c) => c.name);
  if (overall === 'maintenance') return 'Scheduled maintenance in progress';
  const list = named((s) => s !== 'operational' && s !== 'not_configured' && s !== 'maintenance');
  const shown = list.slice(0, 2).join(' and ');
  const more = list.length > 2 ? ` and ${list.length - 2} more` : '';
  return overall === 'outage'
    ? `Service disruption: ${shown}${more}`
    : `Partial service: ${shown}${more}`;
}

// ── chain ────────────────────────────────────────────────────────────────────────────────────────────

export interface ChainProbe {
  /** An RPC URL is configured for the MVP chain. */
  configured: boolean;
  /** The RPC answered (head block read) within the timeout. */
  reachable: boolean;
  /** `eth_chainId` of the RPC and the chain this deployment expects (EVM_CHAIN_ID). */
  chainId: number | null;
  expectedChainId: number;
  headBlock: bigint | null;
  /** Unix seconds of the head block. */
  headTimestamp: number | null;
  latencyMs: number | null;
  /** The deposit watcher's last scanned block (`chain_cursors`), when it has run. */
  watcherBlock: bigint | null;
  watcherUpdatedAt: Date | null;
  /** Local Anvil devnet: it mines on demand, so a quiet head is normal. */
  localDevnet: boolean;
}

export function classifyChain(
  probe: ChainProbe,
  now: Date,
  networkName: string,
): Pick<StatusComponent, 'status' | 'summary' | 'metrics'> {
  if (!probe.configured) {
    return {
      status: 'not_configured',
      summary: `No ${networkName} RPC is configured in this environment, so chain health is not measured.`,
      metrics: { rpcConfigured: false },
    };
  }
  if (!probe.reachable || probe.headBlock === null) {
    return {
      status: 'outage',
      summary: `The ${networkName} RPC did not answer. Deposit detection and on-chain draw steps wait until it does; balances in your account are not changed.`,
      metrics: { rpcConfigured: true, reachable: false, rpcLatencyMs: probe.latencyMs },
    };
  }
  if (probe.chainId !== null && probe.chainId !== probe.expectedChainId) {
    return {
      status: 'outage',
      summary: `The configured RPC serves chain ${probe.chainId}, not ${networkName} (${probe.expectedChainId}). It is not used — deposit detection and on-chain draw steps wait until it is fixed.`,
      metrics: { rpcConfigured: true, reachable: true, rpcChainId: probe.chainId, expectedChainId: probe.expectedChainId },
    };
  }
  const headAge =
    probe.headTimestamp === null
      ? null
      : Math.max(0, Math.round(now.getTime() / 1000 - probe.headTimestamp));
  const watcherLag =
    probe.watcherBlock !== null && probe.headBlock >= probe.watcherBlock
      ? Number(probe.headBlock - probe.watcherBlock)
      : null;
  const metrics = {
    rpcConfigured: true,
    reachable: true,
    headBlock: probe.headBlock.toString(),
    headAgeSeconds: headAge,
    rpcLatencyMs: probe.latencyMs,
    watcherBlock: probe.watcherBlock?.toString() ?? null,
    watcherLagBlocks: watcherLag,
    watcherUpdatedAt: probe.watcherUpdatedAt?.toISOString() ?? null,
  };
  if (!probe.localDevnet && headAge !== null && headAge > CHAIN_HEAD_STALE_SECONDS) {
    return {
      status: 'degraded',
      summary: `The ${networkName} RPC is answering but its latest block is ${headAge} s old. Deposits and on-chain draw steps may be delayed.`,
      metrics,
    };
  }
  return {
    status: 'operational',
    summary:
      headAge === null
        ? `The ${networkName} RPC answers (block ${probe.headBlock}).`
        : `The ${networkName} RPC answers; latest block ${probe.headBlock} is ${headAge} s old.`,
    metrics,
  };
}

// ── randomness (VRF) ───────────────────────────────────────────────────────────────────────────────────

export interface VrfProbe {
  provider: 'chainlink' | 'mock';
  /** The oldest randomness request still `requested`, if any. */
  oldestOpen: { requestedAt: Date; roundNumber: number } | null;
  lastFulfilledAt: Date | null;
  timeoutHours: number;
}

export function classifyVrf(
  probe: VrfProbe,
  now: Date,
  delayedAfterMinutes = VRF_DELAYED_AFTER_MINUTES,
): Pick<StatusComponent, 'status' | 'summary' | 'metrics'> {
  const open = probe.oldestOpen;
  const waitedMin = open ? Math.floor((now.getTime() - open.requestedAt.getTime()) / MINUTE) : null;
  const metrics = {
    provider: probe.provider,
    openRequestRound: open?.roundNumber ?? null,
    openRequestMinutes: waitedMin,
    lastFulfilledAt: probe.lastFulfilledAt?.toISOString() ?? null,
    delayedAfterMinutes,
  };
  const providerNote =
    probe.provider === 'mock' ? ' This environment uses the DEV mock provider, not Chainlink.' : '';
  if (open && waitedMin !== null && waitedMin >= delayedAfterMinutes) {
    return {
      status: 'degraded',
      summary:
        `The randomness request for round #${open.roundNumber} has waited ${waitedMin} min. ` +
        'No winner can be picked until it is answered — nobody, including GLOBAL POOL, can choose or change one.' +
        (probe.provider === 'chainlink'
          ? ` A request still unanswered ${probe.timeoutHours} h after it was sent cancels the round and refunds every entry.`
          : '') +
        providerNote,
      metrics,
    };
  }
  return {
    status: 'operational',
    summary: open
      ? `A randomness request for round #${open.roundNumber} is waiting (${waitedMin} min).${providerNote}`
      : `No randomness request is waiting.${providerNote}`,
    metrics,
  };
}

// ── controls (feature flags) ───────────────────────────────────────────────────────────────────────

export function classifyControl(
  enabled: boolean,
  copy: { on: string; off: string },
): Pick<StatusComponent, 'status' | 'summary' | 'source'> {
  return enabled
    ? { status: 'operational', summary: copy.on, source: 'control' }
    : { status: 'paused', summary: copy.off, source: 'control' };
}

// ── banners ──────────────────────────────────────────────────────────────────────────────────────────

const SCOPE_COMPONENTS: Record<MaintenanceScope, ComponentKey[]> = {
  games: ['games'],
  pool_entries: ['pool'],
  deposits: ['deposits'],
  sign_in: ['api'],
};

export function maintenanceComponents(affects: readonly MaintenanceScope[]): ComponentKey[] {
  return [...new Set(affects.flatMap((s) => SCOPE_COMPONENTS[s]))];
}

const SCOPE_WORDS: Record<MaintenanceScope, string> = {
  games: 'games',
  pool_entries: 'new Global Pool entries',
  deposits: 'deposits',
  sign_in: 'sign-in',
};

/**
 * "games and deposits" — what a maintenance window is ANNOUNCED for. Maintenance mode only informs (no route reads it, nothing
 * is switched off by it), so the text says "announced … may be affected", never "paused" (fx8, runner#0). Withdrawals are
 * never named: the platform does not obstruct them.
 */
export function scopeSentence(affects: readonly MaintenanceScope[]): string {
  const words = affects.map((s) => SCOPE_WORDS[s]);
  if (words.length === 0) return 'No part of the platform is named in this notice.';
  const list =
    words.length === 1 ? words[0]! : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]!}`;
  return `Maintenance is announced for ${list}; ${words.length === 1 ? 'it' : 'they'} may be affected during this window. Nothing is switched off automatically.`;
}

function inWindow(now: Date, from: Date | null, to: Date | null): boolean {
  if (from && now < from) return false;
  if (to && now >= to) return false;
  return true;
}

const asDate = (iso: string | null): Date | null => (iso ? new Date(iso) : null);

export interface BannerInputs {
  now: Date;
  maintenance: MaintenanceSetting | null;
  notices: readonly Notice[];
  components: readonly StatusComponent[];
  vrfOpen: { roundNumber: number; minutes: number } | null;
}

export function buildBanners(input: BannerInputs): StatusBanner[] {
  const { now, maintenance, notices, components, vrfOpen } = input;
  const byKey = new Map(components.map((c) => [c.key, c]));
  const out: StatusBanner[] = [];

  if (maintenance?.active) {
    out.push({
      id: 'maintenance',
      kind: 'maintenance_active',
      severity: 'maintenance',
      title: maintenance.title,
      message: `${maintenance.message} ${scopeSentence(maintenance.affects)}`,
      startsAt: maintenance.startsAt,
      endsAt: maintenance.endsAt,
      components: maintenanceComponents(maintenance.affects),
      source: 'operator',
      priority: 10,
    });
  }

  if (byKey.get('pool')?.status === 'paused') {
    out.push({
      id: 'entries-paused',
      kind: 'entries_paused',
      severity: 'warning',
      title: 'New Global Pool entries are paused',
      message:
        'An operator safety control has paused NEW entries. Entries you already hold stay in their round; the draw, ' +
        'prizes and refunds follow the round rules. Deposits, withdrawals and games are not affected by this pause.',
      startsAt: null,
      endsAt: null,
      components: ['pool'],
      source: 'computed',
      priority: 20,
    });
  }

  if (byKey.get('vrf')?.status === 'degraded' && vrfOpen) {
    out.push({
      id: 'vrf-delayed',
      kind: 'vrf_delayed',
      severity: 'warning',
      title: 'Draw randomness is delayed',
      message:
        `The randomness request for round #${vrfOpen.roundNumber} has waited ${vrfOpen.minutes} min. ` +
        'No winner can be picked until it is answered, and nobody — including GLOBAL POOL — can choose or change one. ' +
        'Your entries stay in the round.',
      startsAt: null,
      endsAt: null,
      components: ['vrf'],
      source: 'computed',
      priority: 30,
    });
  }

  const chain = byKey.get('chain');
  if (chain?.status === 'outage' || chain?.status === 'degraded') {
    out.push({
      id: chain.status === 'outage' ? 'chain-outage' : 'chain-degraded',
      kind: chain.status === 'outage' ? 'chain_outage' : 'chain_degraded',
      severity: chain.status === 'outage' ? 'danger' : 'warning',
      title:
        chain.status === 'outage'
          ? 'The blockchain connection is down'
          : 'The blockchain connection is slow',
      message: chain.summary,
      startsAt: null,
      endsAt: null,
      components: ['chain'],
      source: 'computed',
      priority: 40,
    });
  }

  for (const n of notices) {
    const start = asDate(n.startsAt);
    const end = asDate(n.endsAt);
    if (end && now >= end) continue; // over
    if (n.kind === 'scheduled_maintenance') {
      if (!start) continue; // a scheduled window needs a real start time — never an invented one
      const showFrom = asDate(n.showFrom) ?? new Date(start.getTime() - NOTICE_LEAD_HOURS * HOUR);
      if (now < showFrom) continue;
      const running = now >= start;
      out.push({
        id: `notice:${n.id}`,
        kind: running ? 'maintenance_active' : 'maintenance_scheduled',
        severity: 'maintenance',
        title: n.title,
        message: n.message,
        startsAt: n.startsAt,
        endsAt: n.endsAt,
        components: n.components,
        source: 'operator',
        priority: running ? 12 : 50,
      });
    } else if (inWindow(now, asDate(n.showFrom) ?? start, end)) {
      out.push({
        id: `notice:${n.id}`,
        kind: 'info',
        severity: 'info',
        title: n.title,
        message: n.message,
        startsAt: n.startsAt,
        endsAt: n.endsAt,
        components: n.components,
        source: 'operator',
        priority: 60,
      });
    }
  }

  return out.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
}
