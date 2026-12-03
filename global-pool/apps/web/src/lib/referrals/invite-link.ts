/**
 * The invite link a member copies, shares or turns into a QR code.
 *
 * The API builds `link` from its `APP_URL` (default `http://localhost:3000`). A preview deployment, a staging host or a
 * stack without `APP_URL` therefore hands out `http://localhost:3000/r/NOVAK27` — a link nobody else can open, and on a
 * local stack served from another port not even the developer. When the API's origin is a loopback host (a default nobody
 * configured), the link is rebuilt from the origin the member is actually using (`window.location.origin`) and the API's
 * own `path`. A real, non-loopback `APP_URL` always wins (a custom domain in front of the app stays the canonical link).
 * Pure and unit-tested; `currentOrigin` is `null` on the server, where the API's link is kept.
 */

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)$/i;

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** True for `localhost`, `127.x.x.x`, `[::1]` and `0.0.0.0` (never a shareable host). */
export const isLoopbackHost = (hostname: string): boolean => LOOPBACK.test(hostname);

export function resolveInviteLink(
  link: string,
  path: string,
  currentOrigin: string | null | undefined,
): string {
  if (!currentOrigin) return link;
  const configured = parse(link);
  const current = parse(currentOrigin);
  if (!configured || !current) return link;
  // A shareable APP_URL is the canonical host: keep it.
  if (!isLoopbackHost(configured.hostname)) return link;
  // Same origin already (local dev on the configured port): nothing to fix.
  if (configured.origin === current.origin) return link;
  const p = path.startsWith('/') ? path : `/${path}`;
  return `${current.origin}${p}`;
}

/** Browser wrapper: the member's own origin, `null` outside a browser. */
export function currentOrigin(): string | null {
  try {
    return typeof window === 'undefined' ? null : window.location.origin;
  } catch {
    return null;
  }
}
