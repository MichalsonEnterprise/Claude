import { Injectable } from '@nestjs/common';
import type {
  AuditChainCheck,
  FailedLoginRow,
  SecurityAdminRow,
  SecurityPolicyRow,
  SecurityResponse,
  SecuritySessionRow,
} from '@gp/shared/schemas';

import { AppError } from '../../common/errors';
import { deviceLabel, type AuthAdmin, type RequestMeta } from '../../common/request';
import { AppConfig } from '../../config/app-config';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  CHAIN_CHECK_ACTION,
  CHAIN_VERIFY_COOLDOWN_MS,
  AuditChainCheckService,
  canRunChainCheck,
  chainCheckCooldown,
  redactChainCheck,
} from '../audit/audit-chain-check.service';

const HOUR = 3_600_000;
const FAILED_ACTIONS = {
  'admin.login.failed': { kind: 'failed', label: 'Failed sign-in' },
  'admin.login.locked': { kind: 'locked', label: 'Account locked after repeated failures' },
  'admin.session.reuse_detected': { kind: 'token_reuse', label: 'Refresh token reuse — session family revoked' },
  'admin.session.idle_timeout': { kind: 'idle_timeout', label: 'Signed out after idle timeout' },
} as const satisfies Record<string, { kind: FailedLoginRow['kind']; label: string }>;

// the cool-down and the gate itself live in `audit/audit-chain-check.service.ts` (one gate for every full-chain recomputation)
export { CHAIN_CHECK_ACTION, CHAIN_VERIFY_COOLDOWN_MS, chainCheckCooldown };

/**
 * ADM-S5 — admin security: who is signed in, MFA coverage, the failed sign-in log, the platform's sign-in policy (only
 * what is actually enforced — nothing is claimed that this build does not do) and the audit hash-chain integrity check.
 * Read-only apart from the check, which recomputes the chain, writes nothing but its own audit row, and changes nothing else.
 */
