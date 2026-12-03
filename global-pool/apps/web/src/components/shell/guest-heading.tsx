/**
 * Page heading for a signed-out visitor on a member-only route (web#13, wave-4 verification).
 *
 * For a guest these routes render only the "Sign in to see …" panel (an EmptyState — a paragraph, not a heading), so the page had
 * no <h1> and a screen-reader user got no page heading. The shell adds a visually hidden <h1> for exactly the routes below and only
 * while the visitor is a guest (a member's page renders its own heading). The table is explicit — not a prefix match — because
 * sibling routes such as /account/vip already render their own <h1> for a guest, and a second one would be wrong.
 */
const GUEST_HEADINGS: Readonly<Record<string, string>> = {
  '/account': 'your account',
  '/account/2fa': 'your two-step sign-in settings',
  '/account/anti-phishing': 'your anti-phishing code',
  '/account/devices': 'your devices',
  '/account/documents': 'your documents',
  '/account/kyc': 'your identity verification',
  '/account/kyc/verify': 'your identity verification',
  '/account/login-history': 'your sign-in history',
  '/account/notifications': 'your notification settings',
  '/account/referrals': 'your referrals',
  '/account/referrals/earnings': 'your referral earnings',
  '/account/referrals/invited': 'the players you invited',
  '/account/referrals/payouts': 'your referral payouts',
  '/account/referrals/statistics': 'your referral statistics',
  '/account/security': 'your security settings',
  '/account/sessions': 'your active sessions',
  '/dashboard': 'your dashboard',
  '/notifications': 'your notifications',
  '/wallet': 'your wallet',
  '/wallet/connected': 'your connected wallets',
  '/wallet/deposit': 'deposits',
  '/wallet/history': 'your wallet history',
  '/wallet/whitelist': 'your withdrawal addresses',
  '/wallet/withdraw': 'withdrawals',
};

/**
 * Dynamic member-only routes (fx25, runner#7): a guest on `/wallet/withdraw/<reference>` (the withdrawal tracker) gets only
 * MemberGate's sign-in panel — no heading of its own. Anchored, one segment, so `/wallet/withdraw` itself stays the table's row.
 */
const GUEST_HEADING_PATTERNS: readonly (readonly [RegExp, string])[] = [[/^\/wallet\/withdraw\/[^/]+$/, 'your withdrawal']];

/** The sr-only heading text for a guest on `pathname`, or null when the route has its own heading / is not member-only. */
export function guestHeadingFor(pathname: string | null | undefined): string | null {
  if (!pathname) return null;
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const what = GUEST_HEADINGS[clean] ?? GUEST_HEADING_PATTERNS.find(([re]) => re.test(clean))?.[1];
  return what ? `Sign in to view ${what}` : null;
}

export const GUEST_HEADING_ROUTES: readonly string[] = Object.keys(GUEST_HEADINGS);

export function GuestPageHeading({ pathname }: { pathname: string | null | undefined }) {
  const text = guestHeadingFor(pathname);
  return text ? (
    <h1 className="sr-only" data-testid="guest-heading">
      {text}
    </h1>
  ) : null;
}
