import { Injectable } from '@nestjs/common';
import type { GeoRule } from '@prisma/client';
import {
  GEO_PERMIT_REASON_CATEGORIES,
  type AdminGeoQuery,
  type CountryRow,
  type GeoChangeRequestInput,
  type GeoResponse,
  type GeoView,
} from '@gp/shared/schemas';

import { isIsoCountryCode } from '@gp/shared/fair';

import { AppError } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { AppConfig } from '../../config/app-config';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { GeoService } from '../compliance/geo.service';
import { ChangeRequestsService } from './change-requests.service';

export const GEO_CHANGE_ACTION = 'compliance.geo_rule.change';

/** True for an officially assigned ISO 3166-1 alpha-2 code (rejects "ZZ", "XX", "EU", "UK" …) — the shared list the DTO uses too. */
export function isKnownRegion(code: string): boolean {
  return /^[A-Za-z]{2}$/.test(code) && isIsoCountryCode(code);
}

/**
 * Removing a restriction ('permit') overrides even the platform default list, so it needs more than adding one (fx8, security#6):
 * a documented legal basis (`reasonCategory`, validated in the DTO) AND an approver who holds a DIFFERENT role than the proposer
 * (the same dual-control rule as the chain console). Restricting stays at the plain four-eyes bar. Owner questions, NOT
 * implemented: a hard floor in code for embargoed jurisdictions, and a minimum delay.
 */
export function permitApprovalBlock(
  payload: Record<string, unknown>,
  approverRoles: readonly string[],
): { message: string; details: Record<string, unknown> } | null {
  if (payload.change !== 'permit') return null;
  const requesterRoles = Array.isArray(payload.requesterRoles)
    ? (payload.requesterRoles as unknown[]).filter((r): r is string => typeof r === 'string')
    : [];
  if (approverRoles.length > 0 && approverRoles.every((r) => requesterRoles.includes(r))) {
    return {
      message:
        'Dual control for removing a restriction: the second approver must hold a different role than the requester.',
      details: { requesterRoles },
    };
  }
  return null;
}

/**
 * The effective state of one country from the default list (env) and its explicit rule — the SAME decision
 * `GeoService.isPermitted` applies on every gaming / deposit route (an explicit rule beats the default list).
 */
export function countryState(
  code: string,
  defaults: readonly string[],
  rule: Pick<GeoRule, 'status'> | null | undefined,
): { status: 'restricted' | 'permitted'; origin: CountryRow['origin'] } {
  const inDefault = defaults.includes(code);
  if (rule) {
    if (rule.status === 'blocked') return { status: 'restricted', origin: 'rule' };
    return { status: 'permitted', origin: inDefault ? 'default_overridden' : 'rule' };
  }
  return inDefault ? { status: 'restricted', origin: 'default' } : { status: 'permitted', origin: 'none' };
}

/** What a restricted player can and cannot do (server-enforced on every route; mirrors the player gate). */
export const RESTRICTED_PLAYERS = {
  canDo: [
    'Sign in and see balances and history',
    'Request withdrawals of their balance (the normal withdrawal checks still apply)',
    'Use responsible-gaming tools and self-exclusion',
    'Contact support',
  ],
  cannotDo: ['Play games', 'Buy Global Pool entries', 'Make new deposits', 'Claim promotions or rewards'],
};

export const HOW_DECIDED = [
  {
    title: 'Request location',
    detail:
      'The country the platform sees for each request (the CDN country header, trusted only when the deployment is configured to trust it). Checked on every gaming and deposit route.',
  },
  {
    title: 'Declared country of residence',
    detail:
      'The country a player confirms at onboarding. A restricted declared country blocks gaming and deposits even when the request location is permitted.',
  },
  {
    title: 'Unknown location',
    detail: 'In production an unknown location is treated as restricted (fail-closed); outside production it is permitted for testing.',
  },
];

export const PLAYER_MESSAGE = {
  title: 'GLOBAL POOL isn’t available in your region',
  body: 'Games, Global Pool entries and new deposits are paused here. You can still sign in, see your balances and history, and request withdrawals (the normal withdrawal checks still apply). Responsible-gaming tools and support stay available.',
};

