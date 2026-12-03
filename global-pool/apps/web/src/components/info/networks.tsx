'use client';

import { CHAIN_DISPLAY_ORDER, CHAINS, type ChainConfig } from '@gp/shared/chains';
import { formatUSDT } from '@gp/shared/money';
import { CircleCheck, CircleDashed, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { ChainMark } from '@/components/brand/chain-mark';
import { StatusPill } from '@/components/status/status-ui';
import { ApiOnly } from '@/components/states/api-only';
import { componentByKey } from '@/components/status/status-model';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { TableContainer } from '@/components/ui/table';
import { usePublicStatus } from '@/lib/api/public-status';
import { cn } from '@/lib/utils';

import { BuildNote, BulletList, FactCard, PageSection, PublicPage } from './page-chrome';
import { FACTS, usdt } from './facts';

/** Network facts shared by the table and the cards (planned networks state no fees, times or health). */
export function networkRows(): {
  chain: ChainConfig;
  live: boolean;
  explorer: string;
}[] {
  return CHAIN_DISPLAY_ORDER.map((key) => {
    const chain = CHAINS[key];
    return { chain, live: chain.enabled && chain.status === 'live', explorer: chain.testnet.explorerUrl };
  });
}

/** The "Live right now" card (aside): the one live read of the page, mounted only when the build has the API. */
function LiveNetworkCard() {
  const status = usePublicStatus({ refetchMs: 60_000 });
  const chainComp = status.data ? componentByKey(status.data.components, 'chain') : undefined;
  return (
    <Card padding="l" className="gap-3" data-testid="live-network-card">
      <p className="text-overline uppercase text-text-tertiary">Live right now</p>
      <div className="flex items-center gap-3">
        <ChainMark chain="arbitrum" size={32} />
        <div className="min-w-0">
          <p className="text-h5 text-text-primary">{FACTS.network}</p>
          <p className="text-caption text-text-tertiary">Testnet · chain id {FACTS.chainId} · test USDT</p>
        </div>
      </div>
      {status.isLoading ? (
        <Skeleton className="h-7 w-40 rounded-full" />
      ) : chainComp ? (
        <div className="flex flex-col gap-2">
          <StatusPill status={chainComp.status} />
          <p className="text-body-s text-text-secondary">{chainComp.summary}</p>
          <Link href="/status" className="w-fit text-label-m text-text-brand hover:underline">Full status</Link>
        </div>
      ) : (
        <p className="text-body-s text-text-secondary">
          The live connection status could not be loaded. <Link href="/status" className="text-text-brand hover:underline">Open the status page</Link>
        </p>
      )}
    </Card>
  );
}

/** PUB-09 — supported networks: Arbitrum Sepolia is the only live network; the others are planned and say nothing more. */
export function NetworksPage() {
  const rows = networkRows();
  const live = rows.filter((r) => r.live);
  return (
    <PublicPage
      crumb="Supported networks"
      overline="Networks"
      title="One live network, four planned"
      intro={
        <p>
          This DEMO build runs on <strong className="text-text-primary">{FACTS.network}</strong> (chain {FACTS.chainId})
          with test USDT that has no cash value. BNB Chain, Polygon, Ethereum and Solana are planned: they are listed so
          you know what is coming, but they cannot be used and nothing is claimed about their fees or speed.
        </p>
      }
      aside={
        <ApiOnly variant="panel" what="the live network status">
          <LiveNetworkCard />
        </ApiOnly>
      }
    >
      <PageSection
        id="comparison"
        title="Networks at a glance"
        intro="Fees and confirmation counts are stated only for the network you can actually use."
      >
        {/* MOB-12: scrolls sideways inside the card at 768 (key column pinned) instead of clipping the fee column */}
        <TableContainer data-testid="network-table">
          <table className="hidden w-full border-collapse text-left tablet:table">
            <caption className="sr-only">Supported and planned networks</caption>
            <thead className="bg-bg-secondary text-overline uppercase text-text-tertiary">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">Network</th>
                <th scope="col" className="px-4 py-3 font-medium">Availability</th>
                <th scope="col" className="px-4 py-3 font-medium">Token</th>
                <th scope="col" className="px-4 py-3 font-medium">Confirmations</th>
                <th scope="col" className="px-4 py-3 font-medium">Min deposit · withdrawal</th>
                <th scope="col" className="px-4 py-3 font-medium">Withdrawal fee</th>
              </tr>
            </thead>
            <tbody className="text-body-s">
              {rows.map(({ chain, live: isLive }) => (
                <tr key={chain.id} data-network={chain.id} data-live={isLive} className="border-t border-border-subtle">
                  <th scope="row" className="px-4 py-4 text-left">
                    <span className="flex items-center gap-3">
                      <ChainMark chain={chain.id} size={28} />
                      <span>
                        <span className="block text-label-m text-text-primary">{chain.name}</span>
                        <span className="block text-caption text-text-tertiary">{chain.testnet.name}</span>
                      </span>
                    </span>
                  </th>
                  <td className="px-4 py-4"><Availability live={isLive} /></td>
                  <td className="px-4 py-4 text-text-secondary">{isLive ? `${chain.testnet.tokenLabel} (no cash value)` : '—'}</td>
                  <td className="px-4 py-4 text-text-secondary">{isLive ? chain.confirmationsLabel : '—'}</td>
                  <td className="px-4 py-4 font-mono text-mono-s text-text-secondary">
                    {isLive ? `${formatUSDT(chain.minDeposit)} · ${formatUSDT(chain.minWithdrawal)}` : '—'}
                  </td>
                  <td className="px-4 py-4 text-text-secondary">
                    {isLive ? `${usdt(FACTS.withdrawalPlatformFee)} + network fee, quoted before you confirm` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="flex flex-col divide-y divide-border-subtle tablet:hidden">
            {rows.map(({ chain, live: isLive }) => (
              <li key={chain.id} data-network={chain.id} data-live={isLive} className="flex flex-col gap-2 p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-3">
                    <ChainMark chain={chain.id} size={28} />
                    <span className="text-label-m text-text-primary">{chain.name}</span>
                  </span>
                  <Availability live={isLive} />
                </div>
                {isLive ? (
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-body-s">
                    <dt className="text-text-tertiary">Token</dt><dd className="text-text-secondary">Test USDT</dd>
                    <dt className="text-text-tertiary">Confirmations</dt><dd className="text-text-secondary">{chain.confirmationsLabel}</dd>
                    <dt className="text-text-tertiary">Min deposit</dt><dd className="font-mono text-mono-s text-text-secondary">{formatUSDT(chain.minDeposit)}</dd>
                    <dt className="text-text-tertiary">Min withdrawal</dt><dd className="font-mono text-mono-s text-text-secondary">{formatUSDT(chain.minWithdrawal)}</dd>
                    <dt className="text-text-tertiary">Withdrawal fee</dt><dd className="text-text-secondary">{usdt(FACTS.withdrawalPlatformFee)} + network fee</dd>
                  </dl>
                ) : (
                  <p className="text-body-s text-text-secondary">Planned. Not available — no fees or times are stated.</p>
                )}
              </li>
            ))}
          </ul>
        </TableContainer>
      </PageSection>

      <PageSection id="which" title="Which network should I use?">
        <div className="grid gap-4 laptop:grid-cols-2">
          <FactCard title={`Use ${live[0]?.chain.testnet.name ?? FACTS.network}`} icon={<CircleCheck />}>
            <p>
              It is the only network where deposits are detected, entries are paid and withdrawals are sent. Global Pool
              rounds are mirrored on this chain when the pool contract is deployed (the Security Center shows whether it is).
            </p>
          </FactCard>
          <FactCard title="Before you send" icon={<TriangleAlert />} tone="warning">
            <BulletList
              items={[
                'Send only test USDT on the network shown next to your deposit address.',
                'Other tokens, look-alike “USDT” tokens, airdrops and NFTs are not credited.',
                'A deposit on another network is not credited automatically; contact support with the transaction hash — recovery is not guaranteed.',
                `New withdrawal addresses wait ${FACTS.addressCooldownHours} h before first use.`,
              ]}
            />
          </FactCard>
        </div>
        <BuildNote>
          Test USDT has no value and BNB Chain, Polygon, Ethereum and Solana are switched off in the server
          configuration. See the <Link href="/status" className="text-text-brand hover:underline">status page</Link> for
          the live connection.
        </BuildNote>
      </PageSection>
    </PublicPage>
  );
}

function Availability({ live }: { live: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-label-s whitespace-nowrap',
        live
          ? 'border-status-success/35 bg-status-success-tint text-text-success'
          : 'border-border-default bg-surface-raised text-text-secondary',
      )}
    >
      {live ? <CircleCheck aria-hidden className="size-4" /> : <CircleDashed aria-hidden className="size-4" />}
      {live ? 'Live (testnet)' : 'Planned'}
    </span>
  );
}

