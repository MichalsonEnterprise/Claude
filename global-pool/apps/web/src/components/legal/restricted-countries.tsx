'use client';

import { formatDateUTC } from '@gp/shared/format';
import { CircleCheck, CircleX, Globe2 } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { byWithdrawals, useWithdrawalsState, type WithdrawalsState } from '@/components/compliance/withdrawals-state';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { SearchInput } from '@/components/ui/search-input';
import { LoadingLabel, Skeleton } from '@/components/ui/skeleton';
import { useRestrictedCountries, type RestrictedCountriesView, type RestrictedCountry } from '@/lib/api/public-status';

import { RegionCheck } from './region-check';

/** Case- and accent-insensitive filter on name or ISO code (pure, unit-tested). */
export function filterCountries(list: readonly RestrictedCountry[], query: string): RestrictedCountry[] {
  const q = query
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();
  if (!q) return [...list];
  return list.filter((c) => {
    const name = c.name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();
    return name.includes(q) || c.code.toLowerCase() === q || c.code.toLowerCase().startsWith(q);
  });
}

const STILL_AVAILABLE: Record<string, string> = {
  sign_in: 'Sign in and see your balance and history',
  history: 'See your history and statements',
  responsible_gaming: 'Use the responsible-gaming tools',
  support: 'Contact support',
};
const PAUSED: Record<string, string> = {
  games: 'Games',
  pool_entries: 'New Global Pool entries',
  deposits: 'New deposits',
  promotions: 'Promotions',
};

/** The withdrawal line of "what you can still do", composed from the visitor's own account gate. */
export function withdrawLine(state: WithdrawalsState): { text: string; ok: boolean } {
  return byWithdrawals<{ text: string; ok: boolean }>(state, {
    open: { text: 'Withdraw your Available balance', ok: true },
    held: { text: 'Withdrawals on your account are on hold — contact support', ok: false },
    unknown: { text: 'Sign in to see what applies to withdrawals on your account', ok: false },
  });
}

/** PUB-20 — restricted countries, read from the server's own rules (`GET /public/restricted-countries`). */
export function RestrictedCountriesPanel() {
  const q = useRestrictedCountries();
  const withdrawals = useWithdrawalsState();
  const [query, setQuery] = React.useState('');
  return (
    <div className="flex flex-col gap-6" data-testid="restricted-countries">
      <RegionCheck />
      {q.isLoading ? (
        <div className="flex flex-col gap-3" aria-busy>
          <LoadingLabel>Loading the list of restricted countries…</LoadingLabel>
          <Skeleton className="h-10 w-full max-w-[420px] rounded-md" />
          <Skeleton className="h-64 rounded-lg" />
        </div>
      ) : q.isError || !q.data ? (
        <ErrorState
          error={q.error}
          what="the list of restricted countries"
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
          note="The check itself still runs on every request, whether or not this list loads."
        />
      ) : (
        <CountriesBody data={q.data} query={query} onQuery={setQuery} withdrawals={withdrawals} />
      )}
    </div>
  );
}

