import { z } from 'zod';

import { totpCodeSchema } from './auth';
import { adminReasonSchema } from './admin-ops';

/**
 * Four-eyes change requests of the admin Compliance and System sections (key adm-compliance): restricted-country
 * changes (ADM-C5), confirmed sanctions matches (ADM-C4), maintenance mode, feature flags and API-setting proposals
 * (ADM-S4 / S6). One shape for all of them: WHAT is asked (from → to), WHO asked and WHY, and what a second admin may
 * do. Nothing changes until a DIFFERENT admin holding the action's permission approves with their own reason and a
 * fresh 2FA code; a request lapses after `CHANGE_REQUEST_TTL_HOURS` and then changes nothing.
 */

export const CHANGE_REQUEST_TTL_HOURS = 24;

export type ChangeRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired';

export const CHANGE_REQUEST_KINDS = [
  'geo_rule',
  'sanctions_confirm',
  'maintenance',
  'feature_flag',
  'api_setting',
] as const;
export type ChangeRequestKind = (typeof CHANGE_REQUEST_KINDS)[number];

export interface ChangeRequestRow {
  id: string;
  /** AR-XXXXXX, the same reference the four-eyes inbox shows. */
  ref: string;
  kind: ChangeRequestKind;
  status: ChangeRequestStatus;
  title: string;
  target: { key: string; label: string; from: string | null; to: string | null };
  requestedBy: string;
  requestedByMe: boolean;
  reason: string;
  reasonCategory: string | null;
  createdAt: string;
  expiresAt: string;
  decidedBy: string | null;
  decisionReason: string | null;
  decidedAt: string | null;
  /** What approving does / did, in plain words (never claims more than the system really does). */
  effect: string;
  /** API-setting proposals only: the deployment configuration still has to be rolled out (`waiting`) or already holds it. */
  rollout: 'waiting' | 'applied' | null;
  canDecide: boolean;
  cannotDecideBecause: string | null;
  /**
   * fx14 (verify3 power#3): is the admin who asked still active and still holding the permission the action needs? `disabled` or
   * `lost_permission`: the request can be DECLINED but not approved (409 REQUESTER_DISABLED | REQUESTER_LOST_PERMISSION). Absent on
   * an older server: read it as `active`.
   */
  requesterState?: 'active' | 'disabled' | 'lost_permission';
  /** The sentence to show next to such a request; null when the requester is active. */
  requesterNote?: string | null;
}

/** Second approver: approve or decline a pending request (own reason + fresh 2FA code). */
export const changeDecisionSchema = z.object({
  decision: z.enum(['approve', 'decline']),
  reason: adminReasonSchema,
  mfaCode: totpCodeSchema,
});
export type ChangeDecision = z.infer<typeof changeDecisionSchema>;

/** The requester withdraws their own pending request. */
export const changeCancelSchema = z.object({ reason: adminReasonSchema });
export type ChangeCancel = z.infer<typeof changeCancelSchema>;

export interface ChangeRequestResult {
  request: ChangeRequestRow;
  replayed?: boolean;
}