/**
 * ADM-C5 — restricted countries. The list is `geo_rules` (explicit blocked / allowed) plus the platform default list
 * (`RESTRICTED_COUNTRIES`); the server enforces it on every gaming and deposit route. A change is a four-eyes
 * REQUEST with reason + 2FA from both admins and a full audit trail; it takes effect on approval (this server at once,
 * other API instances within the 60 s rule cache). There is no endpoint to change a rule without a second admin.
 */
@Injectable()
export class GeoRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly geo: GeoService,
    private readonly audit: AuditService,
    private readonly changes: ChangeRequestsService,
  ) {
    this.changes.register({
      action: GEO_CHANGE_ACTION,
      targetType: 'geo_rule',
      kind: 'geo_rule',
      permission: 'compliance.geo_rules.manage',
      decideAt: '/admin/compliance/restricted-countries',
      auditPrefix: 'compliance.geo_rule',
      describe: ({ targetId, payload }) => {
        const change = payload.change === 'permit' ? 'permit' : 'restrict';
        const name = this.geo.countryName(targetId) ?? targetId;
        return {
          title: `${change === 'restrict' ? 'Restrict' : 'Permit'} ${name} (${targetId})`,
          target: {
            key: targetId,
            label: `${name} (${targetId})`,
            from: typeof payload.currentStatus === 'string' ? payload.currentStatus : null,
            to: change === 'restrict' ? 'restricted' : 'permitted',
          },
          pendingEffect:
            change === 'restrict'
              ? `Approving restricts ${name} on the server: new play, entries and deposits from there are refused; sign-in, balances and withdrawal requests (the normal withdrawal checks still apply) stay available.`
              : `Approving permits ${name} again on the server: play, entries and deposits from there are accepted again. Removing a restriction needs a legal basis and an approver who holds a different role than the requester.`,
          appliedEffect: `Applied on the server (${change === 'restrict' ? 'restricted' : 'permitted'}).`,
        };
      },
      approvalBlock: ({ payload, approver }) => permitApprovalBlock(payload, approver.roles),
      execute: async ({ tx, approval, approver, decisionReason, meta }) => {
        const code = approval.targetId;
        const change = (approval.payload as { change?: string }).change === 'permit' ? 'permit' : 'restrict';
        const rule = await tx.geoRule.findUnique({ where: { countryCode: code } });
        const now = countryState(code, this.config.env.RESTRICTED_COUNTRIES, rule);
        if ((change === 'restrict') === (now.status === 'restricted'))
          throw new AppError(
            'CONFLICT',
            `${code} is already ${now.status} — nothing to change (the list moved since this was requested)`,
            { reason: 'already_in_state', status: now.status },
          );
        const status = change === 'restrict' ? 'blocked' : 'allowed';
        await tx.geoRule.upsert({
          where: { countryCode: code },
          create: { countryCode: code, status, reason: approval.requestReason },
          update: { status, reason: approval.requestReason },
        });
        await this.audit.record(
          {
            actorType: 'admin',
            actorId: approver.id,
            actorLabel: approver.name,
            action: 'compliance.geo_rule.applied',
            targetType: 'geo_rule',
            targetId: code,
            reason: decisionReason,
            ip: meta.ip,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
            metadata: {
              approvalId: approval.id,
              change,
              before: now.status,
              after: change === 'restrict' ? 'restricted' : 'permitted',
              requestReason: approval.requestReason,
            },
          },
          tx,
        );
        const name = this.geo.countryName(code) ?? code;
        return {
          effect: `${name} is now ${change === 'restrict' ? 'restricted' : 'permitted'} on this server. Other API instances pick it up within 60 seconds.`,
          result: { countryCode: code, status: change === 'restrict' ? 'restricted' : 'permitted' },
        };
      },
      afterCommit: () => this.geo.invalidate(),
    });
  }

  async overview(admin: AuthAdmin, query: AdminGeoQuery, now = new Date()): Promise<GeoResponse> {
    const defaults = this.config.env.RESTRICTED_COUNTRIES;
    const [rules, players, pending, requests] = await Promise.all([
      this.prisma.geoRule.findMany(),
      this.prisma.userProfile.groupBy({ by: ['country'], where: { country: { not: null } }, _count: true }),
      this.changes.pendingRefs(GEO_CHANGE_ACTION),
      this.changes.list(admin, [GEO_CHANGE_ACTION], { take: 20 }),
    ]);
    const ruleBy = new Map(rules.map((r) => [r.countryCode.toUpperCase(), r]));
    const playersBy = new Map(players.map((p) => [(p.country ?? '').toUpperCase(), p._count]));
    const codes = new Set<string>([...defaults, ...ruleBy.keys(), ...pending.keys()]);
    const all: CountryRow[] = [...codes].map((code) => {
      const rule = ruleBy.get(code) ?? null;
      const st = countryState(code, defaults, rule);
      return {
        code,
        name: this.geo.countryName(code) ?? code,
        status: st.status,
        origin: st.origin,
        since: rule?.updatedAt.toISOString() ?? null,
        ruleReason: rule?.reason ?? null,
        players: playersBy.get(code) ?? 0,
        pendingRef: pending.get(code) ?? null,
      };
    });
    const q = query.q?.toLowerCase();
    const matches = (c: CountryRow) =>
      !q || c.code.toLowerCase() === q || c.name.toLowerCase().includes(q);
    const byView: Record<GeoView, CountryRow[]> = {
      all,
      restricted: all.filter((c) => c.status === 'restricted'),
      permitted: all.filter((c) => c.status === 'permitted'),
      pending: all.filter((c) => c.pendingRef !== null),
    };
    const items = byView[query.view].filter(matches).sort((a, b) => a.name.localeCompare(b.name));
    return {
      generatedAt: now.toISOString(),
      kpis: {
        restricted: byView.restricted.length,
        permittedOverrides: byView.permitted.length,
        playersInRestricted: byView.restricted.reduce((n, c) => n + c.players, 0),
        pending: pending.size,
      },
      counts: {
        all: all.length,
        restricted: byView.restricted.length,
        permitted: byView.permitted.length,
        pending: byView.pending.length,
      },
      items,
      requests,
      restrictedPlayers: RESTRICTED_PLAYERS,
      howDecided: HOW_DECIDED,
      playerMessage: PLAYER_MESSAGE,
      controls: { canPropose: admin.permissions.includes('compliance.geo_rules.manage') },
    };
  }

  /** PROPOSE a restricted-country change — a four-eyes request; nothing changes by itself. */
  async propose(admin: AuthAdmin, input: GeoChangeRequestInput, meta: RequestMeta) {
    const code = input.countryCode;
    if (!isKnownRegion(code))
      throw new AppError('VALIDATION_FAILED', `“${code}” is not a known ISO country code`, { field: 'countryCode' });
    // the DTO already enforces this; repeated here so the rule also holds for any other caller of the service
    if (input.change === 'permit' && !(GEO_PERMIT_REASON_CATEGORIES as readonly string[]).includes(input.reasonCategory ?? ''))
      throw new AppError(
        'VALIDATION_FAILED',
        `Removing a restriction needs a legal basis: choose ${GEO_PERMIT_REASON_CATEGORIES.join(' or ')}`,
        { field: 'reasonCategory' },
      );
    const rule = await this.prisma.geoRule.findUnique({ where: { countryCode: code } });
    const now = countryState(code, this.config.env.RESTRICTED_COUNTRIES, rule);
    if ((input.change === 'restrict') === (now.status === 'restricted'))
      throw new AppError('CONFLICT', `${this.geo.countryName(code) ?? code} is already ${now.status}`, {
        reason: 'already_in_state',
        status: now.status,
      });
    return this.changes.request(
      admin,
      GEO_CHANGE_ACTION,
      {
        targetId: code,
        reason: input.reason,
        reasonCategory: input.reasonCategory,
        mfaCode: input.mfaCode,
        idempotencyKey: input.idempotencyKey,
        dedupeKey: 'change',
        payload: { change: input.change, currentStatus: now.status, requesterRoles: [...admin.roles].sort() },
      },
      meta,
    );
  }
}
