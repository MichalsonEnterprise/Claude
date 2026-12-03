'use client';

/** ADM-B2 Smart contracts — GlobalPoolRounds status, ABI facts, VRF v2.5 settings (read-only). */
import type {
  ChainContractCard,
  ChainContractsResponse,
  ChainFunctionRow,
  ChainVrfSetting,
} from '@gp/shared/schemas-lite';
import { CircleCheck, FileCode2, PauseCircle, ShieldAlert, Waves } from 'lucide-react';
import Link from 'next/link';

import {
  CopyHash,
  DataTable,
  ImmutablePanel,
  KeyValues,
  PageStack,
  Panel,
  Pill,
  QueryView,
  type Column,
  type Tone,
} from '@/components/admin-b/primitives';
import { Button } from '@/components/ui/button';
import { useChainContracts } from '@/lib/api/admin-chain';

import { ageLabel, blockLabel, shortHex } from './format';
import { ChainHeader, ExplorerLink, MonoWrap, SourceNote, useNow } from './primitives';

const DEPLOY_TONE: Record<ChainContractCard['deployment'], Tone> = {
  not_deployed: 'neutral',
  configured: 'success',
  unreachable: 'warning',
  wrong_chain: 'danger',
  no_code: 'danger',
};

const CONSOLE_TONE: Record<ChainFunctionRow['console'], Tone> = {
  request: 'warning',
  automatic: 'success',
  not_callable: 'neutral',
  player_only: 'neutral',
  not_in_console: 'neutral',
  does_not_exist: 'danger',
};

function Flag({ label, on, good }: { label: string; on: boolean; good: boolean }) {
  return (
    <Pill tone={on === good ? 'success' : 'warning'}>
      {label}: {on ? 'yes' : 'no'}
    </Pill>
  );
}

