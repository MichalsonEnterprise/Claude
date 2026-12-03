/**
 * Admin › Compliance (ADM-C3…C7) and System (ADM-S4…S6) wrappers over the shared `apiRequest()` client (admin bearer
 * token). Response types are the shared contracts of `@gp/shared/schemas` (apps/api/src/modules/admin-compliance and
 * admin-system).
 *
 * What has NO wrapper, by design: freezing an account or moving funds from a case, clearing a screening, shortening /
 * ending / editing a self-exclusion, changing REAL_MONEY_ENABLED or a secret, editing the audit log. Restricted-country
 * changes, confirmed sanctions matches, maintenance mode, feature flags and API-setting proposals are four-eyes REQUESTS.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AdminCasesQuery,
  AdminExclusionsQuery,
  AdminGeoQuery,
  AdminRgReportQuery,
  AdminSanctionsQuery,
  ApiSettingChangeInput,
  ApiSettingsResponse,
  AuditChainCheck,
  CaseDetail,
  CaseNoteRow,
  CasesResponse,
  ChangeCancel,
  ChangeDecision,
  ChangeRequestResult,
  ExclusionsResponse,
  FlagRequestInput,
  GeoChangeRequestInput,
  GeoResponse,
  IncidentCreateInput,
  IncidentRowView,
  IncidentUpdateInput,
  MaintenanceRequestInput,
  NoticesWriteInput,
  RgExportInput,
  RgExportResult,
  RgReportResponse,
  SanctionsConfirmRequestInput,
  SanctionsDismissInput,
  SanctionsResponse,
  SanctionsRunInput,
  ScreeningRow,
  SecurityResponse,
  SystemConfigResponse,
  WebComponentWriteInput,
} from '@gp/shared/schemas';

import { apiRequest } from './client';

type Q = Record<string, string | number | boolean | undefined | null>;
const admin = <T>(path: string, query?: Q) => apiRequest<T>(path, { auth: 'admin', query });
const send = <T>(method: 'POST' | 'PUT', path: string, body: unknown) =>
  apiRequest<T>(path, { auth: 'admin', method, body });

/** Roots under ['admin'] so signing out (clearAdminData) drops every cached response of these sections. */
export const admComplianceKeys = {
  all: ['admin', 'adm-compliance'] as const,
  cases: (q: Q) => ['admin', 'adm-compliance', 'cases', q] as const,
  caseDetail: (id: string) => ['admin', 'adm-compliance', 'case', id] as const,
  sanctions: (q: Q) => ['admin', 'adm-compliance', 'sanctions', q] as const,
  geo: (q: Q) => ['admin', 'adm-compliance', 'geo', q] as const,
  exclusions: (q: Q) => ['admin', 'adm-compliance', 'exclusions', q] as const,
  rg: (days: number) => ['admin', 'adm-compliance', 'rg', days] as const,
  apiSettings: () => ['admin', 'adm-compliance', 'api-settings'] as const,
  security: () => ['admin', 'adm-compliance', 'security'] as const,
  config: () => ['admin', 'adm-compliance', 'config'] as const,
};

// ── reads ──────────────────────────────────────────────────────────────────────────────────────────

export const useCases = (q: Partial<AdminCasesQuery>) =>
  useQuery({
    queryKey: admComplianceKeys.cases(q as Q),
    queryFn: () => admin<CasesResponse>('/admin/compliance/cases', q as Q),
    placeholderData: keepPreviousData,
  });
export const useCaseDetail = (id: string | null) =>
  useQuery({
    queryKey: admComplianceKeys.caseDetail(id ?? ''),
    queryFn: () => admin<CaseDetail>(`/admin/compliance/cases/${id}`),
    enabled: Boolean(id),
  });
export const useSanctions = (q: Partial<AdminSanctionsQuery>) =>
  useQuery({
    queryKey: admComplianceKeys.sanctions(q as Q),
    queryFn: () => admin<SanctionsResponse>('/admin/compliance/sanctions', q as Q),
    placeholderData: keepPreviousData,
  });
export const useGeo = (q: Partial<AdminGeoQuery>) =>
  useQuery({
    queryKey: admComplianceKeys.geo(q as Q),
    queryFn: () => admin<GeoResponse>('/admin/compliance/restricted-countries', q as Q),
    placeholderData: keepPreviousData,
  });
export const useExclusions = (q: Partial<AdminExclusionsQuery>) =>
  useQuery({
    queryKey: admComplianceKeys.exclusions(q as Q),
    queryFn: () => admin<ExclusionsResponse>('/admin/compliance/self-exclusions', q as Q),
    placeholderData: keepPreviousData,
  });
export const useRgReport = (days: AdminRgReportQuery['days']) =>
  useQuery({
    queryKey: admComplianceKeys.rg(days),
    queryFn: () => admin<RgReportResponse>('/admin/compliance/rg-reports', { days }),
    placeholderData: keepPreviousData,
  });
