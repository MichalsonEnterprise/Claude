import { Injectable } from '@nestjs/common';
import type { ApiSettingChangeInput, ApiSettingsResponse, ApiSettingRow, ChangeRequestRow } from '@gp/shared/schemas';

import { AppError } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { AppConfig } from '../../config/app-config';
import { ChangeRequestsService } from '../admin-compliance/change-requests.service';
import { AuditService } from '../audit/audit.service';
import { API_SETTING_DEFS, checkApiSetting, normalizeOrigins } from './api-settings.logic';

export const API_SETTING_ACTION = 'system.api_setting.change';
const MASK = '••••••••';

const SECRETS = [
  ['JWT_ACCESS_SECRET', 'Player token signing (DEV MOCK)'],
  ['ADMIN_JWT_ACCESS_SECRET', 'Admin access token signing'],
  ['ADMIN_JWT_REFRESH_SECRET', 'Admin refresh token signing'],
  ['TOTP_ENCRYPTION_KEY', 'TOTP seed encryption key'],
  ['ENTRY_SALT_ENCRYPTION_KEY', 'Entry salt encryption key'],
  ['PRIVY_APP_SECRET', 'Privy app secret'],
  ['SMTP_PASSWORD', 'SMTP password'],
] as const;

/**
 * ADM-S4 — API settings: a READ-ONLY view of the deployment's rate limits, CORS origins, outbound webhooks and secret
 * slots (secrets are never returned — only whether each is configured, always masked). Non-secret values can be
 * PROPOSED for change through the four-eyes flow; approving records the decision, and the value changes only when the
 * deployment's configuration is rolled out (the request then reads `waiting` until the running config holds it).
 * No API keys and no outbound webhooks exist in this build — the screen says so instead of listing invented ones.
 */
@Injectable()
export class ApiSettingsService {
  constructor(
    private readonly config: AppConfig,
    private readonly changes: ChangeRequestsService,
    private readonly audit: AuditService,
  ) {
    this.changes.register({
      action: API_SETTING_ACTION,
      targetType: 'api_setting',
      kind: 'api_setting',
      permission: 'system.config.manage',
      decideAt: '/admin/system/api-settings',
      auditPrefix: 'system.api_setting',
      describe: ({ targetId, payload, status }) => {
        const def = API_SETTING_DEFS[targetId as keyof typeof API_SETTING_DEFS];
        const to = typeof payload.newValue === 'string' ? payload.newValue : null;
        const from = typeof payload.currentValue === 'string' ? payload.currentValue : null;
        const now = this.currentValue(targetId);
        return {
          title: `Change ${def?.label ?? targetId}`,
          target: { key: targetId, label: def?.label ?? targetId, from, to },
          pendingEffect:
            'Approving records the decision in the audit log. The value changes when the deployment configuration is rolled out through the normal path — never from this console.',
          appliedEffect:
            'Decision recorded. The running configuration changes only when the deployment is updated.',
          rollout: status === 'approved' ? (now !== null && now === to ? 'applied' : 'waiting') : null,
        };
      },
      execute: async ({ tx, approval, approver, decisionReason, meta }) => {
        const p = approval.payload as { newValue?: string; currentValue?: string };
        await this.audit.record(
          {
            actorType: 'admin',
            actorId: approver.id,
            actorLabel: approver.name,
            action: 'system.api_setting.decision_recorded',
            targetType: 'api_setting',
            targetId: approval.targetId,
            reason: decisionReason,
            ip: meta.ip,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
            metadata: {
              approvalId: approval.id,
              from: p.currentValue ?? null,
              to: p.newValue ?? null,
              effect: 'decision recorded only — rolled out through the deployment configuration',
            },
          },
          tx,
        );
        return {
          effect:
            'Decision recorded. The value changes when the deployment configuration is rolled out; the request reads “waiting” until the running configuration holds it.',
        };
      },
    });
  }

  /** The value the RUNNING process uses (string form), or null for an unknown key. */
  currentValue(key: string): string | null {
    const e = this.config.env;
    switch (key) {
      case 'THROTTLE_LIMIT':
        return String(e.THROTTLE_LIMIT);
      case 'THROTTLE_TTL_SECONDS':
        return String(e.THROTTLE_TTL_SECONDS);
      case 'ADMIN_LOGIN_THROTTLE_LIMIT':
        return String(e.ADMIN_LOGIN_THROTTLE_LIMIT);
      case 'CORS_ORIGINS': {
        const n = normalizeOrigins([...e.CORS_ORIGINS].join(','));
        return n.ok ? n.origins.join(',') : [...e.CORS_ORIGINS].join(',');
      }
      default:
        return null;
    }
  }

