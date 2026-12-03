/**
 * Admin › Blockchain management wrappers (ADM-B1…B8) over the shared `apiRequest()` client (admin bearer token).
 * Response types are the shared contracts of `@gp/shared/schemas` (apps/api/src/modules/admin-chain).
 *
 * Reads show what the platform recorded about the chain. The only writes are two audited four-eyes REQUESTS (an
 * address-change proposal and a retry of ONE stuck withdrawal through the existing broadcaster) and the decision /
 * withdrawal of those requests. There is no wrapper that could send a transfer, move a balance, edit a ledger row or a
 * result, or accept a private key.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AdminChainEventsQuery,
  AdminChainFailuresQuery,
  AdminChainTransactionsQuery,
  ChainAddressChangeRequest,
  ChainAddressesResponse,
  ChainBroadcastRetryRequest,
  ChainChangeCancel,
  ChainChangeDecision,
  ChainChangeRow,
  ChainContractsResponse,
  ChainEventDetail,
  ChainEventsResponse,
  ChainExportInput,
  ChainExportResult,
  ChainFailuresResponse,
  ChainGasResponse,
  ChainHealthResponse,
  ChainNetworksResponse,
  ChainTransactionsResponse,
  ChainTxDetail,
} from '@gp/shared/schemas-lite';

import { apiRequest } from './client';

type Q = Record<string, string | number | boolean | undefined | null>;
const admin = <T>(path: string, query?: Q) => apiRequest<T>(path, { auth: 'admin', query });
const post = <T>(path: string, body: unknown) =>
  apiRequest<T>(path, { auth: 'admin', method: 'POST', body });

/** Roots under ['admin'] so signing out (clearAdminData) drops every cached chain response. */
export const adminChainKeys = {
  all: ['admin', 'chain'] as const,
  networks: () => ['admin', 'chain', 'networks'] as const,
  contracts: () => ['admin', 'chain', 'contracts'] as const,
  addresses: () => ['admin', 'chain', 'addresses'] as const,
  transactions: (q: Q) => ['admin', 'chain', 'transactions', q] as const,
  transaction: (kind: string, id: string) => ['admin', 'chain', 'transaction', kind, id] as const,
  events: (q: Q) => ['admin', 'chain', 'events', q] as const,
  event: (id: string) => ['admin', 'chain', 'event', id] as const,
  health: () => ['admin', 'chain', 'health'] as const,
  failures: (q: Q) => ['admin', 'chain', 'failures', q] as const,
  gas: (days: number) => ['admin', 'chain', 'gas', days] as const,
};

const live = { refetchInterval: 30_000 } as const;
const fast = { refetchInterval: 15_000 } as const;

export const useChainNetworks = () =>
  useQuery({
    queryKey: adminChainKeys.networks(),
    queryFn: () => admin<ChainNetworksResponse>('/admin/blockchain/networks'),
    ...live,
  });
export const useChainContracts = () =>
  useQuery({
    queryKey: adminChainKeys.contracts(),
    queryFn: () => admin<ChainContractsResponse>('/admin/blockchain/contracts'),
    ...live,
  });
export const useChainAddresses = () =>
  useQuery({
    queryKey: adminChainKeys.addresses(),
    queryFn: () => admin<ChainAddressesResponse>('/admin/blockchain/addresses'),
    ...live,
  });
export const useChainTransactions = (q: Partial<AdminChainTransactionsQuery>, auto: boolean) =>
  useQuery({
    queryKey: adminChainKeys.transactions(q as Q),
    queryFn: () => admin<ChainTransactionsResponse>('/admin/blockchain/transactions', q as Q),
    placeholderData: keepPreviousData,
    ...(auto ? fast : {}),
  });
export const useChainTransaction = (kind: string | null, id: string | null) =>
  useQuery({
    queryKey: adminChainKeys.transaction(kind ?? '', id ?? ''),
    queryFn: () => admin<ChainTxDetail>(`/admin/blockchain/transactions/${kind}/${id}`),
    enabled: Boolean(kind && id),
  });
export const useChainEvents = (q: Partial<AdminChainEventsQuery>, auto: boolean) =>
  useQuery({
    queryKey: adminChainKeys.events(q as Q),
    queryFn: () => admin<ChainEventsResponse>('/admin/blockchain/events', q as Q),
    placeholderData: keepPreviousData,
    ...(auto ? fast : {}),
  });
export const useChainEvent = (id: string | null) =>
  useQuery({
    queryKey: adminChainKeys.event(id ?? ''),
    queryFn: () =>
      admin<ChainEventDetail>(`/admin/blockchain/events/${(id ?? '').replace(':', '/')}`),
    enabled: Boolean(id),
  });
export const useChainHealth = () =>
  useQuery({
    queryKey: adminChainKeys.health(),
    queryFn: () => admin<ChainHealthResponse>('/admin/blockchain/health'),
    ...live,
  });
export const useChainFailures = (q: Partial<AdminChainFailuresQuery>) =>
  useQuery({
    queryKey: adminChainKeys.failures(q as Q),
    queryFn: () => admin<ChainFailuresResponse>('/admin/blockchain/failures', q as Q),
    placeholderData: keepPreviousData,
    ...live,
  });
export const useChainGas = (days: number) =>
  useQuery({
    queryKey: adminChainKeys.gas(days),
    queryFn: () => admin<ChainGasResponse>('/admin/blockchain/gas', { days }),
    placeholderData: keepPreviousData,
  });

// ── requests (four-eyes) ─────────────────────────────────────────────────────────────────────────

function useInvalidating<TVars, TRes>(fn: (v: TVars) => Promise<TRes>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: adminChainKeys.all }),
  });
}

type Requested = { request: ChainChangeRow; replayed?: boolean };

export const useProposeAddressChange = () =>
  useInvalidating((v: ChainAddressChangeRequest) =>
    post<Requested>('/admin/blockchain/address-changes', v),
  );
export const useRequestBroadcastRetry = (withdrawalId: string) =>
  useInvalidating((v: ChainBroadcastRetryRequest) =>
    post<Requested>(`/admin/blockchain/failures/${withdrawalId}/retry-requests`, v),
  );
export const useDecideChange = (id: string) =>
  useInvalidating((v: ChainChangeDecision) =>
    post<Requested>(`/admin/blockchain/changes/${id}/decision`, v),
  );
export const useWithdrawChange = (id: string) =>
  useInvalidating((v: ChainChangeCancel) =>
    post<Requested>(`/admin/blockchain/changes/${id}/withdraw`, v),
  );

/**
 * Server-side CSV export of the address book or the recorded events (fx8, runner#12): a written reason, a watermark, a SHA-256
 * and one hash-chained audit row. Needs chain read access + `reports.export`. The file arrives in the response (`csv`); nothing
 * is generated in the browser.
 */
export const useChainExport = () =>
  useMutation({
    mutationFn: (v: ChainExportInput) => post<ChainExportResult>('/admin/blockchain/exports', v),
  });
