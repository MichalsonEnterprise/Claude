'use client';

/**
 * ADM-B3 Contract addresses — the canonical read-only address book + the "propose change" flow. A proposal creates a
 * four-eyes request (reason + 2FA + a second admin of a different role); the address only changes through the normal
 * configuration path. Signer entries show the PUBLIC address derived from the deployed key slot — keys are never shown.
 */
import type { ChainAddressEntry, ChainAddressesResponse } from '@gp/shared/schemas';
import { Download, KeyRound, Lock, Plus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import * as React from 'react';

import {
  CopyHash,
  DataTable,
  PageStack,
  Panel,
  Pill,
  QueryView,
  type Column,
} from '@/components/admin-b/primitives';
import { Button } from '@/components/ui/button';
import { useChainAddresses } from '@/lib/api/admin-chain';

import { ChangeRequestCard, ProposeAddressDialog } from './change-requests';
import { VERIFICATION_LABEL, VERIFICATION_TONE, ageLabel, blockLabel } from './format';
import { ChainHeader, ExplorerLink, RpcLine, SourceNote, SrHeader, useNow } from './primitives';

/** Public addresses only → CSV text (label, type, network, address, slot). Pure, tested. */
export function addressBookCsv(
  entries: Pick<ChainAddressEntry, 'label' | 'type' | 'network' | 'address' | 'configKey'>[],
): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = entries.map((e) =>
    [e.label, e.type, e.network, e.address ?? '', e.configKey].map(esc).join(','),
  );
  return ['label,type,network,address,configuration slot', ...rows].join('\n');
}

function Verification({ e, now }: { e: ChainAddressEntry; now: number }) {
  const v = e.verification;
  return (
    <span className="flex flex-col items-start gap-1">
      <Pill tone={VERIFICATION_TONE[v.state]}>{VERIFICATION_LABEL[v.state]}</Pill>
      <span className="max-w-[260px] text-caption whitespace-normal text-text-tertiary">
        {v.checkedAt
          ? `${v.detail.replace(/\.$/, '')} · checked ${ageLabel(v.checkedAt, now)}`
          : v.detail}
      </span>
      {v.nativeBalance !== null ? (
        <span className="text-caption text-text-secondary">
          {v.nativeBalance} ETH{v.usdtBalance !== null ? ` · ${v.usdtBalance} test USDT` : ''} at
          block {blockLabel(v.block)}
        </span>
      ) : null}
    </span>
  );
}

function AddressTable({
  data,
  now,
  onPropose,
}: {
  data: ChainAddressesResponse;
  now: number;
  onPropose: (key: string) => void;
}) {
  const canPropose = data.you.canPropose;
  const columns: Column<ChainAddressEntry>[] = [
    {
      key: 'label',
      header: 'Label',
      cell: (e) => (
        <span className="flex min-w-[220px] max-w-[320px] flex-col gap-0.5 whitespace-normal py-2">
          <span className="text-label-m text-text-primary">{e.label}</span>
          <span className="text-caption text-text-tertiary">{e.description}</span>
          <span className="font-mono text-mono-s break-words text-text-tertiary">
            {e.configKey}
          </span>
        </span>
      ),
    },
    {
      key: 'type',
      header: 'Type',
      hideBelow: 'desktop',
      cell: (e) => (
        <Pill tone="neutral" icon={e.type === 'signer' ? KeyRound : undefined}>
          {e.type === 'signer'
            ? 'Signer address'
            : e.type === 'coordinator'
              ? 'Coordinator'
              : e.type === 'token'
                ? 'Token'
                : 'Contract'}
        </Pill>
      ),
    },
    {
      key: 'addr',
      header: 'Address',
      cell: (e) =>
        e.address ? (
          <span className="flex flex-col items-start">
            <CopyHash value={e.address} label={`${e.label} address`} />
            <ExplorerLink href={e.explorerUrl} label="Explorer" none="no public explorer" />
          </span>
        ) : (
          <span className="text-body-s text-text-tertiary">Not configured</span>
        ),
    },
    { key: 'ver', header: 'On-chain check', cell: (e) => <Verification e={e} now={now} /> },
    {
      key: 'act',
      header: <SrHeader>Actions</SrHeader>,
      align: 'right',
      cell: (e) =>
        e.pendingProposal ? (
          <Pill tone="warning">Change requested</Pill>
        ) : (
          <Button
            size="s"
            variant="ghost"
            disabled={!canPropose}
            onClick={() => onPropose(e.key)}
            aria-label={`Propose a change to ${e.label}`}
            className="max-tablet:min-h-11"
          >
            Propose change
          </Button>
        ),
    },
  ];
  return (
    <DataTable
      caption="Address book"
      columns={columns}
      rows={data.entries}
      rowKey={(e) => e.key}
      density="comfortable"
      mobileVariant="cards"
      mobileCard={(e) => (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-0.5">
            <span className="text-label-m text-text-primary">{e.label}</span>
            <span className="text-caption text-text-tertiary">{e.description}</span>
          </div>
          {e.address ? (
            <CopyHash value={e.address} label={`${e.label} address`} />
          ) : (
            <span className="text-body-s text-text-tertiary">Not configured</span>
          )}
          <Verification e={e} now={now} />
          <span className="font-mono text-mono-s break-words text-text-tertiary">
            {e.configKey}
          </span>
          {e.pendingProposal ? (
            <Pill tone="warning">Change requested</Pill>
          ) : (
            <Button
              size="s"
              variant="secondary"
              disabled={!canPropose}
              onClick={(ev) => {
                ev.stopPropagation();
                onPropose(e.key);
              }}
              className="w-fit max-tablet:min-h-11"
            >
              Propose change
            </Button>
          )}
        </div>
      )}
    />
  );
}

