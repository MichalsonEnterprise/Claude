import { Injectable } from '@nestjs/common';
import { CHAINS, CHAIN_DISPLAY_ORDER } from '@gp/shared/chains';
import { PLATFORM_WITHDRAWAL_FEE } from '@gp/shared/fees';
import {
  DAILY_WITHDRAWAL_LIMIT,
  MIN_DEPOSIT,
  MIN_WITHDRAWAL,
  NEW_ADDRESS_COOLDOWN_HOURS,
} from '@gp/shared/limits';
import type {
  ChainAddressEntry,
  ChainAddressesResponse,
  ChainContractCard,
  ChainContractsResponse,
  ChainDeploymentState,
  ChainHealthResponse,
  ChainHealthRow,
  ChainMode,
  ChainNetworkRow,
  ChainNetworksResponse,
  ChainVrfSetting,
} from '@gp/shared/schemas';

import type { AuthAdmin } from '../../common/request';
import { AppConfig } from '../../config/app-config';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BlockchainService } from '../blockchain/blockchain.service';
import { explorerAddressUrl } from '../blockchain/evm-chain';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { PublicStatusService } from '../public-status/public-status.service';
import { WithdrawalBroadcasterService } from '../withdrawals/withdrawal-broadcaster.service';
import { AddressBookService } from './address-book.service';
import { AdminChainChangesService } from './admin-chain-changes.service';
import {
  CHAIN_CANNOT,
  CONTRACT_FUNCTION_POLICY,
  CONTRACT_NAME,
  VRF_NOTE,
  abiSummary,
  adminTokenLabel,
} from './chain-catalog';
import { ChainStateService } from './chain-state.service';
import { chainConfigRolesOf } from './chain-view';
import { createRequire } from 'node:module';

const requireJson = createRequire(__filename);
const contractsVersion = (): string => {
  try {
    return (requireJson('@gp/contracts/package.json') as { version?: string }).version ?? '0.1.0';
  } catch {
    return '0.1.0';
  }
};

const DEPLOYMENT_LABEL: Record<ChainDeploymentState, string> = {
  not_deployed: 'Not deployed on a public testnet in this build',
  configured: 'Deployed · address configured',
  unreachable: 'Configured · could not be read from the chain',
  wrong_chain: 'Configured · RPC serves a different chain',
  no_code: 'Configured · no contract code at that address',
};

/**
 * Read side of the Blockchain admin section: networks (B1), contracts (B2), address book (B3) and network health
 * (B6). Everything is read-only and honest about its source: configuration values say they come from the deployment
 * configuration, RPC reads carry their block and read time, database records say they are mirrored.
 */
