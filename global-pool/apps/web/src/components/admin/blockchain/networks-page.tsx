'use client';

/** ADM-B1 Supported networks — what is configured, what is live, and the RPC state of the live one. */
import type { ChainKey } from '@gp/shared/chains';
import type { ChainNetworksResponse, ChainNetworkRow } from '@gp/shared/schemas-lite';
import { AlertTriangle, History, Info, ShieldCheck } from 'lucide-react';
import Link from 'next/link';

import {
  DataTable,
  KeyValues,
  PageStack,
  Panel,
  Pill,
  QueryView,
  type Column,
} from '@/components/admin-b/primitives';
import { ChainMark } from '@/components/brand/chain-mark';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { useChainNetworks } from '@/lib/api/admin-chain';

import { MODE_LABEL, MODE_TONE, groupDigits, testUsdt } from './format';
import { ChainHeader, ExplorerLink, RpcLine, RpcPill, SourceNote, useNow } from './primitives';
import { ChangeRequestSummary } from './change-requests';

function NetworkCell({ n }: { n: ChainNetworkRow }) {
  return (
    <span className="flex items-center gap-2.5">
      <ChainMark chain={n.key as ChainKey} size={28} label="" />
      <span className="flex min-w-0 flex-col">
        <span className="text-label-m text-text-primary">{n.name}</span>
        <span className="text-caption text-text-tertiary">
          {n.testnetName}
          {n.chainId ? ` · chain ${n.chainId}` : ''}
        </span>
      </span>
    </span>
  );
}

function ModeCell({ mode, note }: { mode: ChainNetworkRow['depositMode']; note: string }) {
  return (
    <span className="flex flex-col items-start gap-1">
      <Pill tone={MODE_TONE[mode]}>{MODE_LABEL[mode]}</Pill>
      <span className="max-w-[200px] text-caption whitespace-normal text-text-tertiary">
        {note}
      </span>
    </span>
  );
}

