/**
 * E-mail claims in the DEMO build (fx25, wave-4 re-verification, web#5).
 *
 * The API's MAIL_TRANSPORT defaults to `log` (apps/api): nothing is e-mailed in this build — security alerts, confirmations and
 * the anti-phishing code never leave the server. A page may describe what production will do, never state it as something
 * that happens now. ONE sentence says it; every player-facing line that mentions e-mail alerts or the anti-phishing code uses it
 * (`test/fx25-copy.test.tsx` pins the sentences and scans `src/` for an unhedged claim).
 *
 * The safety information stays: the check / alert itself IS recorded and shown in the app; only the e-mail copy is not sent yet.
 */

/** The generic hedge. */
export const EMAIL_DEMO_NOTE = 'In production we e-mail you; this DEMO build sends none yet.';

/** The same hedge for the anti-phishing code (the word that every genuine e-mail from us would carry once e-mail is on). */
export const ANTI_PHISHING_EMAIL_NOTE =
  'In production every e-mail from us will show your anti-phishing code; this DEMO build sends none yet.';
