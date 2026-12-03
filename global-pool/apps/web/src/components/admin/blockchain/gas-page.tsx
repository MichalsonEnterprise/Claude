'use client';

/**
 * ADM-B8 Gas statistics — gas used by the transactions the platform signed (withdrawals from the hot wallet, round
 * mirroring), read from the receipts it recorded, and the network fees charged to players (from the withdrawal ledger).
 * The price actually paid per gas is not stored, so native-token costs are shown as an UPPER BOUND (gas used × the signed
 * fee cap); nothing is converted to USDT because there is no price feed.
 */
import type { ChainGasPurposeRow, ChainGasResponse } from '@gp/shared/schemas-lite';
import { BarChart3, Info } from 'lucide-react';
import * as React from 'react';

import {
  ChartTwinTable,
  DataTable,
  FilterChips,
  KeyValues,
  KpiGrid,
  KpiTile,
  MoneyText,
  PageStack,
  Panel,
  QueryView,
  count,
  type Column,
} from '@/components/admin-b/primitives';
import { EmptyState } from '@/components/ui/empty-state';
import { useChainGas } from '@/lib/api/admin-chain';

import { groupDigits, plural, testNative } from './format';
import { ChainHeader, SourceNote } from './primitives';

type Days = '7' | '14' | '30';

