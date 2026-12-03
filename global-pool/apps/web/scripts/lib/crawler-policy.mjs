/**
 * Pure policy of the QA crawler (scripts/qa-crawler.mjs), kept apart from the Playwright run so it is unit-tested
 * (test/closeout-pass5-web.test.tsx): which credential file the crawler reads and which findings are BY DESIGN.
 *
 * By-design findings are excused one narrow rule at a time — never a page as a whole:
 *   · /auth-preview and /compliance-preview answer 404 unless the web build has the state-preview flag
 *     (NEXT_PUBLIC_STATE_PREVIEW=true / `next dev`). With the flag off, ONLY their 404 (status, "Page not found" text, the
 *     document request) is expected; a 500, a page error, a console error, overflow or any other failing request on them
 *     still counts, and with the flag on the pages must render and are checked like every other page.
 *   · /design-system/** are specimen galleries: they show the ERR-02 error texts and the skeleton gallery on purpose, so
 *     exactly those two findings are excused there. HTTP errors, page errors, console errors, overflow, a crashed page
 *     ("Application error"), a missing module, dead links and failing requests are all still reported.
 * Real pages are never excused.
 */
import path from 'node:path';

/** The DEMO admin credentials of the shared dev database (written by the DEMO seed; git-ignored). */
export const DEFAULT_ADMINS_FILE = path.join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'api',
  '.dev',
  'demo-admins.json',
);

/**
 * The credential file of the database under test: `E2E_ADMINS_FILE` (same variable as e2e/integration/_journey.ts, for a
 * private scratch database seeded with `DEMO_CREDENTIALS_DIR`), else the shared default. A relative path is resolved
 * against the working directory. (The crawler never reads demo-player.json: the player identities use DEV MOCK tokens.)
 */
export function adminsFilePath(env = process.env) {
  const raw = env.E2E_ADMINS_FILE?.trim();
  return raw ? path.resolve(raw) : DEFAULT_ADMINS_FILE;
}

/**
 * Whether the web build under test has the state-preview pages on. The crawler cannot see the build, so it is told, like
 * the build is: `STATE_PREVIEW=true` (or the build's own `NEXT_PUBLIC_STATE_PREVIEW=true`). Same strict `=== 'true'` as
 * `statePreviewEnabled` (src/lib/home-preview.ts); unset = off, the production default. The two ways of being wrong are
 * not alike:
 *   · a wrong "on" (told on, the build has the previews off) makes the 404 of /auth-preview and /compliance-preview COUNT:
 *     they are reported and the run exits 1 — a false alarm, never a missed defect;
 *   · a wrong "off" (told off, the build has the previews ON) is the dangerous one: the 404 of a preview route is excused as
 *     by design, so a genuinely broken preview route that returns 404 would sit under "By-design findings" instead of being
 *     counted.
 * Cross-check: summary.txt prints "state preview on|off" in the heading of its "By-design findings" section, followed by
 * every excused visit — compare it with the build under test (NEXT_PUBLIC_STATE_PREVIEW at build time, or `next dev`), and
 * crawl a build that has the previews with STATE_PREVIEW=true so those pages are checked as strictly as every other page.
 */
export function parsePreviewFlag(env = process.env) {
  return (env.STATE_PREVIEW ?? env.NEXT_PUBLIC_STATE_PREVIEW) === 'true';
}

/** Pages that 404 by design while the state-preview flag is off (src/app/(app)/auth-preview, …/compliance-preview). */
export const PREVIEW_ROUTES = ['/auth-preview', '/compliance-preview'];

/** The ERR-02 specimens on /design-system show these texts on purpose (ERROR_PATTERNS kinds of the crawler). */
export const SPECIMEN_ERROR_KINDS = ['something-went-wrong', 'couldnt-load', 'could-not-be-loaded'];

const pathOf = (u) => String(u).split(/[?#]/)[0].replace(/\/$/, '') || '/';

/** `/design-system` and everything below it. */
export const isSpecimenRoute = (url) => {
  const p = pathOf(url);
  return p === '/design-system' || p.startsWith('/design-system/');
};

/**
 * What decides the exit code: the visits with page-specific problems plus the number of distinct kinds of unexpected API
 * failures, page errors, console errors and dead-link targets. API failures the crawler marked `expected` (401 / 403 for
 * an identity that lacks access: a never-onboarded player on the games pages, a finance admin on compliance pages) are
 * listed in summary.txt for the record but are never counted — a clean run exits 0.
 */
export function countProblems({
  visits,
  apiFailures,
  pageErrorKinds,
  consoleErrorKinds,
  deadLinkTargets,
}) {
  return (
    visits +
    apiFailures.filter((f) => !f.expected).length +
    pageErrorKinds +
    consoleErrorKinds +
    deadLinkTargets
  );
}

/**
 * What of one visit's findings is by design. `visit` is a crawler record (`url`, `status`, …); `base` the crawled origin.
 * Returns the narrow excuses; the crawler skips exactly these and reports everything else.
 */
export function classifyByDesign(visit, { previewEnabled, base }) {
  const p = pathOf(visit.url);
  const expectedMissing = !previewEnabled && PREVIEW_ROUTES.includes(p) && visit.status === 404;
  const specimen = isSpecimenRoute(p);
  const documentUrl = `${String(base).replace(/\/$/, '')}${p}`;
  return {
    /** HTTP status ≥ 400 of the visit itself. */
    ignoreStatus: expectedMissing,
    /** Visible error-state kinds (crawler ERROR_PATTERNS) that are not a problem on this page. */
    ignoreErrorKinds: expectedMissing ? ['not-found'] : specimen ? [...SPECIMEN_ERROR_KINDS] : [],
    /** Skeletons still visible after the wait (the specimen gallery shows them on purpose). */
    ignoreSkeleton: specimen,
    /** A failed request entry: only the page's own 404 document request of an expected-404 page. */
    ignoreNet: (n) =>
      expectedMissing && n.status === 404 && String(n.url).split(/[?#]/)[0] === documentUrl,
  };
}