  async overview(admin: AuthAdmin, now = new Date()): Promise<ApiSettingsResponse> {
    const e = this.config.env;
    const requests = await this.changes.list(admin, [API_SETTING_ACTION], { take: 30 });
    const pendingFor = (key: string) =>
      requests.find((r: ChangeRequestRow) => r.status === 'pending' && r.target.key === key)?.ref ?? null;
    const row = (key: keyof typeof API_SETTING_DEFS): ApiSettingRow => {
      const d = API_SETTING_DEFS[key];
      return {
        key,
        label: d.label,
        value: this.currentValue(key) ?? '',
        unit: d.unit,
        source: `Deployment configuration · ${key}`,
        proposable: true,
        pending: pendingFor(key),
      };
    };
    const configured = (name: string) => {
      const v = (e as unknown as Record<string, unknown>)[name];
      return typeof v === 'string' && v.length > 0;
    };
    const perMinute = Math.round((e.THROTTLE_LIMIT * 60) / e.THROTTLE_TTL_SECONDS);
    return {
      generatedAt: now.toISOString(),
      environment: { nodeEnv: e.NODE_ENV, demoMode: e.DEMO_MODE, realMoneyEnabled: false },
      kpis: {
        rateLimitPerMinute: `${perMinute.toLocaleString('en-US')} / min`,
        corsOrigins: e.CORS_ORIGINS.length,
        webhooks: 0,
        apiKeys: 0,
      },
      rateLimits: [row('THROTTLE_LIMIT'), row('THROTTLE_TTL_SECONDS'), row('ADMIN_LOGIN_THROTTLE_LIMIT')],
      cors: {
        origins: [...e.CORS_ORIGINS],
        source: 'Deployment configuration · CORS_ORIGINS',
        proposable: true,
        pending: pendingFor('CORS_ORIGINS'),
      },
      webhooks: {
        configured: false,
        endpoints: [],
        note: 'No outbound webhook endpoints are configured in this build, so none are listed. Nothing is delivered to third parties.',
      },
      apiKeys: {
        supported: false,
        note: 'Machine API keys do not exist in this build. There is no scope that could write draw results, winners, ledger entries, balances or the audit log.',
      },
      secrets: SECRETS.map(([key, label]) => ({
        key,
        label,
        state: configured(key) ? ('configured' as const) : ('not_set' as const),
        masked: configured(key) ? MASK : '—',
      })),
      integrations: [
        {
          key: 'mail',
          label: 'Email transport',
          state: e.MAIL_TRANSPORT,
          detail: e.MAIL_TRANSPORT === 'smtp' ? `SMTP host ${e.SMTP_HOST ?? '—'} (credentials masked)` : 'Not sending real email',
        },
        {
          key: 'rpc',
          label: 'Chain RPC',
          state: e.ARBITRUM_SEPOLIA_RPC_URL ? 'configured' : 'not_set',
          detail: e.ARBITRUM_SEPOLIA_RPC_URL ? 'Arbitrum Sepolia endpoint set (URL masked)' : 'No RPC URL configured',
        },
        {
          key: 'privy',
          label: 'Player sign-in',
          state: this.config.playerAuthMode,
          detail: this.config.playerAuthMode === 'privy' ? 'Privy' : 'DEV MOCK (never in production)',
        },
      ],
      requests,
      scopePolicy: [
        'Secrets are never shown after configuration — only whether a slot is set, always masked.',
        'Only non-secret values (rate limits, CORS origins) can be proposed for change, with a reason, a fresh 2FA code and a second admin.',
        'Approving a proposal records the decision; the running value changes only when the deployment configuration is rolled out.',
        'No setting, key or webhook can change a draw result, a winner, a balance, a ledger row or the audit log.',
      ],
      controls: { canPropose: admin.permissions.includes('system.config.manage') },
    };
  }

  /** PROPOSE a change to one non-secret setting (four-eyes). */
  async propose(admin: AuthAdmin, input: ApiSettingChangeInput, meta: RequestMeta) {
    const current = this.currentValue(input.settingKey);
    const check = checkApiSetting(input.settingKey, input.newValue, current ?? '');
    if (!check.ok)
      throw new AppError(check.code === 'NO_CHANGE' ? 'CONFLICT' : 'VALIDATION_FAILED', check.message, {
        field: check.code === 'SECRET_NOT_EDITABLE' ? 'settingKey' : 'newValue',
        code: check.code,
      });
    return this.changes.request(
      admin,
      API_SETTING_ACTION,
      {
        targetId: input.settingKey,
        reason: input.reason,
        reasonCategory: input.reasonCategory,
        mfaCode: input.mfaCode,
        idempotencyKey: input.idempotencyKey,
        dedupeKey: 'change',
        payload: { currentValue: current, newValue: check.normalized },
      },
      meta,
    );
  }
}
