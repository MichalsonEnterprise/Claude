import { Injectable, Logger } from '@nestjs/common';
import { globalPoolRoundsAbi } from '@gp/contracts/abi';
import { fromBaseUnits } from '@gp/shared/money';
import type { ChainAddressEntry, ChainContractOnchain, ChainRpcState } from '@gp/shared/schemas';
import { erc20Abi, type Address, type PublicClient } from 'viem';

import { AppConfig } from '../../config/app-config';
import { BlockchainService } from '../blockchain/blockchain.service';
import { ChainUnavailableError, errorSummary } from '../blockchain/chain-errors';
import { PublicStatusService } from '../public-status/public-status.service';
import { trimDecimal, weiToEth } from './chain-view';
import type { AddressEntryDef } from './chain-catalog';

type Verification = ChainAddressEntry['verification'];

const CACHE_MS = 30_000;
const READ_TIMEOUT_MS = 6_000;

const withTimeout = <T>(p: Promise<T>, ms = READ_TIMEOUT_MS): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(
      () => reject(new ChainUnavailableError(`RPC did not answer in ${ms} ms`)),
      ms,
    );
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });

const metricStr = (m: Record<string, unknown>, k: string): string | null => {
  const v = m[k];
  return typeof v === 'string'
    ? v
    : typeof v === 'number' || typeof v === 'bigint'
      ? String(v)
      : null;
};
const metricNum = (m: Record<string, unknown>, k: string): number | null => {
  const v = m[k];
  return typeof v === 'number' ? v : null;
};

/**
 * Chain access for the Blockchain admin section. The RPC STATE comes from the public status service (the platform's
 * health probe: head block, head age, latency, deposit-watcher lag). Values read from the chain (code, balances,
 * contract state) go through `BlockchainService.verifiedClient()` — an RPC that serves another chain is never
 * trusted — and always carry the block they were read at. Reads are cached for 30 s and never write anything.
 */
@Injectable()
export class ChainStateService {
  private readonly logger = new Logger(ChainStateService.name);
  private readonly cache = new Map<string, { at: number; value: unknown }>();

  constructor(
    private readonly status: PublicStatusService,
    private readonly config: AppConfig,
    private readonly blockchain: BlockchainService,
  ) {}

  /** RPC state of the configured chain (measured by the status probe now). */
  async rpc(now = new Date()): Promise<ChainRpcState> {
    const env = this.config.env;
    const snapshot = await this.status.snapshot(now);
    const c = snapshot.components.find((x) => x.key === 'chain');
    const m = (c?.metrics ?? {}) as Record<string, unknown>;
    const configured = m.rpcConfigured === true || Boolean(env.ARBITRUM_SEPOLIA_RPC_URL);
    const reachable = m.reachable === true;
    const status: ChainRpcState['status'] =
      c?.status === 'operational' || c?.status === 'degraded' || c?.status === 'outage'
        ? c.status
        : 'not_configured';
    return {
      status,
      summary: c?.summary ?? 'No RPC health information is available.',
      configured,
      reachable,
      chainId: metricNum(m, 'rpcChainId') ?? (reachable ? env.EVM_CHAIN_ID : null),
      expectedChainId: env.EVM_CHAIN_ID,
      headBlock: metricStr(m, 'headBlock'),
      headAgeSeconds: metricNum(m, 'headAgeSeconds'),
      latencyMs: metricNum(m, 'rpcLatencyMs'),
      watcherBlock: metricStr(m, 'watcherBlock'),
      watcherLagBlocks: metricNum(m, 'watcherLagBlocks'),
      watcherUpdatedAt: metricStr(m, 'watcherUpdatedAt'),
      localDevnet: env.EVM_CHAIN_ID === 31_337,
      checkedAt: snapshot.checkedAt,
    };
  }

  private async cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T;
    const value = await fn();
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  /** Verified public client, or the reason there is none. */
  private async client(): Promise<
    { ok: true; client: PublicClient } | { ok: false; state: Verification['state']; detail: string }
  > {
    if (!this.config.env.ARBITRUM_SEPOLIA_RPC_URL)
      return {
        ok: false,
        state: 'not_checked',
        detail: 'No RPC is configured in this environment, so nothing can be read from the chain.',
      };
    try {
      return { ok: true, client: await withTimeout(this.blockchain.verifiedClient('arbitrum')) };
    } catch (err) {
      const msg = errorSummary(err);
      return {
        ok: false,
        state: /serves chain/.test(msg) ? 'wrong_chain' : 'unreachable',
        detail: msg,
      };
    }
  }

