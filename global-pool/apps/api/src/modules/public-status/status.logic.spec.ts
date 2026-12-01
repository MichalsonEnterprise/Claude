import { describe, expect, it } from 'vitest';

import {
  CHAIN_HEAD_STALE_SECONDS,
  NOTICE_LEAD_HOURS,
  VRF_DELAYED_AFTER_MINUTES,
  buildBanners,
  classifyChain,
  classifyControl,
  classifyVrf,
  headline,
  maintenanceComponents,
  maintenanceIsActive,
  overallStatus,
  scopeSentence,
  statusRank,
  type ChainProbe,
} from './status.logic';
import { maintenanceSettingSchema } from './settings.schemas';
import { MAINTENANCE_SCOPES, type ComponentStatus, type StatusComponent } from './status.types';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const hoursFrom = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();

const probe = (over: Partial<ChainProbe> = {}): ChainProbe => ({
  configured: true,
  reachable: true,
  chainId: 421_614,
  expectedChainId: 421_614,
  headBlock: 1_000n,
  headTimestamp: Math.floor(NOW.getTime() / 1000) - 3,
  latencyMs: 41,
  watcherBlock: 990n,
  watcherUpdatedAt: minutesAgo(1),
  localDevnet: false,
  ...over,
});

const comp = (key: StatusComponent['key'], status: ComponentStatus, summary = ''): StatusComponent => ({
  key,
  name: key,
  status,
  source: 'measured',
  summary,
  metrics: {},
});

describe('classifyChain — RPC lag (ERR-06 degraded chain)', () => {
  it('is neutral (not_configured) without an RPC URL — never a problem', () => {
    const r = classifyChain(probe({ configured: false, reachable: false, headBlock: null }), NOW, 'Arbitrum Sepolia');
    expect(r.status).toBe('not_configured');
    expect(statusRank(r.status)).toBe(0);
    expect(r.summary).toContain('not measured');
  });

  it('is an outage when the RPC does not answer, and says deposits wait (not that balances change)', () => {
    const r = classifyChain(probe({ reachable: false, headBlock: null, headTimestamp: null }), NOW, 'Arbitrum Sepolia');
    expect(r.status).toBe('outage');
    expect(r.summary).toMatch(/did not answer/);
    expect(r.summary).toMatch(/balances in your account are not changed/);
  });

  it('refuses an RPC that serves another chain (a mainnet URL must never look healthy)', () => {
    const r = classifyChain(probe({ chainId: 1 }), NOW, 'Arbitrum Sepolia');
    expect(r.status).toBe('outage');
    expect(r.summary).toContain('serves chain 1, not Arbitrum Sepolia (421614)');
    expect(r.metrics).toMatchObject({ rpcChainId: 1, expectedChainId: 421_614 });
  });

  it('is operational with a fresh head block and reports head age + watcher lag in blocks', () => {
    const r = classifyChain(probe(), NOW, 'Arbitrum Sepolia');
    expect(r.status).toBe('operational');
    expect(r.metrics).toMatchObject({
      headBlock: '1000',
      headAgeSeconds: 3,
      watcherBlock: '990',
      watcherLagBlocks: 10,
      rpcLatencyMs: 41,
    });
  });

  it('is degraded once the head block is older than the threshold (exactly at it is still fine)', () => {
    const at = Math.floor(NOW.getTime() / 1000) - CHAIN_HEAD_STALE_SECONDS;
    expect(classifyChain(probe({ headTimestamp: at }), NOW, 'X').status).toBe('operational');
    expect(classifyChain(probe({ headTimestamp: at - 1 }), NOW, 'X').status).toBe('degraded');
  });

  it('never degrades a local Anvil devnet for a quiet head (it mines on demand)', () => {
    const r = classifyChain(probe({ localDevnet: true, headTimestamp: 1_000 }), NOW, 'local devnet');
    expect(r.status).toBe('operational');
  });

  it('reports no watcher lag when the watcher has not run or is ahead of the head', () => {
    expect(classifyChain(probe({ watcherBlock: null }), NOW, 'X').metrics.watcherLagBlocks).toBeNull();
    expect(classifyChain(probe({ watcherBlock: 2_000n }), NOW, 'X').metrics.watcherLagBlocks).toBeNull();
  });
});