export function CountriesBody({
  data,
  query,
  onQuery,
  withdrawals,
}: {
  data: RestrictedCountriesView;
  query: string;
  onQuery: (q: string) => void;
  withdrawals: WithdrawalsState;
}) {
  const shown = filterCountries(data.countries, query);
  const wl = withdrawLine(withdrawals);
  return (
    <>
      <div className="flex flex-col gap-2">
        <h2 className="text-h4 text-text-primary">Where GLOBAL POOL is not available</h2>
        <p className="text-body-s text-text-secondary">
          {data.countries.length === 0
            ? 'The server’s rules currently restrict no country.'
            : `${data.countries.length} ${data.countries.length === 1 ? 'country is' : 'countries are'} restricted by the server’s own rules.`}{' '}
          {data.updatedAt
            ? `Rules last changed ${formatDateUTC(data.updatedAt)}.`
            : 'Only the deployment’s default list applies; no rule has been changed.'}
        </p>
      </div>
      <SearchInput
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onClear={() => onQuery('')}
        placeholder="Search a country or code"
        aria-label="Search restricted countries"
        groupClassName="max-w-[420px]"
      />
      {shown.length === 0 ? (
        <Card padding="none">
          <EmptyState
            type="no-results"
            title={data.countries.length === 0 ? 'No restricted countries' : `No restricted country matches “${query.trim()}”`}
            description={
              data.countries.length === 0
                ? 'Nothing is blocked by location right now.'
                : 'It is not on this list — which means GLOBAL POOL is not blocked there by the server’s rules. Your own location is checked on every request.'
            }
          />
        </Card>
      ) : (
        <Card padding="none" className="overflow-hidden" data-testid="country-list">
          <table className="hidden w-full border-collapse text-left tablet:table">
            <caption className="sr-only">Restricted countries</caption>
            <thead className="bg-bg-secondary text-overline uppercase text-text-tertiary">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">Country</th>
                <th scope="col" className="px-4 py-3 font-medium">Code</th>
                <th scope="col" className="px-4 py-3 font-medium">Status</th>
                <th scope="col" className="px-4 py-3 font-medium">Since</th>
              </tr>
            </thead>
            <tbody className="text-body-s">
              {shown.map((c) => (
                <tr key={c.code} data-country={c.code} className="border-t border-border-subtle">
                  <th scope="row" className="px-4 py-3 text-left font-normal text-text-primary">{c.name}</th>
                  <td className="px-4 py-3 font-mono text-mono-s text-text-secondary">{c.code}</td>
                  <td className="px-4 py-3"><Restricted /></td>
                  <td className="px-4 py-3 text-text-secondary">{c.since ? formatDateUTC(c.since) : 'Default list'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="flex flex-col divide-y divide-border-subtle tablet:hidden">
            {shown.map((c) => (
              <li key={c.code} data-country={c.code} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="flex min-w-0 flex-col">
                  <span className="text-label-m text-text-primary">{c.name}</span>
                  <span className="text-caption text-text-tertiary">
                    {c.code} · {c.since ? `since ${formatDateUTC(c.since)}` : 'default list'}
                  </span>
                </span>
                <Restricted />
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid gap-4 tablet:grid-cols-2">
        <Card padding="l" className="gap-3" data-testid="restricted-can">
          <h3 className="text-h5 text-text-primary">If you are in a restricted country</h3>
          <ul className="flex flex-col gap-2 text-body-s text-text-secondary">
            {data.stillAvailable
              .filter((k) => k !== 'withdraw' && STILL_AVAILABLE[k])
              .map((k) => (
                <li key={k} className="flex gap-2"><CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-text-success" />{STILL_AVAILABLE[k]}</li>
              ))}
            {data.stillAvailable.includes('withdraw') && (
              <li className="flex gap-2" data-testid="withdraw-line" data-withdrawals={withdrawals}>
                {wl.ok ? (
                  <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-text-success" />
                ) : (
                  <Globe2 aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
                )}
                {wl.text}
              </li>
            )}
          </ul>
        </Card>
        <Card padding="l" className="gap-3">
          <h3 className="text-h5 text-text-primary">What is paused there</h3>
          <ul className="flex flex-col gap-2 text-body-s text-text-secondary">
            {data.paused.filter((k) => PAUSED[k]).map((k) => (
              <li key={k} className="flex gap-2"><CircleX aria-hidden className="mt-0.5 size-4 shrink-0 text-text-danger" />{PAUSED[k]}</li>
            ))}
          </ul>
        </Card>
      </div>

      <Card variant="sunken" padding="l" className="gap-2">
        <h3 className="text-h5 text-text-primary">Why countries are restricted</h3>
        <p className="text-body-s text-text-secondary">
          Online gambling needs a licence in each country. Where it is not held, where gambling is prohibited or where
          sanctions apply, games, deposits and the Global Pool are blocked. Availability follows where you are right now,
          not your nationality, and is checked on every game, entry and deposit request — please don’t use a VPN or proxy.
          The reason for a single country is not published here.{' '}
          <Link href="/support" className="text-text-brand hover:underline">Contact support</Link> if your region looks wrong.
        </p>
        <p className="text-caption text-text-tertiary">
          DEMO build: this list is read live from the API’s own rules; a licensed operator would publish the binding list.
          Checked {formatDateUTC(data.checkedAt)}.
        </p>
      </Card>
    </>
  );
}

function Restricted() {
  return (
    <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-status-danger/35 bg-status-danger-tint px-2.5 text-label-s whitespace-nowrap text-text-danger">
      <CircleX aria-hidden className="size-4" />
      Restricted
    </span>
  );
}
