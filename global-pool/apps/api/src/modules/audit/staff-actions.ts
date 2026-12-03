import { randomBytes } from 'node:crypto';

/**
 * STAFF rows of the audit log: who signed in (`admin.login*`), what happened to an admin session (`admin.session*`) and who ran a chain
 * check (`audit.chain*`). Everybody with `audit.read` sees THAT such a thing happened; only `system.config.manage` (Compliance, Super
 * Admin) sees WHO and from WHERE (S5 rule; fx14 security#2, fx16 security#7, fx18 verify4 runner#0).
 */
export const STAFF_ACTION = /^(?:admin\.login|admin\.session|audit\.chain)/u;
/** The same family as `startsWith` prefixes, for a database filter. */
export const STAFF_ACTION_PREFIXES = ['admin.login', 'admin.session', 'audit.chain'] as const;
export const isStaffAction = (action: string): boolean => STAFF_ACTION.test(action);

/**
 * The metadata keys of a staff row that name nobody: the failed-attempt counter and the result of a chain check. Anything else
 * (`sessionRef`, `adminId`, `email`, `emailHash`, `ip`, `userAgent`, `lastSeenAt`, `nonce`, and any key added later) is kept from a
 * reader who may not see who: an ALLOW-list, so a new key is private by default.
 */
export const STAFF_PUBLIC_METADATA_KEYS = ['attempts', 'ok', 'checked', 'headHash', 'firstBrokenSeq', 'problem'] as const;

/**
 * A random value hashed into every staff row (`metadata.nonce`). The row hash covers the actor, the label and the time, and the feed
 * shows the hash: a reader who is not allowed to see who signed in could otherwise recompute the hash for each admin name he knows
 * from other rows and see which one matches (verify4 runner#0, the guess-and-check join). With a value the reader never sees (the
 * allow-list above drops it) that test is impossible; a reader with `system.config.manage` sees it and can recompute. Rows written
 * before this change carry no nonce (documented in docs/API.md).
 */
export const staffNonce = (): string => randomBytes(16).toString('hex');
