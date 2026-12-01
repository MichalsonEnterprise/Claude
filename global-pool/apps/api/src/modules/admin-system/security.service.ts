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
import { AuditService } from '../audit/audit.service';

const HOUR = 3_600_000;
const FAILED_ACTIONS = {
  'admin.login.failed': { kind: 'failed', label: 'Failed sign-in' },
  'admin.login.locked': { kind: 'locked', label: 'Account locked after repeated failures' },
  'admin.session.reuse_detected': { kind: 'token_reuse', label: 'Refresh token reuse — session family revoked' },
  'admin.session.idle_timeout': { kind: 'idle_timeout', label: 'Signed out after idle timeout' },
} as const satisfies Record<string, { kind: FailedLoginRow['kind']; label: string }>;

export const CHAIN_CHECK_ACTION = 'audit.chain.verified';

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
    private readonly audit: AuditService,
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
        detail: 'Approvals, restrictions, exports and configuration ask for a fresh code. Locked.',
        state: 'enforced',
        locked: true,
        value: 'Fresh code on every use',
      },
      {
        key: 'four_eyes',
        label: 'Second approver for high-impact changes',
        detail: 'Role changes, withdrawal holds, restricted countries, maintenance mode and configuration need a second admin.',
        state: 'enforced',
        locked: true,
        value: 'Different admin, own reason + code',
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

  async lastChainCheck(): Promise<AuditChainCheck | null> {
    const row = await this.prisma.auditLog.findFirst({
      where: { action: CHAIN_CHECK_ACTION },
      orderBy: { seq: 'desc' },
    });
    if (!row) return null;
    const m = (row.metadata ?? {}) as Record<string, unknown>;
    return {
      at: row.createdAt.toISOString(),
      by: row.actorLabel ?? 'system',
      ok: m.ok === true,
      checked: typeof m.checked === 'number' ? m.checked : 0,
      headHash: typeof m.headHash === 'string' ? m.headHash : '',
      firstBrokenSeq: typeof m.firstBrokenSeq === 'string' ? m.firstBrokenSeq : null,
      problem: typeof m.problem === 'string' ? m.problem : null,
    };
  }

  async overview(admin: AuthAdmin, now = new Date()): Promise<SecurityResponse> {
    const idleMs = this.config.env.ADMIN_IDLE_TIMEOUT * 1000;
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
        auditChain: chain,
      },
      policies: this.policies(),
      sessions: sessionRows,
      failedLogins: failedRows,
      admins: adminRows,
      controls: { canVerifyChain: admin.permissions.includes('audit.read') },
    };
  }

  /**
   * Recompute the audit hash chain end to end and record the result as an audit row (so every check is itself
   * on the record). Read-only for the chain: it never repairs, rewrites or deletes anything.
   */
  async verifyChain(admin: AuthAdmin, meta: RequestMeta): Promise<AuditChainCheck> {
    if (!admin.permissions.includes('audit.read'))
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', { missingPermissions: ['audit.read'] });
    const result = await this.audit.verify();
    const entry = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      actorLabel: admin.name,
      action: CHAIN_CHECK_ACTION,
      targetType: 'audit_chain',
      targetId: 'audit_logs',
      outcome: result.ok ? 'success' : 'failure',
      ip: meta.ip,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
      metadata: {
        ok: result.ok,
        checked: result.checked,
        headHash: result.headHash,
        firstBrokenSeq: result.firstBrokenSeq,
        problem: result.problem,
      },
    });
    const at = await this.prisma.auditLog.findUnique({ where: { seq: BigInt(entry.seq) }, select: { createdAt: true } });
    return {
      at: (at?.createdAt ?? new Date()).toISOString(),
      by: admin.name,
      ok: result.ok,
      checked: result.checked,
      headHash: result.headHash,
      firstBrokenSeq: result.firstBrokenSeq,
      problem: result.problem,
    };
  }
}