const dayLabel = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`;
};

export function DailyChart({ daily }: { daily: ChainGasResponse['daily'] }) {
  const max = Math.max(1, ...daily.map((d) => d.txCount));
  const total = daily.reduce((a, d) => a + d.txCount, 0);
  return (
    <figure className="flex flex-col gap-3">
      <ul className="flex flex-wrap gap-4 text-label-s text-text-secondary" aria-label="Legend">
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-xs bg-brand" /> Withdrawals (hot wallet)
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-xs bg-status-info" /> Round mirroring
        </li>
      </ul>
      <div
        role="img"
        aria-label={`Transactions with a recorded receipt per day: ${total} in total over ${daily.length} days`}
        className="flex h-40 items-end gap-1"
      >
        {daily.map((d) => (
          <div
            key={d.date}
            className="group relative flex h-full min-w-0 flex-1 flex-col justify-end"
            title={`${dayLabel(d.date)} · ${d.txCount} (${d.withdrawal} withdrawals, ${d.roundOp} round steps)`}
          >
            <span
              className="block w-full bg-status-info"
              style={{ height: `${(d.roundOp / max) * 100}%` }}
            />
            <span
              className="block w-full rounded-t-xs bg-brand"
              style={{ height: `${(d.withdrawal / max) * 100}%` }}
            />
            {d.txCount === 0 ? <span className="block h-px w-full bg-border-subtle" /> : null}
          </div>
        ))}
      </div>
      <div
        aria-hidden
        className="flex justify-between border-t border-border-default pt-1 text-caption text-text-tertiary"
      >
        <span>{dayLabel(daily[0]?.date ?? '')}</span>
        <span>{dayLabel(daily.at(-1)?.date ?? '')}</span>
      </div>
      <ChartTwinTable
        testId="gas-daily-table"
        caption="Signed transactions with a recorded receipt per UTC day — one row per day"
        columns={['Day (UTC)', 'Transactions', 'Withdrawals (hot wallet)', 'Round mirroring']}
        rows={daily.map((d) => [d.date, d.txCount, d.withdrawal, d.roundOp])}
      />
      <figcaption className="text-caption text-text-tertiary">
        Number of signed transactions with a recorded receipt per UTC day. Peak {max} per day.
      </figcaption>
    </figure>
  );
}

function PurposeTable({ rows, symbol }: { rows: ChainGasPurposeRow[]; symbol: string }) {
  const columns: Column<ChainGasPurposeRow>[] = [
    {
      key: 'label',
      header: 'Operation',
      cell: (r) => <span className="text-text-primary">{r.label}</span>,
    },
    { key: 'n', header: 'Transactions', align: 'right', cell: (r) => count(r.txCount) },
    {
      key: 'gas',
      header: 'Gas used',
      align: 'right',
      hideBelow: 'laptop',
      cell: (r) => groupDigits(r.gasUsedTotal),
    },
    { key: 'avg', header: 'Avg. gas / tx', align: 'right', cell: (r) => groupDigits(r.gasUsedAvg) },
    {
      key: 'cap',
      header: 'Avg. fee cap',
      align: 'right',
      hideBelow: 'laptop',
      cell: (r) => `${r.feeCapAvgGwei} gwei`,
    },
    {
      key: 'fee',
      header: `Fee upper bound (${symbol})`,
      align: 'right',
      cell: (r) => r.nativeFeeUpperBound,
    },
  ];
  return (
    <DataTable
      caption="Gas by operation"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.key}
      mobileCard={(r) => (
        <div className="flex flex-col gap-1">
          <span className="text-body-s-strong text-text-primary">{r.label}</span>
          <KeyValues
            items={[
              { k: 'Transactions', v: count(r.txCount) },
              { k: 'Avg. gas / tx', v: groupDigits(r.gasUsedAvg) },
              { k: `Fee upper bound (${symbol})`, v: r.nativeFeeUpperBound },
            ]}
          />
        </div>
      )}
      empty={
        <EmptyState
          type="no-data"
          title="No receipt recorded in this period"
          description="Gas statistics need transactions this platform signed and saw mined (withdrawals from the hot wallet, round mirroring). None were recorded in this environment and period."
        />
      }
    />
  );
}

export function GasPage() {
  const [days, setDays] = React.useState<Days>('14');
  const q = useChainGas(Number(days));
  return (
    <PageStack>
      <ChainHeader
        title="Gas statistics"
        crumb="Gas statistics"
        description="Gas used by the transactions the platform signed, read from the receipts it recorded, plus the network fees charged to players on withdrawals. Native-token costs are upper bounds (the price actually paid per gas is not stored) and nothing is converted to USDT — there is no price feed."
      />
      <FilterChips<Days>
        label="Period"
        value={days}
        onChange={setDays}
        options={[
          { value: '7', label: 'Last 7 days' },
          { value: '14', label: 'Last 14 days' },
          { value: '30', label: 'Last 30 days' },
        ]}
      />
      <QueryView query={q}>
        {(data) => (
          <>
            <KpiGrid className="grid-cols-1 min-[480px]:grid-cols-2">
              <KpiTile
                label="Gas used"
                value={groupDigits(data.totals.gasUsedTotal)}
                unit="gas"
                sub={`${count(data.totals.txCount)} transactions · avg ${groupDigits(data.totals.gasUsedAvg)} gas each${data.totals.reverted ? ` · ${data.totals.reverted} reverted` : ''}`}
                demo={data.isDemo}
              />
              <KpiTile
                label={`Fee upper bound (${testNative(data.nativeSymbol)})`}
                value={data.totals.nativeFeeUpperBound}
                unit={testNative(data.nativeSymbol)}
                sub="Gas used × the fee cap that was signed — not the price paid"
              />
              <KpiTile
                label="VRF draws"
                value={String(data.vrf.draws)}
                sub={
                  data.vrf.requestGasAvg
                    ? `Request gas avg ${groupDigits(data.vrf.requestGasAvg)} · callback limit ${groupDigits(String(data.vrf.callbackGasLimit))}`
                    : `Callback gas limit ${groupDigits(String(data.vrf.callbackGasLimit))}`
                }
              />
              <KpiTile
                label="Charged to players"
                value={<MoneyText value={data.players.networkFeesCharged} unit={false} />}
                unit="test USDT"
                sub={`${plural(data.players.withdrawals, 'withdrawal')} · platform withdrawal fee ${data.players.platformWithdrawalFees} test USDT`}
                demo={data.isDemo}
              />
            </KpiGrid>
            {data.totals.pendingOrUnknown > 0 ? (
              <SourceNote icon={Info}>
                {data.totals.pendingOrUnknown} transaction
                {data.totals.pendingOrUnknown === 1 ? '' : 's'} in this period ha
                {data.totals.pendingOrUnknown === 1 ? 's' : 've'} no mined receipt yet and{' '}
                {data.totals.pendingOrUnknown === 1 ? 'is' : 'are'} not counted.
              </SourceNote>
            ) : null}
            <Panel
              title="Transactions per day"
              icon={BarChart3}
              description={`${dayLabel(data.from.slice(0, 10))} – ${dayLabel(data.to.slice(0, 10))} · UTC`}
            >
              <DailyChart daily={data.daily} />
            </Panel>
            <Panel
              title="By operation"
              description={`${data.network.name} · typical estimate shown to players ${data.network.typicalNetworkFee} test USDT per withdrawal`}
              flush
              mobileBare
            >
              <PurposeTable rows={data.purposes} symbol={testNative(data.nativeSymbol)} />
            </Panel>
            {data.steps.length > 0 ? (
              <Panel title="Round mirroring steps" description="Average gas of each contract call">
                <KeyValues
                  items={data.steps.map((s) => ({
                    k: `${s.label} · ${s.txCount} tx`,
                    v: `${groupDigits(s.gasUsedAvg)} gas`,
                  }))}
                />
              </Panel>
            ) : null}
            <SourceNote>{data.note}</SourceNote>
            <SourceNote>
              Players always see the network fee and the amount they will receive before they
              confirm a withdrawal. Fees paid for round mirroring are an operating cost and never
              come out of the prize pool.
            </SourceNote>
          </>
        )}
      </QueryView>
    </PageStack>
  );
}