function ContractCard({ c, now }: { c: ChainContractCard; now: number }) {
  const o = c.onchain;
  return (
    <Panel
      title={
        <span className="inline-flex flex-wrap items-center gap-2">
          {c.name}
          <span className="font-mono text-mono-s text-text-tertiary">v{c.version}</span>
          <Pill tone="warning" icon={ShieldAlert}>
            UNAUDITED
          </Pill>
        </span>
      }
      icon={FileCode2}
      description={c.summary}
      actions={<Pill tone={DEPLOY_TONE[c.deployment]}>{c.deploymentLabel}</Pill>}
    >
      <div className="grid gap-5 laptop:grid-cols-2">
        <div className="flex flex-col gap-3">
          <KeyValues
            items={[
              {
                k: 'Address',
                v: c.address ? (
                  <CopyHash value={c.address} label="contract address" />
                ) : (
                  'Not configured (POOL_CONTRACT_ADDRESS)'
                ),
              },
              { k: 'Chain id', v: String(c.chainId) },
              {
                k: 'Round mirroring',
                v: c.mirror.enabled
                  ? 'On (POOL_ONCHAIN_MIRROR)'
                  : 'Off — rounds are not mirrored on-chain here',
              },
              {
                k: 'Randomness provider',
                v:
                  c.mirror.randomnessProvider === 'chainlink'
                    ? 'Chainlink VRF v2.5'
                    : 'DEV mock (not verifiable on-chain)',
              },
              {
                k: 'Last recorded step',
                v: c.lastEvent
                  ? `${c.lastEvent.name}${c.lastEvent.roundNumber ? ` · round #${c.lastEvent.roundNumber}` : ''} · ${ageLabel(c.lastEvent.at, now)}`
                  : 'None recorded',
              },
            ]}
          />
          <ExplorerLink
            href={c.explorerUrl}
            none={c.address ? 'No public explorer (local devnet)' : 'Nothing to open'}
          />
        </div>
        <div className="flex flex-col gap-3">
          {o ? (
            <>
              <div className="flex flex-wrap gap-2">
                <Flag label="Paused" on={o.paused} good={false} />
                <Flag label="Coordinator locked" on={o.coordinatorLocked} good />
                <Flag label="Coordinator pinned" on={o.coordinatorPinned} good />
              </div>
              <KeyValues
                items={[
                  {
                    k: 'Owner',
                    v: o.owner ? <CopyHash value={o.owner} label="owner address" /> : '—',
                  },
                  { k: 'Read at block', v: blockLabel(o.block) },
                  { k: 'Read', v: ageLabel(o.readAt, now) },
                ]}
              />
              <SourceNote>
                Read from the contract through the RPC (block {blockLabel(o.block)}). The platform
                does not store these values — they are the chain’s.
              </SourceNote>
            </>
          ) : c.deployment === 'not_deployed' ? (
            <div className="rounded-md border border-dashed border-border-default bg-bg-secondary p-4 text-body-s text-text-secondary">
              <p className="text-body-s-strong text-text-primary">
                Not deployed on a public testnet in this build
              </p>
              <p className="mt-1">
                No contract address is configured, so no contract state exists to read. Round
                mirroring has only been proven on a local devnet. The contract is unaudited; a
                testnet deployment and an audit come before any other network.
              </p>
            </div>
          ) : (
            <div className="rounded-md bg-status-warning-tint p-4 text-body-s text-text-primary">
              {c.onchainNote ?? 'The contract state could not be read.'}
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}

function VrfTable({ data }: { data: ChainContractsResponse }) {
  const columns: Column<ChainVrfSetting>[] = [
    {
      key: 'label',
      header: 'Setting',
      cell: (s) => <span className="text-body-s text-text-primary">{s.label}</span>,
    },
    {
      key: 'cfg',
      header: 'Configured',
      cell: (s) => (
        <span className="font-mono text-mono-s">
          {s.configured ? shortHex(s.configured, 10, 8) : 'not set'}
        </span>
      ),
    },
    {
      key: 'chain',
      header: 'On-chain',
      cell: (s) => (
        <span className="font-mono text-mono-s">
          {s.onchain ? shortHex(s.onchain, 10, 8) : '—'}
        </span>
      ),
    },
    {
      key: 'match',
      header: 'Match',
      cell: (s) =>
        s.matches === null ? (
          <span className="text-caption text-text-tertiary">not comparable</span>
        ) : s.matches ? (
          <Pill tone="success" icon={CircleCheck}>
            Matches
          </Pill>
        ) : (
          <Pill tone="danger">Differs</Pill>
        ),
    },
    {
      key: 'note',
      header: 'Note',
      hideBelow: 'laptop',
      cell: (s) => (
        <span className="block max-w-[320px] text-caption whitespace-normal text-text-tertiary">
          {s.note ?? ''}
        </span>
      ),
    },
  ];
  return (
    <DataTable
      caption="VRF v2.5 settings (read-only)"
      columns={columns}
      rows={data.vrf.settings}
      rowKey={(s) => s.key}
      mobileCard={(s) => (
        <div className="flex flex-col gap-1">
          <span className="text-body-s-strong text-text-primary">{s.label}</span>
          <span className="font-mono text-mono-s break-all text-text-secondary">
            {s.configured ?? 'not set'}
          </span>
          {s.onchain ? (
            <span className="font-mono text-mono-s break-all text-text-tertiary">
              on-chain: {s.onchain}
            </span>
          ) : null}
          {s.note ? <span className="text-caption text-text-tertiary">{s.note}</span> : null}
        </div>
      )}
    />
  );
}

function FunctionsTable({ rows }: { rows: ChainFunctionRow[] }) {
  const columns: Column<ChainFunctionRow>[] = [
    {
      key: 'fn',
      header: 'Function',
      cell: (r) => <span className="font-mono text-mono-s text-text-primary">{r.fn}</span>,
    },
    {
      key: 'who',
      header: 'Who can call it',
      cell: (r) => (
        <span className="block max-w-[300px] whitespace-normal text-text-secondary">{r.who}</span>
      ),
    },
    {
      key: 'appr',
      header: 'Approval',
      hideBelow: 'laptop',
      cell: (r) => (
        <span className="block max-w-[360px] whitespace-normal text-caption text-text-tertiary">
          {r.approval}
        </span>
      ),
    },
    {
      key: 'console',
      header: 'From this console',
      cell: (r) => <Pill tone={CONSOLE_TONE[r.console]}>{r.consoleLabel}</Pill>,
    },
  ];
  return (
    <DataTable
      caption="What the console can and cannot do with each contract function"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.fn}
      mobileCard={(r) => (
        <div className="flex flex-col gap-1.5">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-mono-s text-text-primary break-all">{r.fn}</span>
            <Pill tone={CONSOLE_TONE[r.console]}>{r.consoleLabel}</Pill>
          </span>
          <span className="text-body-s text-text-secondary">{r.who}</span>
          <span className="text-caption text-text-tertiary">{r.approval}</span>
        </div>
      )}
    />
  );
}

export function ContractsPage() {
  const q = useChainContracts();
  const now = useNow();
  return (
    <PageStack>
      <ChainHeader
        title="Smart contracts"
        description="The on-chain registry that makes every Global Pool draw verifiable. It holds no funds. From here you can only request a pause of NEW entries (four-eyes) — nobody can change a draw result, pick a winner or move pool funds."
        actions={
          <Button
            asChild
            variant="danger"
            size="s"
            className="max-tablet:min-h-11"
            leadingIcon={<PauseCircle aria-hidden />}
          >
            <Link href="/admin/pool/policy">Request pause of new entries</Link>
          </Button>
        }
      />
      <QueryView query={q}>
        {(data) => (
          <>
            {data.contracts.map((c) => (
              <ContractCard key={c.key} c={c} now={now} />
            ))}
            <p className="rounded-md border border-border-subtle bg-surface-default p-3 text-body-s text-text-secondary">
              <strong className="text-text-primary">One contract, no treasury.</strong> Under the
              hybrid-custody model there is no treasury, timelock or separate VRF-consumer contract:
              the Chainlink consumer is part of GlobalPoolRounds, and player balances live in the
              platform ledger. This page lists only what exists.
            </p>

            <Panel
              title="ABI and version"
              icon={FileCode2}
              description="What this API build was compiled against (@gp/contracts)."
            >
              <KeyValues
                columns={2}
                items={[
                  { k: 'Package', v: `${data.abi.package} v${data.abi.version}` },
                  {
                    k: 'Functions · events · errors',
                    v: `${data.abi.functions} · ${data.abi.events} · ${data.abi.errors}`,
                  },
                  { k: 'ABI sha-256', v: <MonoWrap value={data.abi.sha256} />, mono: true },
                  { k: 'Chain', v: `${data.chain.name} (${data.chain.chainId})` },
                ]}
              />
            </Panel>

            <Panel
              title="Randomness · Chainlink VRF v2.5"
              icon={Waves}
              description={data.vrf.version}
              actions={
                <Pill tone={data.vrf.provider === 'chainlink' ? 'success' : 'info'}>
                  {data.vrf.provider === 'chainlink' ? 'Chainlink' : 'DEV mock provider'}
                </Pill>
              }
              flush
              mobileBare
            >
              <div className="px-4 pb-3 tablet:px-5 max-tablet:px-0">
                <SourceNote>{data.vrf.note}</SourceNote>
              </div>
              <VrfTable data={data} />
            </Panel>

            <Panel
              title="What the console can and cannot do"
              description="Source: the contract ABI shipped in this build. Every row is checked against the ABI by a test."
              flush
              mobileBare
            >
              <FunctionsTable rows={data.functions} />
            </Panel>

            <div className="grid gap-4 laptop:grid-cols-2">
              <ImmutablePanel
                cannot={data.cannot}
                allowed="Allowed, audited and four-eyes: request a pause of NEW entries (circuit breaker); the contract’s own refunds of cancelled rounds."
              />
              <Panel
                title="Circuit breaker · new entries"
                icon={PauseCircle}
                actions={
                  <Pill tone={data.breaker.entriesEnabled ? 'success' : 'danger'}>
                    {data.breaker.entriesEnabled ? 'New entries open' : 'New entries paused'}
                  </Pill>
                }
              >
                <p className="text-body-s text-text-secondary">
                  Pausing stops NEW entries only. The draw, settlement, refunds, prize claims and
                  withdrawals follow the round rules and are not affected. The request needs a
                  reason, 2FA and a second approver of a different role.
                </p>
                <Button
                  asChild
                  variant="secondary"
                  size="s"
                  className="mt-3 w-fit max-tablet:min-h-11"
                >
                  <Link href={data.breaker.decideAt}>Open policy &amp; breaker</Link>
                </Button>
              </Panel>
            </div>
          </>
        )}
      </QueryView>
    </PageStack>
  );
}