function NetworksTable({ data }: { data: ChainNetworksResponse }) {
  const columns: Column<ChainNetworkRow>[] = [
    { key: 'net', header: 'Network', cell: (n) => <NetworkCell n={n} /> },
    {
      key: 'token',
      header: 'Token',
      hideBelow: 'laptop',
      cell: (n) => (
        <span className="flex flex-col gap-0.5 whitespace-normal">
          <span className="text-body-s text-text-primary">{n.usdtStandard}</span>
          <span className="text-caption text-text-tertiary">
            {n.tokenLabel} ·{' '}
            {n.tokenAddress ? (
              <span className="font-mono text-mono-s">{`${n.tokenAddress.slice(0, 8)}…${n.tokenAddress.slice(-6)}`}</span>
            ) : n.status === 'live' ? (
              'address not configured'
            ) : (
              'not configured'
            )}
          </span>
        </span>
      ),
    },
    {
      key: 'dep',
      header: 'Deposits',
      cell: (n) => <ModeCell mode={n.depositMode} note={n.depositNote} />,
    },
    {
      key: 'wd',
      header: 'Withdrawals',
      hideBelow: 'laptop',
      cell: (n) => <ModeCell mode={n.withdrawalMode} note={n.withdrawalNote} />,
    },
    {
      key: 'conf',
      header: 'Confirmations',
      align: 'right',
      className: 'whitespace-normal',
      cell: (n) => (
        <span className="flex flex-col items-end text-body-s">
          <span className="text-text-primary">{n.confirmationsLabel} to credit</span>
          {n.withdrawalConfirmations ? (
            <span className="text-caption text-text-tertiary">
              {n.withdrawalConfirmations} to settle a withdrawal
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'fee',
      header: 'Typical fee',
      align: 'right',
      hideBelow: 'desktop',
      cell: (n) => (
        <span className="flex flex-col items-end">
          <span className="text-body-s text-text-primary">{n.typicalNetworkFee} test USDT</span>
          <span className="text-caption text-text-tertiary">estimate</span>
        </span>
      ),
    },
    {
      key: 'rpc',
      header: 'RPC',
      className: 'whitespace-normal',
      cell: (n) => (
        <span className="flex flex-col items-start gap-1">
          <RpcPill status={n.health} />
          {n.rpc?.headBlock ? (
            <span className="text-caption text-text-tertiary">
              head {groupDigits(n.rpc.headBlock)}
            </span>
          ) : null}
        </span>
      ),
    },
  ];
  return (
    <DataTable
      caption="Supported networks and their configuration"
      columns={columns}
      rows={data.networks}
      rowKey={(n) => n.key}
      mobileVariant="cards"
      mobileCard={(n) => (
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <NetworkCell n={n} />
            <RpcPill status={n.health} />
          </div>
          <KeyValues
            items={[
              { k: 'Deposits', v: MODE_LABEL[n.depositMode] },
              { k: 'Withdrawals', v: MODE_LABEL[n.withdrawalMode] },
              { k: 'Confirmations', v: `${n.confirmationsLabel} to credit` },
              { k: 'Token', v: n.usdtStandard },
            ]}
          />
          {n.status === 'live' ? (
            <p className="text-caption text-text-tertiary">
              {n.depositNote} {n.withdrawalNote}
            </p>
          ) : null}
        </div>
      )}
    />
  );
}

export function NetworksPage() {
  const q = useChainNetworks();
  const now = useNow();
  return (
    <PageStack>
      <ChainHeader
        title="Supported networks"
        description="Networks and token standards the platform knows about. Arbitrum Sepolia (testnet) is the only live network in this build; BNB Chain, Polygon, Ethereum and Solana stay configured as “coming soon”. Network settings are deployment configuration, shown read-only — a change needs a reason, 2FA and a second admin, and takes effect only through the normal configuration path."
        actions={
          <>
            <Button
              asChild
              variant="secondary"
              size="s"
              className="max-tablet:min-h-11"
              leadingIcon={<History aria-hidden />}
            >
              <Link href="/admin/audit">Config history (audit)</Link>
            </Button>
            <Button asChild size="s" className="max-tablet:min-h-11">
              <Link href="/admin/blockchain/addresses">Propose an address change</Link>
            </Button>
          </>
        }
      />
      <QueryView query={q}>
        {(data) => {
          const live = data.networks.find((n) => n.status === 'live');
          const rpc = live?.rpc ?? null;
          return (
            <>
              {rpc && rpc.status !== 'operational' ? (
                <div
                  role="status"
                  className="flex items-start gap-3 rounded-lg border border-border-subtle bg-status-warning-tint p-4 text-body-s text-text-primary"
                >
                  <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-text-warning" />
                  <span>
                    <strong className="text-text-warning">
                      {rpc.status === 'not_configured'
                        ? 'No RPC configured. '
                        : `${live?.testnetName} is ${rpc.status}. `}
                    </strong>
                    {rpc.summary}
                  </span>
                </div>
              ) : null}

              <Panel
                title="Live status"
                demo={data.isDemo}
                description="Measured by this API’s own RPC probe when you opened the page (public status uses the same probe)."
                actions={
                  <span className="flex flex-wrap items-center gap-2">
                    {data.networks.map((n) => (
                      <span
                        key={n.key}
                        className="inline-flex items-center gap-1.5 text-label-s text-text-secondary"
                      >
                        <ChainMark chain={n.key as ChainKey} size={16} label="" />
                        {n.name}
                        <RpcPill status={n.health} />
                      </span>
                    ))}
                  </span>
                }
              >
                {rpc ? <RpcLine rpc={rpc} now={now} /> : null}
              </Panel>

              <Panel
                title="Network configuration"
                demo={data.isDemo}
                description={`Chain id ${data.environment.evmChainId}${data.environment.localDevnet ? ' (local devnet)' : ''} · testnets only · REAL_MONEY_ENABLED is false and cannot be switched on from here.`}
                flush
                mobileBare
              >
                <NetworksTable data={data} />
                <p className="border-t border-border-subtle px-4 py-3 text-caption text-text-tertiary tablet:px-5">
                  “Coming soon” networks are configured but disabled in this build (owner decision:
                  the MVP runs on Arbitrum Sepolia only). They have no RPC, no watcher and no
                  measurements here.
                </p>
              </Panel>

              <div className="grid gap-4 laptop:grid-cols-2">
                <Panel
                  title="Limits & safeguards"
                  icon={ShieldCheck}
                  description="All networks · from the shared platform limits"
                >
                  <KeyValues items={data.limits.map((l) => ({ k: testUsdt(l.label), v: testUsdt(l.value) }))} />
                  <ul className="mt-3 flex flex-col gap-1.5">
                    {data.flags.map((f) => (
                      <li
                        key={f.key}
                        className="flex items-center justify-between gap-3 text-body-s"
                      >
                        <span className="text-text-tertiary">
                          {f.label} switch <span className="font-mono text-mono-s">{f.key}</span>
                        </span>
                        <Pill tone={f.enabled ? 'success' : 'warning'}>
                          {f.enabled ? 'On' : 'Paused'}
                        </Pill>
                      </li>
                    ))}
                  </ul>
                </Panel>
                <Panel
                  title="Change requests"
                  icon={Info}
                  description="Address proposals (four-eyes). Approving records the decision only."
                  actions={<DemoBadge size="xs" />}
                >
                  <ChangeRequestSummary
                    rows={data.recentChanges}
                    empty="No address change has been requested."
                  />
                  <SourceNote className="mt-3">{data.configurationNote}</SourceNote>
                </Panel>
              </div>
              <ExplorerFooter data={data} />
            </>
          );
        }}
      </QueryView>
    </PageStack>
  );
}

function ExplorerFooter({ data }: { data: ChainNetworksResponse }) {
  const live = data.networks.find((n) => n.status === 'live');
  if (!live) return null;
  return (
    <p className="flex flex-wrap items-center gap-2 text-caption text-text-tertiary">
      Block explorer:
      <ExplorerLink
        href={data.environment.localDevnet ? null : live.explorerUrl}
        label={live.explorerUrl.replace('https://', '')}
        none="none (local devnet)"
      />
    </p>
  );
}