export function AddressesPage() {
  const q = useChainAddresses();
  const now = useNow();
  const params = useSearchParams();
  const [open, setOpen] = React.useState(false);
  const [initial, setInitial] = React.useState<string | undefined>();
  React.useEffect(() => {
    if (params.get('propose') === '1') setOpen(true);
  }, [params]);

  const download = (data: ChainAddressesResponse) => {
    const blob = new Blob([addressBookCsv(data.entries)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'global-pool-address-book.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <PageStack>
      <ChainHeader
        title="Contract addresses"
        crumb="Contract addresses"
        description="The canonical address book of the contracts, the test token and the signer addresses the platform uses — public addresses only, shown read-only. An address changes only through a signed change request (a second admin of a different role) and then through the normal configuration path; this console never edits it and never shows a key."
        actions={
          <>
            <Button
              variant="secondary"
              size="s"
              className="max-tablet:min-h-11"
              leadingIcon={<Download aria-hidden />}
              disabled={!q.data}
              onClick={() => q.data && download(q.data)}
            >
              Export address book
            </Button>
            <Button
              size="s"
              className="max-tablet:min-h-11"
              leadingIcon={<Plus aria-hidden />}
              disabled={!q.data?.you.canPropose}
              onClick={() => {
                setInitial(undefined);
                setOpen(true);
              }}
            >
              Propose address change
            </Button>
          </>
        }
      />
      <QueryView query={q}>
        {(data) => {
          const pending = data.proposals.filter((p) => p.status === 'pending');
          const past = data.proposals.filter((p) => p.status !== 'pending');
          return (
            <>
              {!data.you.canPropose ? (
                <p className="flex items-start gap-2 rounded-md border border-border-subtle bg-surface-default p-3 text-body-s text-text-secondary">
                  <Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
                  Your role can read the address book but can’t propose or decide changes. Only
                  Super Admin, Finance and Compliance take part in change requests.
                </p>
              ) : null}
              <Panel
                title="Address book"
                demo={data.isDemo}
                description={`${data.verifiedCount} of ${data.checkedCount} configured addresses verified on-chain · checks are cached for 30 s and read at a single block.`}
                flush
                mobileBare
              >
                <div className="px-4 pb-3 tablet:px-5 max-tablet:px-0">
                  <RpcLine rpc={data.rpc} now={now} />
                </div>
                <AddressTable
                  data={data}
                  now={now}
                  onPropose={(key) => {
                    setInitial(key);
                    setOpen(true);
                  }}
                />
              </Panel>

              <div className="grid gap-4 laptop:grid-cols-[minmax(0,1fr)_380px]">
                <section aria-label="Change requests" className="flex min-w-0 flex-col gap-3">
                  <h2 className="text-h5 text-text-primary">Change requests</h2>
                  {data.proposals.length === 0 ? (
                    <p className="rounded-lg border border-border-subtle bg-surface-default p-4 text-body-s text-text-tertiary">
                      No change has been requested. Proposals you send appear here and in the
                      Approvals inbox.
                    </p>
                  ) : (
                    [...pending, ...past].map((p) => <ChangeRequestCard key={p.id} row={p} />)
                  )}
                </section>
                <Panel title="How a change happens" description="Four-eyes · never a direct edit">
                  <ol className="flex list-decimal flex-col gap-2 pl-5 text-body-s text-text-secondary">
                    <li>
                      An admin proposes the new{' '}
                      <strong className="text-text-primary">public</strong> address with a written
                      reason and a fresh 2FA code.
                    </li>
                    <li>
                      A different admin holding a different role ({data.rules.roles.join(' · ')})
                      approves or declines with their own reason and 2FA code, within{' '}
                      {data.rules.ttlHours} h.
                    </li>
                    <li>{data.rules.takesEffect}</li>
                    <li>Every step is written to the hash-chained audit log.</li>
                  </ol>
                  <SourceNote className="mt-3" icon={KeyRound}>
                    Signer entries show the address derived from the key slot the deployment holds.
                    Keys are never displayed, entered or exported here.
                  </SourceNote>
                </Panel>
              </div>

              <ProposeAddressDialog
                open={open}
                onOpenChange={setOpen}
                entries={data.entries}
                initialKey={initial}
              />
            </>
          );
        }}
      </QueryView>
    </PageStack>
  );
}
