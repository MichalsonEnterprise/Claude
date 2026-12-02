import type { Permission } from '@gp/shared/enums';

/**
 * What a `users.read` holder may see about a PERSON (verify5 security#0 / #1 / #5). `users.read` opens the user list and the user
 * detail to Finance, Support and the Read-only auditor, but the data behind the narrower screens keeps the narrower right:
 *
 *  - AML alerts of a person (`amlAlerts`, `amlOpenAlerts`, `amlRiskLevel`) need `aml.read`, the permission of the AML routes;
 *  - the FREE TEXT an agent wrote about a person's restrictions (`restrictions[].reason`, `liftReason`, and the `reason` of the
 *    `user.restriction.*` audit rows) needs one of `users.restrict`, `aml.read`, `rg.read`;
 *  - the e-mail address is matched by a search ONLY by exact equality and ONLY for a holder of `users.pii.read`.
 *
 * ONE definition, used by the list, the detail, the audit-feed redaction (`redactAuditRow`) and its FREE_TEXT_RULES, so a response
 * and the feed can never disagree again. Hidden fields are `null` (never `[]` / `0`: "none" and "not yours to see" must differ).
 */
export const AML_DATA_PERMISSIONS: readonly Permission[] = ['aml.read'];
/** Any ONE of these unlocks the free text about a person's restrictions (the audit feed uses the same list for `user.restriction.*`). */
export const RESTRICTION_TEXT_PERMISSIONS: readonly Permission[] = ['users.restrict', 'aml.read', 'rg.read'];
/** The right that unlocks an e-mail search (exact equality, audited) and the free text of a row about a person. */
export const USER_PII_PERMISSION: Permission = 'users.pii.read';

type HasPermissions = { permissions: readonly string[] };

const anyOf = (admin: HasPermissions, list: readonly string[]) => list.some((p) => admin.permissions.includes(p));

export const canReadAmlData = (admin: HasPermissions) => anyOf(admin, AML_DATA_PERMISSIONS);
export const canReadRestrictionText = (admin: HasPermissions) => anyOf(admin, RESTRICTION_TEXT_PERMISSIONS);
export const canSearchUserEmail = (admin: HasPermissions) => anyOf(admin, [USER_PII_PERMISSION]);

/**
 * The shape of a search term. An e-mail address always contains an `@` (a handle never does: handles are `[a-z0-9_.]`), so only a term
 * with one is ever matched against the e-mail column, and then only by exact lower-case equality.
 */
export function looksLikeEmail(q: string): boolean {
  return q.includes('@') && !q.startsWith('@');
}