@Injectable()
export class AdminChainReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly blockchain: BlockchainService,
    private readonly flags: FeatureFlagsService,
    private readonly state: ChainStateService,
    private readonly book: AddressBookService,
    private readonly changes: AdminChainChangesService,
    private readonly broadcaster: WithdrawalBroadcasterService,
    private readonly status: PublicStatusService,
  ) {}

  private get env() {
    return this.config.env;
  }

  private environment() {
    return {
      chainEnv: 'testnet' as const,
      evmChainId: this.env.EVM_CHAIN_ID,
      localDevnet: this.env.EVM_CHAIN_ID === 31_337,
      realMoneyEnabled: false as const,
      demoMode: this.env.DEMO_MODE,
    };
  }

  // ── B1 supported networks ───────────────────────────────────────────────────────────────────

  async networks(admin: AuthAdmin): Promise<ChainNetworksResponse> {
    const [rpc, depositsOn, withdrawalsOn, recentChanges] = await Promise.all([
      this.state.rpc(),
      this.flags.isEnabled('deposits.enabled'),
      this.flags.isEnabled('withdrawals.enabled'),
      this.changes.list(admin, { kind: 'address_change', take: 6 }),
    ]);
    const rows: ChainNetworkRow[] = CHAIN_DISPLAY_ORDER.map((key) => {
      const c = CHAINS[key];
      const live = key === 'arbitrum' && c.enabled;
      const token = this.blockchain.tokenAddress(key);
      const evmChainId = live ? this.env.EVM_CHAIN_ID : c.testnet.chainId;
      let depositMode: ChainMode = 'coming_soon';
      let depositNote =
        'Not available in this build. Owner decision: only Arbitrum Sepolia is live.';
      let withdrawalMode: ChainMode = 'coming_soon';
      let withdrawalNote = depositNote;
      if (live) {
        const rpcOk = rpc.configured && Boolean(token);
        depositMode = !depositsOn ? 'paused' : rpcOk ? 'live' : 'demo_simulation';
        depositNote = !depositsOn
          ? 'Deposits are paused by the deposits.enabled kill switch.'
          : rpcOk
            ? this.env.JOBS_ENABLED
              ? `The deposit watcher scans test-USDT Transfer logs and credits after ${this.blockchain.requiredConfirmations(key)} confirmations.`
              : 'RPC and token are configured, but background jobs are off in this process, so the watcher is not running here.'
            : `${[!rpc.configured && 'No RPC', !token && 'no test-USDT address'].filter(Boolean).join(' and ')} configured: deposits can only be simulated (DEMO), nothing is credited from a chain.`;
        const bc = this.broadcaster.enabled;
        withdrawalMode = !withdrawalsOn ? 'paused' : bc ? 'live' : 'demo_simulation';
        withdrawalNote = !withdrawalsOn
          ? 'Withdrawals are paused by the withdrawals.enabled kill switch.'
          : bc
            ? `The testnet broadcaster sends from the hot wallet and settles after ${this.env.WITHDRAWAL_CONFIRMATIONS} confirmations.`
            : 'The testnet broadcaster is off (WITHDRAWAL_BROADCASTER_ENABLED): withdrawals stay queued and DEMO ones are simulated.';
      }
      const testnetName =
        live && this.env.EVM_CHAIN_ID === 31_337 ? 'Local devnet (Anvil)' : c.testnet.name;
      return {
        key,
        name: c.name,
        testnetName,
        chainId: evmChainId,
        status: live ? 'live' : 'coming_soon',
        health: live ? rpc.status : 'not_enabled',
        healthLabel: live
          ? rpc.status === 'operational'
            ? 'Operational'
            : rpc.status === 'degraded'
              ? 'Degraded'
              : rpc.status === 'outage'
                ? 'Outage'
                : 'No RPC configured'
          : 'Not enabled',
        usdtStandard: adminTokenLabel(testnetName, c.testnet.tokenLabel),
        tokenLabel: c.testnet.tokenLabel,
        tokenAddress: token,
        tokenExplorerUrl: token && live ? explorerAddressUrl(this.env.EVM_CHAIN_ID, token) : null,
        depositConfirmations: this.blockchain.requiredConfirmations(key),
        confirmationsLabel: c.confirmationsLabel,
        withdrawalConfirmations: live ? this.env.WITHDRAWAL_CONFIRMATIONS : null,
        depositMode,
        depositNote,
        withdrawalMode,
        withdrawalNote,
        typicalNetworkFee: c.typicalNetworkFee,
        explorerUrl: c.testnet.explorerUrl,
        rpc: live ? rpc : null,
      };
    });
    return {
      generatedAt: new Date().toISOString(),
      environment: this.environment(),
      networks: rows,
      // the platform runs on a TESTNET with test tokens only: every amount is "test USDT" (fx12, runner#10)
      limits: [
        { key: 'minDeposit', label: 'Minimum deposit', value: `${MIN_DEPOSIT} test USDT` },
        { key: 'minWithdrawal', label: 'Minimum withdrawal', value: `${MIN_WITHDRAWAL} test USDT` },
        {
          key: 'dailyL1',
          label: 'Daily withdrawal limit · KYC L1',
          value: `${DAILY_WITHDRAWAL_LIMIT.level_1} test USDT`,
        },
        {
          key: 'dailyL2',
          label: 'Daily withdrawal limit · KYC L2',
          value: `${DAILY_WITHDRAWAL_LIMIT.level_2} test USDT`,
        },
        {
          key: 'dailyL3',
          label: 'Daily withdrawal limit · KYC L3',
          value: `${DAILY_WITHDRAWAL_LIMIT.level_3} test USDT`,
        },
        {
          key: 'platformFee',
          label: 'Platform withdrawal fee',
          value: `${PLATFORM_WITHDRAWAL_FEE} test USDT`,
        },
        {
          key: 'cooldown',
          label: 'New-address cool-down',
          value: `${NEW_ADDRESS_COOLDOWN_HOURS} h`,
        },
        { key: 'addressCheck', label: 'Address format check', value: 'Per chain · always on' },
        {
          key: 'unsupported',
          label: 'Unsupported token sent',
          value: 'Never credited · shown in Failed transactions',
        },
      ],
      flags: [
        { key: 'deposits.enabled', label: 'Deposits', enabled: depositsOn },
        { key: 'withdrawals.enabled', label: 'Withdrawals', enabled: withdrawalsOn },
      ],
      configurationNote:
        'Network settings (RPC, token contract, confirmations) are deployment configuration, not data in this console. They change through a reviewed release; the console can only propose address changes, which need a second admin.',
      recentChanges,
      isDemo: this.env.DEMO_MODE,
    };
  }

  // ── B2 smart contracts ──────────────────────────────────────────────────────────────────────

  async contracts(): Promise<ChainContractsResponse> {
    const env = this.env;
    const address = this.blockchain.poolContract();
    const chainId = env.EVM_CHAIN_ID;
    let deployment: ChainDeploymentState = 'not_deployed';
    let onchain: ChainContractCard['onchain'] = null;
    let onchainNote: string | null = null;
    if (address) {
      const read = await this.state.readPoolContract(address);
      deployment = read.deployment;
      onchain = read.onchain;
      onchainNote = read.note;
    }
    const lastOp = await this.prisma.roundChainOp.findFirst({
      where: { status: 'confirmed' },
      orderBy: { updatedAt: 'desc' },
      include: { round: { select: { number: true } } },
    });
    const abi = abiSummary();
    const provider = env.RANDOMNESS_PROVIDER === 'chainlink' ? 'chainlink' : 'mock';
    const card: ChainContractCard = {
      key: 'global_pool_rounds',
      name: CONTRACT_NAME,
      version: contractsVersion(),
      summary:
        'Public, append-only registry of every Global Pool draw: round rules, the committed entry list, the Chainlink VRF word and the settlement attestation. It holds no funds and moves no tokens (hybrid custody).',
      deployment,
      deploymentLabel: DEPLOYMENT_LABEL[deployment],
      address,
      explorerUrl: address ? explorerAddressUrl(chainId, address) : null,
      chainId,
      audit: 'unaudited',
      mirror: { enabled: env.POOL_ONCHAIN_MIRROR, randomnessProvider: provider },
      onchain,
      onchainNote,
      lastEvent: lastOp
        ? {
            name: lastOp.step,
            at: lastOp.updatedAt.toISOString(),
            txHash: lastOp.txHash,
            roundNumber: lastOp.round.number,
          }
        : null,
    };
    const cfg = onchain?.vrfConfig ?? null;
    const compare = (a: string | null, b: string | null): boolean | null =>
      a === null || b === null ? null : a.toLowerCase() === b.toLowerCase();
    const settings: ChainVrfSetting[] = [
      {
        key: 'coordinator',
        label: 'VRF coordinator',
        configured: env.VRF_COORDINATOR ?? null,
        onchain: onchain?.coordinator ?? null,
        matches: compare(env.VRF_COORDINATOR ?? null, onchain?.coordinator ?? null),
        note: 'Pinned in the contract by lockCoordinator(); read-only here.',
      },
      {
        key: 'keyHash',
        label: 'Key hash (gas lane)',
        configured: env.VRF_KEY_HASH ?? null,
        onchain: cfg?.keyHash ?? null,
        matches: compare(env.VRF_KEY_HASH ?? null, cfg?.keyHash ?? null),
      },
      {
        key: 'subscriptionId',
        label: 'Subscription id',
        configured: env.VRF_SUBSCRIPTION_ID ?? null,
        onchain: cfg?.subscriptionId ?? null,
        matches: compare(env.VRF_SUBSCRIPTION_ID ?? null, cfg?.subscriptionId ?? null),
        note: 'Public on-chain id; the LINK balance is funded outside this console.',
      },
      {
        key: 'callbackGasLimit',
        label: 'Callback gas limit',
        configured: String(env.VRF_CALLBACK_GAS_LIMIT),
        onchain: cfg ? String(cfg.callbackGasLimit) : null,
        matches: compare(
          String(env.VRF_CALLBACK_GAS_LIMIT),
          cfg ? String(cfg.callbackGasLimit) : null,
        ),
      },
      {
        key: 'requestConfirmations',
        label: 'Request confirmations',
        configured: String(env.VRF_REQUEST_CONFIRMATIONS),
        onchain: cfg ? String(cfg.requestConfirmations) : null,
        matches: compare(
          String(env.VRF_REQUEST_CONFIRMATIONS),
          cfg ? String(cfg.requestConfirmations) : null,
        ),
      },
      {
        key: 'timeout',
        label: 'Unfulfilled-request timeout',
        configured: `${env.VRF_TIMEOUT_HOURS} h`,
        onchain: null,
        matches: null,
        note: 'A request still unfulfilled after this long cancels the round and refunds every entry (never re-requested).',
      },
      {
        key: 'fulfilmentConfirmations',
        label: 'Confirmations before settlement',
        configured: String(env.VRF_FULFILLMENT_CONFIRMATIONS),
        onchain: null,
        matches: null,
      },
    ];
    const entriesEnabled = await this.flags.isEnabled('pool.entries.enabled');
    return {
      generatedAt: new Date().toISOString(),
      chain: {
        chainId,
        name: env.EVM_CHAIN_ID === 31_337 ? 'Local devnet (Anvil)' : CHAINS.arbitrum.testnet.name,
      },
      contracts: [card],
      vrf: {
        provider,
        version: 'Chainlink VRF v2.5 (subscription)',
        settings,
        note: VRF_NOTE,
      },
      functions: CONTRACT_FUNCTION_POLICY.map(({ abiNames: _unused, ...row }) => row),
      abi: {
        package: '@gp/contracts',
        version: contractsVersion(),
        functions: abi.functions,
        events: abi.events,
        errors: abi.errors,
        sha256: abi.sha256,
      },
      breaker: { entriesEnabled, decideAt: '/admin/pool/policy' },
      cannot: [...CHAIN_CANNOT],
      isDemo: env.DEMO_MODE,
    };
  }

  // ── B3 contract addresses ───────────────────────────────────────────────────────────────────

  async addresses(admin: AuthAdmin): Promise<ChainAddressesResponse> {
    const [rpc, proposals] = await Promise.all([
      this.state.rpc(),
      this.changes.list(admin, { kind: 'address_change', take: 20 }),
    ]);
    const entries: ChainAddressEntry[] = await Promise.all(
      this.book.all().map(async ({ def, address }) => {
        const verification = await this.state.inspect(def, address);
        const pending =
          proposals.find((p) => p.status === 'pending' && p.target.key === def.key) ?? null;
        const shares = this.book.sharesOperatorKey(def.key);
        return {
          key: def.key,
          label: def.label,
          description: shares
            ? `${def.description} · no key of its own: uses the operator key`
            : def.description,
          type: def.type,
          network: 'arbitrum' as const,
          address,
          configKey: def.configKey,
          configured: Boolean(address),
          explorerUrl: address ? explorerAddressUrl(this.env.EVM_CHAIN_ID, address) : null,
          verification,
          pendingProposal: pending,
        };
      }),
    );
    const checked = entries.filter((e) => e.configured);
    return {
      generatedAt: new Date().toISOString(),
      entries,
      rpc,
      verifiedCount: checked.filter((e) => e.verification.state === 'verified').length,
      checkedCount: checked.length,
      proposals,
      rules: this.changes.rules(),
      you: {
        canPropose: chainConfigRolesOf(admin.roles).length > 0,
        roles: chainConfigRolesOf(admin.roles),
      },
      isDemo: this.env.DEMO_MODE,
    };
  }

  // ── B6 network health ───────────────────────────────────────────────────────────────────────

  async health(now = new Date()): Promise<ChainHealthResponse> {
    const since24h = new Date(now.getTime() - 24 * 3_600_000);
    const windowMinutes = 60;
    const bucketMinutes = 5;
    const since = new Date(now.getTime() - windowMinutes * 60_000);
    const [rpc, snapshot, mined, deposits, withdrawals, ops, nonces, inflight, incidents, reorgs] =
      await Promise.all([
        this.state.rpc(now),
        this.status.snapshot(now),
        this.prisma.chainTransaction.findMany({
          where: { status: 'mined', minedAt: { gte: since24h } },
          select: { createdAt: true, minedAt: true },
          take: 2000,
        }),
        this.prisma.deposit.findMany({
          where: { detectedAt: { gte: since }, isDemo: false },
          select: { detectedAt: true },
        }),
        this.prisma.withdrawal.findMany({
          where: { broadcastAt: { gte: since }, isDemo: false },
          select: { broadcastAt: true },
        }),
        this.prisma.roundChainOp.findMany({
          where: { updatedAt: { gte: since }, txHash: { not: null } },
          select: { updatedAt: true },
        }),
        this.prisma.chainSignerNonce.findMany({ where: { chainId: this.env.EVM_CHAIN_ID } }),
        this.prisma.chainTransaction.groupBy({
          by: ['fromAddress'],
          where: { status: { in: ['signed', 'broadcast'] }, chainId: this.env.EVM_CHAIN_ID },
          _count: true,
        }),
        this.prisma.platformIncident.findMany({
          where: { components: { hasSome: ['chain', 'vrf'] } },
          orderBy: { startedAt: 'desc' },
          take: 10,
        }),
        this.prisma.deposit.count({
          where: { reorgSeenAtBlock: { not: null }, updatedAt: { gte: since24h } },
        }),
      ]);
    const confSeconds = mined
      .filter((m) => m.minedAt)
      .map((m) => (m.minedAt!.getTime() - m.createdAt.getTime()) / 1000);
    const avg =
      confSeconds.length > 0
        ? Math.round(confSeconds.reduce((a, b) => a + b, 0) / confSeconds.length)
        : null;
    const rows: ChainHealthRow[] = CHAIN_DISPLAY_ORDER.map((key) => {
      const live = key === 'arbitrum' && CHAINS.arbitrum.enabled;
      return {
        key,
        name: CHAINS[key].name,
        status: live ? rpc.status : 'not_enabled',
        statusLabel: live
          ? rpc.status === 'operational'
            ? 'Operational'
            : rpc.status === 'degraded'
              ? 'Degraded'
              : rpc.status === 'outage'
                ? 'Outage'
                : 'No RPC configured'
          : 'Not enabled',
        headBlock: live ? rpc.headBlock : null,
        indexerLagBlocks: live ? rpc.watcherLagBlocks : null,
        rpcLatencyMs: live ? rpc.latencyMs : null,
        providers: live && rpc.configured ? 1 : 0,
        avgConfirmationSeconds: live ? avg : null,
        confirmationSample: live ? confSeconds.length : 0,
        requiredConfirmations: this.blockchain.requiredConfirmations(key),
      };
    });
    // throughput: 5-minute buckets over the last hour, from recorded rows (not a live indexer)
    const bucketCount = windowMinutes / bucketMinutes;
    const start = since.getTime();
    const buckets = Array.from({ length: bucketCount }, (_, i) => ({
      at: new Date(start + i * bucketMinutes * 60_000).toISOString(),
      deposits: 0,
      withdrawals: 0,
      roundOps: 0,
    }));
    const put = (d: Date | null, k: 'deposits' | 'withdrawals' | 'roundOps') => {
      if (!d) return;
      const idx = Math.floor((d.getTime() - start) / (bucketMinutes * 60_000));
      if (idx >= 0 && idx < bucketCount) buckets[idx]![k]++;
    };
    deposits.forEach((d) => put(d.detectedAt, 'deposits'));
    withdrawals.forEach((w) => put(w.broadcastAt, 'withdrawals'));
    ops.forEach((o) => put(o.updatedAt, 'roundOps'));
    const inFlightBy = new Map(inflight.map((r) => [r.fromAddress.toLowerCase(), r._count]));
    const signerSlots = this.book
      .all()
      .filter((e) => e.def.type === 'signer')
      .map(({ def, address }) => {
        const n = address
          ? nonces.find((x) => x.address.toLowerCase() === address.toLowerCase())
          : null;
        return {
          role: def.key,
          label: def.label,
          address,
          nextNonce: n?.nextNonce ?? null,
          inFlight: address ? (inFlightBy.get(address.toLowerCase()) ?? 0) : 0,
          configured: Boolean(address),
        };
      });
    const pick = (key: string) => snapshot.components.find((c) => c.key === key);
    const components = ['chain', 'vrf', 'deposits', 'withdrawals'].flatMap((key) => {
      const c = pick(key);
      return c
        ? [{ key: c.key, name: c.name, status: c.status, summary: c.summary, metrics: c.metrics }]
        : [];
    });
    return {
      generatedAt: now.toISOString(),
      rpc,
      rows,
      components,
      signers: signerSlots,
      throughput: {
        bucketMinutes,
        windowMinutes,
        buckets,
        totals: {
          deposits: deposits.length,
          withdrawals: withdrawals.length,
          roundOps: ops.length,
        },
      },
      incidents: {
        active: incidents
          .filter((i) => !i.resolvedAt && i.status !== 'resolved')
          .map((i) => ({
            id: i.id,
            ref: `INC-${String(i.number).padStart(4, '0')}`,
            title: i.title,
            status: i.status,
            impact: i.impact,
            startedAt: i.startedAt.toISOString(),
          })),
        recent: incidents
          .filter((i) => i.resolvedAt || i.status === 'resolved')
          .slice(0, 5)
          .map((i) => ({
            id: i.id,
            ref: `INC-${String(i.number).padStart(4, '0')}`,
            title: i.title,
            status: i.status,
            impact: i.impact,
            startedAt: i.startedAt.toISOString(),
            resolvedAt: i.resolvedAt?.toISOString() ?? null,
          })),
      },
      reorgs24h: reorgs,
      note: `Health is measured from this API's own RPC probe and the platform's records. Confirmation time is the recorded time from signing to a mined receipt (${confSeconds.length} transactions in 24 h; the deposit and withdrawal confirmation counts are policy, not measured). One RPC provider is configured, so there is no cross-check between providers, and uptime history is not recorded in this build.`,
    };
  }
}