describe('classifyVrf — VRF delayed (ERR-06)', () => {
  const base = { provider: 'chainlink' as const, lastFulfilledAt: null, timeoutHours: 24 };

  it('is operational with no open request', () => {
    const r = classifyVrf({ ...base, oldestOpen: null }, NOW);
    expect(r.status).toBe('operational');
    expect(r.metrics.openRequestMinutes).toBeNull();
  });

  it('stays operational for a fresh request and flips to degraded exactly at the threshold', () => {
    const young = classifyVrf(
      { ...base, oldestOpen: { requestedAt: minutesAgo(VRF_DELAYED_AFTER_MINUTES - 1), roundNumber: 7 } },
      NOW,
    );
    expect(young.status).toBe('operational');
    const late = classifyVrf(
      { ...base, oldestOpen: { requestedAt: minutesAgo(VRF_DELAYED_AFTER_MINUTES), roundNumber: 7 } },
      NOW,
    );
    expect(late.status).toBe('degraded');
    expect(late.summary).toContain('round #7');
    expect(late.summary).toMatch(/nobody, including GLOBAL POOL, can choose or change one/);
    expect(late.summary).toContain('24 h');
  });

  it('never mentions the cancel timeout for the mock provider and says it is not Chainlink', () => {
    const r = classifyVrf(
      { ...base, provider: 'mock', oldestOpen: { requestedAt: minutesAgo(90), roundNumber: 3 } },
      NOW,
    );
    expect(r.status).toBe('degraded');
    expect(r.summary).not.toContain('refunds every entry');
    expect(r.summary).toContain('DEV mock provider, not Chainlink');
  });
});

describe('maintenanceIsActive — the flag only counts inside its real window', () => {
  const m = (over: object) => ({ active: true, startsAt: null, endsAt: null, ...over });
  it('is off when the flag is off or there is no setting', () => {
    expect(maintenanceIsActive(null, NOW)).toBe(false);
    expect(maintenanceIsActive(m({ active: false }), NOW)).toBe(false);
  });
  it('is on without an end time, and until the end time (exclusive)', () => {
    expect(maintenanceIsActive(m({}), NOW)).toBe(true);
    expect(maintenanceIsActive(m({ endsAt: hoursFrom(1) }), NOW)).toBe(true);
    expect(maintenanceIsActive(m({ endsAt: NOW.toISOString() }), NOW)).toBe(false);
    expect(maintenanceIsActive(m({ endsAt: minutesAgo(1).toISOString() }), NOW)).toBe(false);
  });
});

describe('classifyControl / overall status', () => {
  const copy = { on: 'open', off: 'paused' };

  it('maps a switched-off control to paused (not outage)', () => {
    expect(classifyControl(true, copy)).toMatchObject({ status: 'operational', source: 'control' });
    expect(classifyControl(false, copy)).toMatchObject({ status: 'paused', summary: 'paused' });
  });

  it('is operational when everything is operational or not configured', () => {
    expect(overallStatus([comp('api', 'operational'), comp('chain', 'not_configured')], false)).toBe('operational');
  });

  it('ranks outage > degraded > maintenance, and treats a paused control as degraded (never "all operational")', () => {
    expect(overallStatus([comp('api', 'outage'), comp('chain', 'degraded')], true)).toBe('outage');
    expect(overallStatus([comp('chain', 'degraded'), comp('games', 'maintenance')], true)).toBe('degraded');
    expect(overallStatus([comp('games', 'maintenance')], false)).toBe('maintenance');
    expect(overallStatus([comp('api', 'operational')], true)).toBe('maintenance');
    expect(overallStatus([comp('pool', 'paused')], false)).toBe('degraded');
  });

  it('writes a headline that names the affected components', () => {
    expect(headline('operational', [])).toBe('All systems operational');
    expect(headline('degraded', [comp('chain', 'degraded', ''), comp('api', 'operational')])).toBe('Partial service: chain');
    expect(headline('outage', [comp('api', 'outage'), comp('chain', 'degraded'), comp('vrf', 'degraded')])).toBe(
      'Service disruption: api and chain and 1 more',
    );
    expect(headline('maintenance', [])).toBe('Scheduled maintenance in progress');
  });
});