  /** Check ONE address of the address book on the chain (code, balances) at a single block. */
  async inspect(def: AddressEntryDef, address: string | null): Promise<Verification> {
    const base: Verification = {
      state: 'not_configured',
      detail: 'Not configured in this environment.',
      block: null,
      checkedAt: null,
      nativeBalance: null,
      usdtBalance: null,
    };
    if (!address) return base;
    return this.cached(`inspect:${def.key}:${address.toLowerCase()}`, async () => {
      const got = await this.client();
      const checkedAt = new Date().toISOString();
      if (!got.ok) return { ...base, state: got.state, detail: got.detail, checkedAt };
      try {
        return await withTimeout(this.inspectWith(got.client, def, address as Address, checkedAt));
      } catch (err) {
        this.logger.warn(`inspect ${def.key} failed: ${errorSummary(err)}`);
        return { ...base, state: 'unreachable', detail: errorSummary(err), checkedAt };
      }
    });
  }

  private async inspectWith(
    client: PublicClient,
    def: AddressEntryDef,
    address: Address,
    checkedAt: string,
  ): Promise<Verification> {
    const blockNumber = await client.getBlockNumber();
    const block = blockNumber.toString();
    const code = await client.getCode({ address, blockNumber });
    const hasCode = Boolean(code && code !== '0x');
    if (def.type === 'signer') {
      const native = await client.getBalance({ address, blockNumber });
      let usdt: string | null = null;
      const token = this.blockchain.tokenAddress('arbitrum');
      if (def.signerRole === 'withdrawal' && token) {
        try {
          const units = await client.readContract({
            address: token,
            abi: erc20Abi,
            functionName: 'balanceOf',
            args: [address],
            blockNumber,
          });
          usdt = trimDecimal(fromBaseUnits(units, 6).toFixed());
        } catch {
          usdt = null;
        }
      }
      return {
        state: hasCode ? 'has_code' : 'verified',
        detail: hasCode
          ? 'Unexpected contract code at a signer address — investigate before the next release.'
          : `Externally owned account (no contract code) · balances read at block ${block}.`,
        block,
        checkedAt,
        nativeBalance: weiToEth(native),
        usdtBalance: usdt,
      };
    }
    if (!hasCode)
      return {
        state: 'no_code',
        detail: `No contract code at this address on chain ${this.blockchain.chainId} (block ${block}).`,
        block,
        checkedAt,
        nativeBalance: null,
        usdtBalance: null,
      };
    return {
      state: 'verified',
      detail: `Contract code present at block ${block}.`,
      block,
      checkedAt,
      nativeBalance: null,
      usdtBalance: null,
    };
  }

  /** Read the pool contract state (paused / coordinator lock / VRF config) at one block. */
  async readPoolContract(address: Address): Promise<{
    deployment: 'configured' | 'unreachable' | 'wrong_chain' | 'no_code';
    onchain: ChainContractOnchain | null;
    note: string | null;
  }> {
    return this.cached(`pool:${address.toLowerCase()}`, async () => {
      const got = await this.client();
      if (!got.ok)
        return {
          deployment:
            got.state === 'wrong_chain' ? ('wrong_chain' as const) : ('unreachable' as const),
          onchain: null,
          note: got.detail,
        };
      const client = got.client;
      try {
        const blockNumber = await withTimeout(client.getBlockNumber());
        const code = await withTimeout(client.getCode({ address, blockNumber }));
        if (!code || code === '0x')
          return {
            deployment: 'no_code' as const,
            onchain: null,
            note: `No contract code at ${address} on chain ${this.blockchain.chainId} (block ${blockNumber}).`,
          };
        const read = <
          F extends
            | 'paused'
            | 'coordinatorLocked'
            | 'coordinatorPinned'
            | 'owner'
            | 'vrfConfig'
            | 'vrfCoordinator',
        >(
          functionName: F,
        ) =>
          withTimeout(
            client.readContract({ address, abi: globalPoolRoundsAbi, functionName, blockNumber }),
          );
        const [paused, locked, pinned, owner, vrf, coordinator] = await Promise.all([
          read('paused'),
          read('coordinatorLocked'),
          read('coordinatorPinned'),
          read('owner').catch(() => null),
          read('vrfConfig').catch(() => null),
          read('vrfCoordinator').catch(() => null),
        ]);
        return {
          deployment: 'configured' as const,
          onchain: {
            readAt: new Date().toISOString(),
            block: blockNumber.toString(),
            paused,
            coordinatorLocked: locked,
            coordinatorPinned: pinned,
            owner: owner ? String(owner) : null,
            coordinator: coordinator ? String(coordinator) : null,
            vrfConfig: vrf
              ? {
                  keyHash: vrf.keyHash,
                  subscriptionId: vrf.subscriptionId.toString(),
                  callbackGasLimit: Number(vrf.callbackGasLimit),
                  requestConfirmations: Number(vrf.requestConfirmations),
                }
              : null,
          },
          note: null,
        };
      } catch (err) {
        return {
          deployment: 'unreachable' as const,
          onchain: null,
          note: `The contract could not be read: ${errorSummary(err)}`,
        };
      }
    });
  }
}