@Injectable()
export class SecurityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly chain: AuditChainCheckService,
  ) {}

  policies(): SecurityPolicyRow[] {
    const e = this.config.env;
    return [
      {
        key: 'mfa',
        label: 'Two-factor for every admin',
        detail: 'A 6-digit authenticator code is required at every sign-in. This rule cannot be turned off.',
        state: 'enforced',
        locked: true,
        value: 'Authenticator code (TOTP)',
      },
      {
        key: 'reauth',
        label: 'Re-authenticate for sensitive actions',
        detail:
          'Approvals, restrictions and configuration changes ask for a fresh authenticator code. Exports ask for a written reason and are audited (watermark, checksum, audit entry); they do not ask for a code. Locked.',
        state: 'enforced',
        locked: true,
        value: 'Fresh code: approvals, restrictions, configuration · Exports: reason + audit',
      },
      {
        key: 'four_eyes',
        label: 'Second approver for high-impact changes',
        detail:
          'Role changes, withdrawal holds and account suspensions, restricted countries, sanctions confirmations, maintenance mode, operational feature flags, API-setting proposals, game configuration and status, chain address changes and broadcast retries, and affiliate payouts need a second admin. Status banner messages, the web-app state and incidents are applied by one admin (reason + fresh code, no second admin).',
        state: 'enforced',
        locked: true,
        value: 'Different admin, own reason + code (not for banner messages, web state, incidents)',
      },
      {
        key: 'idle',
        label: 'Idle timeout',
        detail: 'A session with no admin request for this long is revoked on its next request.',
        state: 'enforced',
        locked: false,
        value: `${Math.round(e.ADMIN_IDLE_TIMEOUT / 60)} minutes`,
      },
      {
        key: 'max_session',
        label: 'Maximum session length',
        detail: 'A sign-in expires after this long, whatever the activity.',
        state: 'enforced',
        locked: false,
        value: `${Math.round((e.ADMIN_SESSION_TTL / 3600) * 10) / 10} hours`,
      },
      {
        key: 'lockout',
        label: 'Lockout after failed sign-ins',
        detail: 'Counted per account (and per unknown email) before anything is checked; the response never says which.',
        state: 'enforced',
        locked: false,
        value: `${e.ADMIN_LOGIN_MAX_ATTEMPTS} failures → ${e.ADMIN_LOCKOUT_MINUTES} minutes`,
      },
      {
        key: 'throttle',
        label: 'Sign-in rate limit',
        detail: 'Per IP, on the admin sign-in and refresh endpoints.',
        state: 'enforced',
        locked: false,
        value: `${e.ADMIN_LOGIN_THROTTLE_LIMIT} per minute`,
      },
      {
        key: 'ip_allowlist',
        label: 'IP allowlist',
        detail: 'No allowlist is enforced in this build: any network may reach the sign-in page (it is still protected by the password, the code, the lockout and the rate limit).',
        state: 'not_configured',
        locked: false,
        value: null,
      },
      {
        key: 'security_keys',
        label: 'Hardware security keys (FIDO2)',
        detail: 'Not available in this build — authenticator codes only.',
        state: 'not_configured',
        locked: false,
        value: null,
      },
      {
        key: 'new_device',
        label: 'New-device approval',
        detail: 'Not available for admins in this build.',
        state: 'not_configured',
        locked: false,
        value: null,
      },
    ];
  }

  lastChainCheck(): Promise<AuditChainCheck | null> {
    return this.chain.last();
  }

  async overview(admin: AuthAdmin, now = new Date()): Promise<SecurityResponse> {
    const idleMs = this.config.env.ADMIN_IDLE_TIMEOUT * 1000;
    // fx8 (security#4) / fx12 (security#7): the admin list (e-mail, roles, MFA state), the live sessions (IP, device, last seen) and
    // the failed sign-in rows (which account, from which IP) are staff reconnaissance data — only holders of `system.config.manage`
    // (Compliance, Super Admin) get them. Every other reader (Finance, the Read-only external auditor, anyone with `system.read` /
    // `audit.read` only) gets COUNTS only (the KPIs). Owner question: may the Read-only auditor see the lists?
    const people = admin.permissions.includes('system.config.manage');
    const [admins, sessions, failed, failed24, chain] = await Promise.all([
      this.prisma.adminUser.findMany({
        orderBy: { name: 'asc' },
        include: {
          roles: { select: { role: { select: { key: true } } } },
          totpSecret: { select: { status: true } },
        },
      }),
      this.prisma.session.findMany({
        where: {
          subject: 'admin',
          revokedAt: null,
          rotatedAt: null,
          expiresAt: { gt: now },
          lastSeenAt: { gt: new Date(now.getTime() - idleMs) },
        },
        orderBy: { lastSeenAt: 'desc' },
        take: 100,
        include: {
          adminUser: { select: { name: true, roles: { select: { role: { select: { key: true } } } } } },
        },
      }),
      this.prisma.auditLog.findMany({
        where: {
          action: { in: Object.keys(FAILED_ACTIONS) },
          createdAt: { gte: new Date(now.getTime() - 7 * 24 * HOUR) },
        },
        orderBy: { seq: 'desc' },
        take: 50,
      }),
      this.prisma.auditLog.count({
        where: {
          action: { in: ['admin.login.failed', 'admin.login.locked'] },
          createdAt: { gte: new Date(now.getTime() - 24 * HOUR) },
        },
      }),
      this.lastChainCheck(),
    ]);
    const active = admins.filter((a) => a.status === 'active');
    const enrolled = active.filter((a) => a.totpSecret?.status === 'active').length;
    const sessionRows: SecuritySessionRow[] = sessions.map((s) => ({
      id: s.id,
      admin: s.adminUser?.name ?? 'Unknown admin',
      roles: s.adminUser?.roles.map((r) => r.role.key) ?? [],
      device: s.deviceLabel ?? deviceLabel(s.userAgent),
      ip: s.ip,
      signedInAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
      idleExpiresAt: new Date(s.lastSeenAt.getTime() + idleMs).toISOString(),
      current: s.familyId === admin.sessionFamilyId,
    }));
    const failedRows: FailedLoginRow[] = failed.map((r) => {
      const def = FAILED_ACTIONS[r.action as keyof typeof FAILED_ACTIONS];
      return {
        at: r.createdAt.toISOString(),
        kind: def.kind,
        label: def.label,
        who: r.actorLabel ?? 'Unknown or disabled email',
        reason: r.reason,
        ip: r.ip,
      };
    });
    const adminRows: SecurityAdminRow[] = admins.map((a) => ({
      id: a.id,
      name: a.name,
      email: a.email,
      roles: a.roles.map((r) => r.role.key),
      mfa: a.totpSecret?.status === 'active' ? 'active' : 'missing',
      locked: a.lockedUntil !== null && a.lockedUntil > now,
      lastLoginAt: a.lastLoginAt?.toISOString() ?? null,
    }));
    return {
      generatedAt: now.toISOString(),
      kpis: {
        mfaCoverage: {
          enrolled,
          total: active.length,
          pct: active.length ? Math.round((enrolled / active.length) * 1000) / 10 : null,
        },
        activeSessions: sessionRows.length,
        failedLogins24h: failed24,
        lockedAdmins: adminRows.filter((a) => a.locked).length,
        auditChain: chain ? redactChainCheck(admin, chain) : chain,
      },
      policies: this.policies(),
      sessions: people ? sessionRows : [],
      failedLogins: people ? failedRows : [],
      admins: people ? adminRows : [],
      controls: {
        canVerifyChain: this.canVerify(admin),
        canSeePeople: people,
      },
    };
  }

  /** Running a recomputation needs MORE than reading the log: `audit.read` + `system.read` (Super Admin, Read-only auditor). */
  private canVerify(admin: AuthAdmin): boolean {
    return canRunChainCheck(admin);
  }

  /**
   * Recompute the audit hash chain end to end and record the result as an audit row (so every check is itself on the
   * record). Read-only for the chain: it never repairs, rewrites or deletes anything. At most ONE recomputation per
   * `CHAIN_VERIFY_COOLDOWN_MS` — enforced by the shared gate (`AuditChainCheckService`, the same one `GET /admin/audit-logs/verify`
   * and the finance ledger panel use, fx12): inside the window the last result comes back unchanged, flagged `cached: true`
   * with its `computedAt` and the time the next run is allowed — no recomputation and no new audit row.
   */
  async verifyChain(admin: AuthAdmin, meta: RequestMeta, now = new Date()): Promise<AuditChainCheck> {
    if (!this.canVerify(admin))
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', {
        missingPermissions: ['audit.read', 'system.read'].filter((p) => !admin.permissions.includes(p)),
      });
    return redactChainCheck(admin, await this.chain.check(admin, meta, now));
  }
}