export const useApiSettings = () =>
  useQuery({
    queryKey: admComplianceKeys.apiSettings(),
    queryFn: () => admin<ApiSettingsResponse>('/admin/system/api-settings'),
  });
export const useSecurity = () =>
  useQuery({
    queryKey: admComplianceKeys.security(),
    queryFn: () => admin<SecurityResponse>('/admin/system/security'),
    refetchInterval: 30_000,
  });
export const useSystemConfig = () =>
  useQuery({
    queryKey: admComplianceKeys.config(),
    queryFn: () => admin<SystemConfigResponse>('/admin/system/config'),
  });

// ── writes (all invalidate the section's cache) ───────────────────────────────────────────────

function useInvalidating<TVars, TRes>(fn: (v: TVars) => Promise<TRes>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: admComplianceKeys.all }),
  });
}

/** Escalate / dismiss / close a case: the EXISTING resolve endpoint (reason + fresh 2FA; audited). */
export const useResolveCase = (id: string) =>
  useInvalidating(
    (v: { resolution: 'resolved' | 'dismissed' | 'escalated'; reason: string; mfaCode: string }) =>
      send<{ id: string; status: string }>('POST', `/admin/aml/alerts/${id}/resolve`, v),
  );
export const useAddCaseNote = (id: string) =>
  useInvalidating((v: { note: string }) =>
    send<CaseNoteRow>('POST', `/admin/compliance/cases/${id}/notes`, v),
  );
export const useRunScreening = () =>
  useInvalidating((v: SanctionsRunInput) =>
    send<{ screening: ScreeningRow; replayed: boolean }>('POST', '/admin/compliance/sanctions/screenings', v),
  );
export const useDismissScreening = (id: string) =>
  useInvalidating((v: SanctionsDismissInput) =>
    send<{ screening: ScreeningRow }>('POST', `/admin/compliance/sanctions/${id}/dismiss`, v),
  );
export const useRequestConfirm = (id: string) =>
  useInvalidating((v: SanctionsConfirmRequestInput) =>
    send<ChangeRequestResult>('POST', `/admin/compliance/sanctions/${id}/confirm-requests`, v),
  );
export const useProposeGeo = () =>
  useInvalidating((v: Omit<GeoChangeRequestInput, 'countryCode'> & { countryCode: string }) =>
    send<ChangeRequestResult>('POST', '/admin/compliance/restricted-countries/changes', v),
  );
export const useExportExclusions = () =>
  useMutation({
    mutationFn: (v: RgExportInput) =>
      send<RgExportResult>('POST', '/admin/compliance/self-exclusions/export', v),
  });
export const useExportRgReport = () =>
  useMutation({
    mutationFn: (v: RgExportInput) =>
      send<RgExportResult>('POST', '/admin/compliance/rg-reports/export', v),
  });

export type RequestScope = 'compliance' | 'system';
const scopePath = (scope: RequestScope) =>
  scope === 'compliance' ? '/admin/compliance/changes' : '/admin/system/requests';
export const useDecideRequest = (scope: RequestScope, id: string) =>
  useInvalidating((v: ChangeDecision) =>
    send<ChangeRequestResult>('POST', `${scopePath(scope)}/${id}/decision`, v),
  );
export const useWithdrawRequest = (scope: RequestScope, id: string) =>
  useInvalidating((v: ChangeCancel) =>
    send<ChangeRequestResult>('POST', `${scopePath(scope)}/${id}/withdraw`, v),
  );

export const useProposeApiSetting = () =>
  useInvalidating((v: ApiSettingChangeInput) =>
    send<ChangeRequestResult>('POST', '/admin/system/api-settings/changes', v),
  );
export const useVerifyChain = () =>
  useInvalidating(() => send<AuditChainCheck>('POST', '/admin/system/security/audit-chain/verify', {}));
export const useWriteNotices = () =>
  useInvalidating((v: NoticesWriteInput) =>
    send<{ version: number }>('PUT', '/admin/system/config/notices', v),
  );
export const useWriteWebComponent = () =>
  useInvalidating((v: WebComponentWriteInput) =>
    send<{ version: number }>('PUT', '/admin/system/config/web-component', v),
  );
export const useRequestMaintenance = () =>
  useInvalidating((v: MaintenanceRequestInput) =>
    send<ChangeRequestResult>('POST', '/admin/system/config/maintenance-requests', v),
  );
export const useRequestFlag = () =>
  useInvalidating((v: FlagRequestInput) =>
    send<ChangeRequestResult>('POST', '/admin/system/config/flag-requests', v),
  );
export const useCreateIncident = () =>
  useInvalidating((v: IncidentCreateInput) =>
    send<{ incident: IncidentRowView; replayed: boolean }>('POST', '/admin/system/config/incidents', v),
  );
export const useUpdateIncident = (id: string) =>
  useInvalidating((v: IncidentUpdateInput) =>
    send<{ incident: IncidentRowView }>('POST', `/admin/system/config/incidents/${id}/updates`, v),
  );