describe('buildBanners — ERR-06 priority and real windows', () => {
  const quiet = [comp('web', 'operational'), comp('api', 'operational'), comp('chain', 'operational'), comp('vrf', 'operational'), comp('pool', 'operational')];
  const base = { now: NOW, maintenance: null, notices: [], components: quiet, vrfOpen: null };

  it('has no banner when everything is fine', () => {
    expect(buildBanners(base)).toEqual([]);
  });

  it('shows the contract / breaker pause with what is NOT affected', () => {
    const [b] = buildBanners({ ...base, components: [comp('pool', 'paused')] });
    expect(b).toMatchObject({ kind: 'entries_paused', severity: 'warning', components: ['pool'] });
    expect(b!.message).toMatch(/Entries you already hold stay in their round/);
    expect(b!.message).toMatch(/Deposits, withdrawals and games are not affected/);
  });

  it('shows VRF delayed with the real wait and no claim that anyone can pick winners', () => {
    const [b] = buildBanners({
      ...base,
      components: [comp('vrf', 'degraded')],
      vrfOpen: { roundNumber: 9, minutes: 22 },
    });
    expect(b!.kind).toBe('vrf_delayed');
    expect(b!.message).toContain('round #9');
    expect(b!.message).toContain('22 min');
    expect(b!.message).toMatch(/nobody — including GLOBAL POOL — can choose or change one/);
  });

  it('shows a degraded chain as a warning and an outage as danger', () => {
    expect(buildBanners({ ...base, components: [comp('chain', 'degraded', 'slow')] })[0]).toMatchObject({
      kind: 'chain_degraded',
      severity: 'warning',
    });
    expect(buildBanners({ ...base, components: [comp('chain', 'outage', 'down')] })[0]).toMatchObject({
      kind: 'chain_outage',
      severity: 'danger',
    });
  });

  it('orders by priority: maintenance in progress > entries paused > VRF delayed > chain > scheduled > info', () => {
    const banners = buildBanners({
      now: NOW,
      maintenance: {
        active: true,
        title: 'Upgrading',
        message: 'We are upgrading.',
        startsAt: minutesAgo(10).toISOString(),
        endsAt: hoursFrom(1),
        affects: ['games', 'deposits'],
      },
      notices: [
        { id: 'n1', kind: 'info', title: 'Info', message: 'FYI', startsAt: null, endsAt: null, showFrom: null, components: [] },
        { id: 'n2', kind: 'scheduled_maintenance', title: 'Soon', message: 'Soon.', startsAt: hoursFrom(5), endsAt: hoursFrom(6), showFrom: null, components: ['games'] },
      ],
      components: [comp('pool', 'paused'), comp('vrf', 'degraded'), comp('chain', 'degraded', 'slow')],
      vrfOpen: { roundNumber: 1, minutes: 30 },
    });
    expect(banners.map((b) => b.kind)).toEqual([
      'maintenance_active',
      'entries_paused',
      'vrf_delayed',
      'chain_degraded',
      'maintenance_scheduled',
      'info',
    ]);
    expect(banners[0]!.components).toEqual(['games', 'deposits']);
    expect(banners[0]!.message).toContain('Maintenance is announced for games and deposits; they may be affected during this window.');
  });

  it('announces scheduled maintenance only inside its lead window and never without a real start time', () => {
    const notice = (over: object) => ({
      id: 'n',
      kind: 'scheduled_maintenance' as const,
      title: 'T',
      message: 'M',
      startsAt: hoursFrom(NOTICE_LEAD_HOURS + 1),
      endsAt: hoursFrom(NOTICE_LEAD_HOURS + 2),
      showFrom: null,
      components: [],
      ...over,
    });
    expect(buildBanners({ ...base, notices: [notice({})] })).toEqual([]); // 73 h ahead: too early
    expect(buildBanners({ ...base, notices: [notice({ startsAt: hoursFrom(NOTICE_LEAD_HOURS - 1) })] })[0]?.kind).toBe('maintenance_scheduled');
    expect(buildBanners({ ...base, notices: [notice({ startsAt: null })] })).toEqual([]); // no invented start
    // explicit showFrom wins over the default lead
    expect(buildBanners({ ...base, notices: [notice({ showFrom: hoursFrom(-1) })] })[0]?.kind).toBe('maintenance_scheduled');
  });

  it('turns a scheduled notice into "in progress" from its start and drops it after its end', () => {
    const n = { id: 'n', kind: 'scheduled_maintenance' as const, title: 'T', message: 'M', components: [], showFrom: null };
    const running = buildBanners({ ...base, notices: [{ ...n, startsAt: minutesAgo(5).toISOString(), endsAt: hoursFrom(1) }] });
    expect(running[0]).toMatchObject({ kind: 'maintenance_active', priority: 12 });
    const over = buildBanners({ ...base, notices: [{ ...n, startsAt: minutesAgo(60).toISOString(), endsAt: minutesAgo(1).toISOString() }] });
    expect(over).toEqual([]);
  });

  it('shows an info notice only inside its window', () => {
    const n = { id: 'i', kind: 'info' as const, title: 'I', message: 'M', components: [], showFrom: null };
    expect(buildBanners({ ...base, notices: [{ ...n, startsAt: hoursFrom(1), endsAt: null }] })).toEqual([]);
    expect(buildBanners({ ...base, notices: [{ ...n, startsAt: null, endsAt: hoursFrom(1) }] })[0]?.kind).toBe('info');
    expect(buildBanners({ ...base, notices: [{ ...n, startsAt: null, endsAt: minutesAgo(1).toISOString() }] })).toEqual([]);
  });

  it('describes a maintenance scope in words (announced, never "paused") and maps it to components', () => {
    expect(scopeSentence([])).toBe('No part of the platform is named in this notice.');
    expect(scopeSentence(['games'])).toBe(
      'Maintenance is announced for games; it may be affected during this window. Nothing is switched off automatically.',
    );
    expect(scopeSentence(['games', 'pool_entries', 'sign_in'])).toBe(
      'Maintenance is announced for games, new Global Pool entries and sign-in; they may be affected during this window. Nothing is switched off automatically.',
    );
    for (const s of [['games'], ['games', 'deposits'], ['sign_in']] as const)
      expect(scopeSentence(s)).not.toMatch(/paused/i);
    expect(maintenanceComponents(['games', 'pool_entries', 'sign_in'])).toEqual(['games', 'pool', 'api']);
  });

  it('a stored maintenance value that still lists withdrawals is read without it (runner#0), and withdrawals can never be named', () => {
    const parsed = maintenanceSettingSchema.parse({
      active: true,
      title: 'T',
      message: 'M',
      startsAt: null,
      endsAt: new Date(Date.now() + 3_600_000).toISOString(),
      affects: ['games', 'withdrawals', 'games', 'bogus', 'sign_in'],
    });
    expect(parsed.affects).toEqual(['games', 'sign_in']);
    expect(MAINTENANCE_SCOPES).not.toContain('withdrawals');
    expect(scopeSentence(parsed.affects)).not.toMatch(/withdraw/i);
  });
});
